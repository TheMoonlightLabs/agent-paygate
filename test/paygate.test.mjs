import test from "node:test";
import assert from "node:assert/strict";

import {
  buildPaymentRequired,
  buildWellKnownX402,
  encodeBase64Json,
  parsePaymentSignature,
  settlePayment,
  verifyPayment,
} from "../src/x402.js";
import {
  computeHmacSha256Hex,
  verifyStripeWebhookSignature,
} from "../src/stripe.js";
import {
  generateVoucherKeypair,
  issueVoucher,
  verifyVoucher,
} from "../src/vouchers.js";
import { createPaygate } from "../src/gateway.js";

test("x402: buildPaymentRequired & parsePaymentSignature", () => {
  const challenge = buildPaymentRequired(
    { path: "/api/v1/quote", amount: "1000", description: "Quote API" },
    { baseUrl: "https://api.example.com", payTo: "0x1111111111111111111111111111111111111111" }
  );
  assert.equal(challenge.payload.x402Version, 2);
  assert.equal(challenge.payload.accepts[0].amount, "1000");
  assert.ok(challenge.headerValue.length > 20);

  const sampleSig = encodeBase64Json({
    x402Version: 2,
    accepted: { scheme: "exact", network: "eip155:84532" },
    payload: { signature: "0xdeadbeef", authorization: { from: "0x2222" } },
  });
  const parsed = parsePaymentSignature(sampleSig);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.payload.x402Version, 2);

  const bad = parsePaymentSignature("not-valid-base64!!!");
  assert.equal(bad.ok, false);
});

test("x402: verifyPayment & settlePayment with mocked facilitator", async () => {
  const calls = [];
  const mockFetch = async (url, init) => {
    calls.push({ url, method: init.method });
    if (url.endsWith("/verify")) {
      return new Response(JSON.stringify({ isValid: true, payer: "0xabc123" }), { status: 200 });
    }
    if (url.endsWith("/settle")) {
      return new Response(
        JSON.stringify({ success: true, transaction: "0xtxhash", network: "eip155:84532", payer: "0xabc123" }),
        { status: 200 }
      );
    }
    return new Response("not found", { status: 404 });
  };

  const payload = { x402Version: 2, scheme: "exact", network: "eip155:84532", payload: { signature: "0x1" } };
  const req = { scheme: "exact", network: "eip155:84532", amount: "1000", asset: "0xusdc", payTo: "0xpayto" };

  const v = await verifyPayment(payload, req, { fetchImpl: mockFetch });
  assert.equal(v.ok, true);
  assert.equal(v.isValid, true);
  assert.equal(v.payer, "0xabc123");

  const s = await settlePayment(payload, req, { fetchImpl: mockFetch });
  assert.equal(s.ok, true);
  assert.ok(s.responseHeader);
  assert.equal(calls.length, 2);
});

test("stripe: HMAC-SHA256 webhook signature verification", async () => {
  const secret = "whsec_test_secret_12345";
  const body = JSON.stringify({ id: "evt_1", type: "checkout.session.completed" });
  const nowSec = 1700000000;
  const sigHex = await computeHmacSha256Hex(secret, `${nowSec}.${body}`);
  const header = `t=${nowSec},v1=${sigHex}`;

  const ok = await verifyStripeWebhookSignature(body, header, secret, 300, nowSec + 10);
  assert.equal(ok.ok, true);

  const tampered = await verifyStripeWebhookSignature(body + " ", header, secret, 300, nowSec + 10);
  assert.equal(tampered.ok, false);

  const expired = await verifyStripeWebhookSignature(body, header, secret, 300, nowSec + 600);
  assert.equal(expired.ok, false);

  const missing = await verifyStripeWebhookSignature(body, "", secret, 300, nowSec);
  assert.equal(missing.ok, false);
});

test("vouchers: Ed25519 issue, verify, tamper, expiry, and scope checks", async () => {
  const { publicKeyJwk, privateKeyJwk } = await generateVoucherKeypair();
  const nowMs = Date.now();
  const token = await issueVoucher(
    { sub: "@devon", credits: 5, scope: "/api/v1/quote", expiresAt: nowMs + 60_000 },
    privateKeyJwk
  );

  const valid = await verifyVoucher(token, publicKeyJwk, { nowMs, requiredScope: "/api/v1/quote" });
  assert.equal(valid.ok, true);
  assert.equal(valid.claims.sub, "@devon");

  const wrongScope = await verifyVoucher(token, publicKeyJwk, { nowMs, requiredScope: "/api/v1/admin" });
  assert.equal(wrongScope.ok, false);

  const expired = await verifyVoucher(token, publicKeyJwk, { nowMs: nowMs + 120_000 });
  assert.equal(expired.ok, false);

  const [p, s] = token.split(".");
  const tampered = await verifyVoucher(`${p}A.${s}`, publicKeyJwk, { nowMs });
  assert.equal(tampered.ok, false);
});

test("gateway: end-to-end 402 challenge, voucher auth, well-known, and Stripe webhook", async () => {
  const { publicKeyJwk, privateKeyJwk } = await generateVoucherKeypair();
  const voucher = await issueVoucher({ sub: "@lin", credits: 10, scope: "/api/v1/data" }, privateKeyJwk);

  const gw = createPaygate({
    serviceName: "test-api",
    payTo: "0x1111111111111111111111111111111111111111",
    voucherPublicKeyJwk: publicKeyJwk,
    routes: [
      {
        method: "GET",
        path: "/api/v1/data",
        amount: "5000",
        description: "Premium data",
        handler: async (_req, ctx) =>
          new Response(JSON.stringify({ ok: true, rail: ctx.payment.rail }), { status: 200 }),
      },
    ],
  });

  // 1. /.well-known/x402
  const wkRes = await gw.fetch(new Request("https://api.example.com/.well-known/x402"));
  assert.equal(wkRes.status, 200);
  const wk = await wkRes.json();
  assert.equal(wk.x402Version, 2);

  // 2. Unpaid -> 402 with PAYMENT-REQUIRED header
  const unpaidRes = await gw.fetch(new Request("https://api.example.com/api/v1/data"));
  assert.equal(unpaidRes.status, 402);
  assert.ok(unpaidRes.headers.get("PAYMENT-REQUIRED"));

  // 3. Paid via Ed25519 voucher -> 200
  const paidRes = await gw.fetch(
    new Request("https://api.example.com/api/v1/data", {
      headers: { "X-Paygate-Voucher": voucher },
    })
  );
  assert.equal(paidRes.status, 200);
  const paidBody = await paidRes.json();
  assert.equal(paidBody.rail, "ed25519-voucher");

  // 4. Stripe webhook HMAC check
  const secret = "whsec_gw_test";
  const payload = JSON.stringify({ type: "invoice.paid" });
  const nowSec = Math.floor(Date.now() / 1000);
  const sig = await computeHmacSha256Hex(secret, `${nowSec}.${payload}`);
  const whRes = await gw.fetch(
    new Request("https://api.example.com/webhooks/stripe", {
      method: "POST",
      headers: { "Stripe-Signature": `t=${nowSec},v1=${sig}` },
      body: payload,
    }),
    { STRIPE_WEBHOOK_SECRET: secret }
  );
  assert.equal(whRes.status, 200);
});

test("dist/worker.js bundle smoke test", async () => {
  const { default: worker } = await import("../dist/worker.js");
  const wk = await worker.fetch(new Request("https://paygate.example.com/.well-known/x402"), {});
  assert.equal(wk.status, 200);

  const quote = await worker.fetch(new Request("https://paygate.example.com/api/v1/quote"), {});
  assert.equal(quote.status, 402);
  assert.ok(quote.headers.get("PAYMENT-REQUIRED"));
});
