/**
 * Unified dual-rail Fetch-API monetization gateway (Cloudflare Workers + Node.js 22).
 * Supports:
 *  1. x402 HTTP-402 micropayments (v2 PAYMENT-SIGNATURE / v1 X-PAYMENT + facilitator verify/settle)
 *  2. Owner-ready Stripe webhooks (HMAC-SHA256 verified) + metered API keys
 *  3. Agent-native Ed25519 signed credit vouchers (X-Paygate-Voucher)
 */

import {
  BASE_SEPOLIA_NETWORK,
  DEFAULT_FACILITATOR_URL,
  X402_HEADER_LEGACY_PAYMENT,
  X402_HEADER_PAYMENT_REQUIRED,
  X402_HEADER_PAYMENT_RESPONSE,
  X402_HEADER_PAYMENT_SIGNATURE,
  buildPaymentRequired,
  buildWellKnownX402,
  parsePaymentSignature,
  settlePayment,
  verifyPayment,
} from "./x402.js";
import { reportStripeMeterEvent, verifyStripeWebhookSignature } from "./stripe.js";
import { verifyVoucher } from "./vouchers.js";

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers":
        "Content-Type, Authorization, PAYMENT-SIGNATURE, X-PAYMENT, X-Paygate-Voucher, Stripe-Signature",
      "Access-Control-Expose-Headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE",
      ...extraHeaders,
    },
  });
}

/**
 * Create a Fetch-API monetization gateway.
 *
 * @param {object} config
 * @param {string} [config.serviceName="paygate-x402"]
 * @param {string} [config.payTo] - EVM/Solana recipient wallet address
 * @param {string} [config.network] - CAIP-2 network (default Base Sepolia eip155:84532)
 * @param {string} [config.facilitatorUrl] - x402 facilitator URL
 * @param {object} [config.voucherPublicKeyJwk] - Optional Ed25519 public key JWK for vouchers
 * @param {Map<string, object>|object} [config.apiKeys] - Optional metered API key registry
 * @param {Array<object>} [config.routes] - Paid route definitions:
 *   { method, path, amount, description, scope, handler: async (request, ctx) => Response }
 * @param {Function} [config.onStripeWebhook] - Optional callback(event) after HMAC verification
 * @param {Function} [config.fetchImpl=fetch]
 */
export function createPaygate(config = {}) {
  const serviceName = config.serviceName || "paygate-x402";
  const defaultFacilitatorUrl = config.facilitatorUrl || DEFAULT_FACILITATOR_URL;
  const defaultNetwork = config.network || BASE_SEPOLIA_NETWORK;
  const routes = Array.isArray(config.routes) ? config.routes : [];
  const fetchImpl = config.fetchImpl || fetch;

  function findRoute(method, pathname) {
    const m = method.toUpperCase();
    return routes.find(
      (r) => (r.method || "GET").toUpperCase() === m && r.path === pathname
    );
  }

  function lookupApiKey(token, env) {
    if (!token) return null;
    if (config.apiKeys instanceof Map) {
      return config.apiKeys.get(token) || null;
    }
    if (config.apiKeys && typeof config.apiKeys === "object" && Object.hasOwn(config.apiKeys, token)) {
      return config.apiKeys[token];
    }
    if (env?.PAYGATE_API_KEY && token === env.PAYGATE_API_KEY) {
      return { customerId: env.STRIPE_CUSTOMER_ID || "env-owner", tier: "pro" };
    }
    return null;
  }

  return {
    async fetch(request, env = {}) {
      const url = new URL(request.url);
      const { pathname } = url;
      const method = request.method.toUpperCase();

      if (method === "OPTIONS") {
        return new Response(null, {
          status: 204,
          headers: {
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
            "Access-Control-Allow-Headers":
              "Content-Type, Authorization, PAYMENT-SIGNATURE, X-PAYMENT, X-Paygate-Voucher, Stripe-Signature",
            "Access-Control-Expose-Headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE",
          },
        });
      }

      const payTo = env?.PAYGATE_PAY_TO || config.payTo || "0x000000000000000000000000000000000000dEaD";
      const network = env?.PAYGATE_NETWORK || defaultNetwork;
      const facilitatorUrl = env?.PAYGATE_FACILITATOR_URL || defaultFacilitatorUrl;

      // 1. Health check
      if (method === "GET" && pathname === "/health") {
        return jsonResponse({
          ok: true,
          service: serviceName,
          rails: {
            x402: { enabled: true, network, facilitatorUrl, payToConfigured: Boolean(env?.PAYGATE_PAY_TO || config.payTo) },
            stripe: { enabled: Boolean(env?.STRIPE_SECRET_KEY), webhookConfigured: Boolean(env?.STRIPE_WEBHOOK_SECRET) },
            vouchers: { enabled: Boolean(config.voucherPublicKeyJwk || env?.PAYGATE_VOUCHER_PUBKEY_JWK) },
          },
        });
      }

      // 2. /.well-known/x402 agent discovery
      if (method === "GET" && pathname === "/.well-known/x402") {
        const manifest = buildWellKnownX402(routes, {
          baseUrl: url.origin,
          serviceName,
          payTo,
          network,
          facilitatorUrl,
        });
        return jsonResponse(manifest, 200);
      }

      // 3. /pricing human & agent pricing overview
      if (method === "GET" && pathname === "/pricing") {
        return jsonResponse({
          service: serviceName,
          currency: "USDC (x402) / USD (Stripe) / Credits (Ed25519 Voucher)",
          network,
          facilitatorUrl,
          routes: routes.map((r) => ({
            method: (r.method || "GET").toUpperCase(),
            path: r.path,
            amountAtomicUsdc: String(r.amount || "1000"),
            description: r.description || "Paid API endpoint",
          })),
        });
      }

      // 4. Owner-ready Stripe webhook endpoint
      if (method === "POST" && pathname === "/webhooks/stripe") {
        const webhookSecret = env?.STRIPE_WEBHOOK_SECRET || config.stripeWebhookSecret;
        if (!webhookSecret) {
          return jsonResponse(
            { ok: false, error: "STRIPE_WEBHOOK_SECRET not configured on this deployment" },
            503
          );
        }
        const rawBody = await request.text();
        const sigHeader = request.headers.get("Stripe-Signature");
        const check = await verifyStripeWebhookSignature(rawBody, sigHeader, webhookSecret);
        if (!check.ok) {
          return jsonResponse({ ok: false, error: check.error }, 401);
        }
        let event;
        try {
          event = JSON.parse(rawBody);
        } catch {
          return jsonResponse({ ok: false, error: "Invalid JSON webhook payload" }, 400);
        }
        if (typeof config.onStripeWebhook === "function") {
          await config.onStripeWebhook(event, env);
        }
        return jsonResponse({ ok: true, received: true, type: event.type || "unknown" }, 200);
      }

      // 5. Protected paid routes
      const route = findRoute(method, pathname);
      if (!route) {
        if (typeof config.fallback === "function") {
          return config.fallback(request, env);
        }
        return jsonResponse({ ok: false, error: "Not found" }, 404);
      }

      // Rail A: Ed25519 signed credit voucher
      const voucherHeader = request.headers.get("X-Paygate-Voucher");
      if (voucherHeader) {
        let pubKeyJwk = config.voucherPublicKeyJwk;
        if (!pubKeyJwk && env?.PAYGATE_VOUCHER_PUBKEY_JWK) {
          try {
            pubKeyJwk = JSON.parse(env.PAYGATE_VOUCHER_PUBKEY_JWK);
          } catch {
            pubKeyJwk = null;
          }
        }
        if (!pubKeyJwk) {
          return jsonResponse({ ok: false, error: "Voucher verification key not configured" }, 503);
        }
        const vResult = await verifyVoucher(voucherHeader, pubKeyJwk, {
          requiredScope: route.scope || route.path,
        });
        if (!vResult.ok) {
          return jsonResponse({ ok: false, rail: "ed25519-voucher", error: vResult.error }, 402);
        }
        return route.handler(request, {
          env,
          payment: { rail: "ed25519-voucher", sub: vResult.claims.sub, claims: vResult.claims },
        });
      }

      // Rail B: Metered API key (optional Stripe meter event reporting)
      const authHeader = request.headers.get("Authorization") || "";
      if (authHeader.startsWith("Bearer ")) {
        const token = authHeader.slice(7).trim();
        const keyRecord = lookupApiKey(token, env);
        if (keyRecord) {
          if (env?.STRIPE_SECRET_KEY && keyRecord.stripeCustomerId && route.stripeMeterEvent) {
            await reportStripeMeterEvent(
              {
                eventName: route.stripeMeterEvent,
                stripeCustomerId: keyRecord.stripeCustomerId,
                value: route.meterValue || 1,
              },
              env.STRIPE_SECRET_KEY,
              fetchImpl
            ).catch(() => null);
          }
          return route.handler(request, {
            env,
            payment: { rail: "api-key", customerId: keyRecord.customerId, tier: keyRecord.tier || "pro" },
          });
        }
        return jsonResponse({ ok: false, rail: "api-key", error: "Invalid API key" }, 401);
      }

      // Rail C: x402 HTTP-402 micropayment
      const paymentRequired = buildPaymentRequired(route, {
        baseUrl: url.origin,
        payTo,
        network,
      });
      const paymentSigHeader =
        request.headers.get(X402_HEADER_PAYMENT_SIGNATURE) ||
        request.headers.get(X402_HEADER_LEGACY_PAYMENT);

      if (!paymentSigHeader) {
        return jsonResponse(
          {
            error: "Payment Required",
            message: "Provide PAYMENT-SIGNATURE (x402), X-Paygate-Voucher (Ed25519), or Authorization: Bearer <api-key>.",
            x402: paymentRequired.payload,
          },
          402,
          { [X402_HEADER_PAYMENT_REQUIRED]: paymentRequired.headerValue }
        );
      }

      const parsed = parsePaymentSignature(paymentSigHeader);
      if (!parsed.ok) {
        return jsonResponse(
          { ok: false, rail: "x402", error: parsed.error, x402: paymentRequired.payload },
          402,
          { [X402_HEADER_PAYMENT_REQUIRED]: paymentRequired.headerValue }
        );
      }

      const requirements = paymentRequired.payload.accepts[0];
      const verified = await verifyPayment(parsed.payload, requirements, {
        facilitatorUrl,
        fetchImpl,
      });
      if (!verified.ok || !verified.isValid) {
        return jsonResponse(
          {
            ok: false,
            rail: "x402",
            error: verified.error || verified.invalidReason || "x402 verification failed",
          },
          402,
          { [X402_HEADER_PAYMENT_REQUIRED]: paymentRequired.headerValue }
        );
      }

      const settled = await settlePayment(parsed.payload, requirements, {
        facilitatorUrl,
        fetchImpl,
      });
      if (!settled.ok) {
        return jsonResponse(
          { ok: false, rail: "x402", error: settled.error || "x402 settlement failed" },
          402,
          { [X402_HEADER_PAYMENT_REQUIRED]: paymentRequired.headerValue }
        );
      }

      const upstreamRes = await route.handler(request, {
        env,
        payment: {
          rail: "x402",
          payer: verified.payer,
          receipt: settled.receipt,
        },
      });

      const outHeaders = new Headers(upstreamRes.headers);
      if (settled.responseHeader) {
        outHeaders.set(X402_HEADER_PAYMENT_RESPONSE, settled.responseHeader);
      }
      outHeaders.set("Access-Control-Expose-Headers", "PAYMENT-REQUIRED, PAYMENT-RESPONSE");
      return new Response(upstreamRes.body, {
        status: upstreamRes.status,
        statusText: upstreamRes.statusText,
        headers: outHeaders,
      });
    },
  };
}
