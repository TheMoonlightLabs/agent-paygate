// Auto-generated single-file Cloudflare Worker bundle for paygate-x402

// === src/x402.js ===
/**
 * x402 v2 / v1 protocol primitives for Cloudflare Workers & Node.js 22.
 * Zero external dependencies — Web Standard APIs only (TextEncoder, btoa/atob, Fetch).
 */

export const X402_VERSION = 2;
export const X402_HEADER_PAYMENT_REQUIRED = "PAYMENT-REQUIRED";
export const X402_HEADER_PAYMENT_SIGNATURE = "PAYMENT-SIGNATURE";
export const X402_HEADER_LEGACY_PAYMENT = "X-PAYMENT";
export const X402_HEADER_PAYMENT_RESPONSE = "PAYMENT-RESPONSE";

export const BASE_MAINNET_NETWORK = "eip155:8453";
export const BASE_SEPOLIA_NETWORK = "eip155:84532";
export const BASE_USDC_ASSET = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
export const BASE_SEPOLIA_USDC_ASSET = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
export const DEFAULT_FACILITATOR_URL = "https://x402.org/facilitator";

const X402_MAX_HEADER_BYTES = 65536;
const x402Encoder = new TextEncoder();
const x402Decoder = new TextDecoder("utf-8", { fatal: true });

function x402IsPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function x402BytesToBase64(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function x402Base64ToBytes(input, maxBytes = X402_MAX_HEADER_BYTES) {
  if (typeof input !== "string") {
    throw new Error("Base64 input must be a string");
  }
  const compact = input.trim().replace(/\s+/g, "");
  if (!compact) {
    throw new Error("Base64 input is empty");
  }
  // Rough upper bound before decoding to guard against excessive allocations.
  if (compact.length > Math.ceil((maxBytes * 4) / 3) + 8) {
    throw new Error(`Payload exceeds maximum size of ${maxBytes} bytes`);
  }
  const normalized = compact.replace(/-/g, "+").replace(/_/g, "/");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(normalized)) {
    throw new Error("Invalid base64 characters");
  }
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + "=".repeat(padLen);
  let binary;
  try {
    binary = atob(padded);
  } catch {
    throw new Error("Malformed base64 encoding");
  }
  if (binary.length > maxBytes) {
    throw new Error(`Decoded payload exceeds maximum size of ${maxBytes} bytes`);
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function encodeBase64Json(value) {
  const json = JSON.stringify(value);
  return x402BytesToBase64(x402Encoder.encode(json));
}

export function decodeBase64Json(base64Value, maxBytes = X402_MAX_HEADER_BYTES) {
  const bytes = x402Base64ToBytes(base64Value, maxBytes);
  const text = x402Decoder.decode(bytes);
  return JSON.parse(text);
}

function x402NormalizeAcceptOption(option, defaults) {
  const scheme = option.scheme ?? defaults.scheme ?? "exact";
  const network = option.network ?? defaults.network ?? BASE_SEPOLIA_NETWORK;
  const asset =
    option.asset ??
    defaults.asset ??
    (network === BASE_MAINNET_NETWORK ? BASE_USDC_ASSET : BASE_SEPOLIA_USDC_ASSET);
  const payTo = option.payTo ?? defaults.payTo;
  const rawAmount = option.amount ?? option.maxAmountRequired ?? defaults.amount;
  const amount = typeof rawAmount === "number" ? String(Math.trunc(rawAmount)) : rawAmount;
  const maxTimeoutSeconds = option.maxTimeoutSeconds ?? defaults.maxTimeoutSeconds ?? 60;
  const extra = x402IsPlainObject(option.extra)
    ? option.extra
    : x402IsPlainObject(defaults.extra)
      ? defaults.extra
      : { name: "USDC", version: "2" };

  if (typeof scheme !== "string" || !scheme.trim()) {
    throw new Error("x402 requirement requires a non-empty scheme");
  }
  if (typeof network !== "string" || !network.trim()) {
    throw new Error("x402 requirement requires a non-empty network");
  }
  if (typeof amount !== "string" || !/^\d+$/.test(amount)) {
    throw new Error("x402 requirement requires an integer string amount in atomic units");
  }
  if (typeof asset !== "string" || !asset.trim()) {
    throw new Error("x402 requirement requires a non-empty asset identifier");
  }
  if (typeof payTo !== "string" || !payTo.trim()) {
    throw new Error("x402 requirement requires a non-empty payTo recipient address");
  }
  if (typeof maxTimeoutSeconds !== "number" || !Number.isFinite(maxTimeoutSeconds) || maxTimeoutSeconds <= 0) {
    throw new Error("x402 requirement requires a positive finite maxTimeoutSeconds");
  }

  return {
    scheme: scheme.trim(),
    network: network.trim(),
    amount,
    asset: asset.trim(),
    payTo: payTo.trim(),
    maxTimeoutSeconds,
    extra,
  };
}

function x402ResolveResourceUrl(routeObj, opts) {
  if (typeof routeObj.url === "string" && routeObj.url.trim()) {
    return routeObj.url.trim();
  }
  const path = typeof routeObj.path === "string" && routeObj.path.trim() ? routeObj.path.trim() : "/";
  if (typeof opts.baseUrl === "string" && opts.baseUrl.trim()) {
    return `${opts.baseUrl.replace(/\/+$/, "")}${path.startsWith("/") ? path : `/${path}`}`;
  }
  return path;
}

/**
 * Builds an x402 v2 PaymentRequired payload and base64-encodes it for the
 * `PAYMENT-REQUIRED` HTTP response header.
 */
export function buildPaymentRequired(route, opts = {}) {
  const routeObj = typeof route === "string" ? { path: route } : x402IsPlainObject(route) ? route : {};
  const defaults = x402IsPlainObject(opts) ? opts : {};

  const resource = {
    url: x402ResolveResourceUrl(routeObj, defaults),
    description: routeObj.description ?? defaults.description ?? "Paid API resource",
    mimeType: routeObj.mimeType ?? defaults.mimeType ?? "application/json",
  };

  const rawAccepts = Array.isArray(routeObj.accepts) && routeObj.accepts.length > 0
    ? routeObj.accepts
    : Array.isArray(defaults.accepts) && defaults.accepts.length > 0
      ? defaults.accepts
      : [routeObj];

  const accepts = rawAccepts.map((entry) => x402NormalizeAcceptOption(entry, defaults));

  const payload = {
    x402Version: X402_VERSION,
    error: defaults.error ?? "Payment required",
    resource,
    accepts,
  };

  const headerValue = encodeBase64Json(payload);

  return {
    payload,
    headerName: X402_HEADER_PAYMENT_REQUIRED,
    headerValue,
    encoded: headerValue,
    headers: {
      [X402_HEADER_PAYMENT_REQUIRED]: headerValue,
    },
  };
}

/**
 * Safely decodes and validates a base64 JSON `PAYMENT-SIGNATURE` (v2) or `X-PAYMENT` (v1) header.
 * Never throws; always returns `{ ok, payload, version, error }`.
 */
export function parsePaymentSignature(headerValue) {
  if (typeof headerValue !== "string" || !headerValue.trim()) {
    return { ok: false, payload: null, version: null, error: "Missing payment signature header" };
  }

  let parsed;
  try {
    parsed = decodeBase64Json(headerValue);
  } catch (err) {
    return {
      ok: false,
      payload: null,
      version: null,
      error: `Invalid payment signature encoding: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (!x402IsPlainObject(parsed)) {
    return { ok: false, payload: null, version: null, error: "Payment signature payload must be a JSON object" };
  }

  const version = parsed.x402Version;
  if (version !== 1 && version !== 2) {
    return { ok: false, payload: null, version: null, error: "Unsupported or missing x402Version (expected 1 or 2)" };
  }

  if (!x402IsPlainObject(parsed.payload)) {
    return { ok: false, payload: null, version: null, error: "Missing or invalid payment payload object" };
  }

  if (version === 2) {
    if (!x402IsPlainObject(parsed.accepted)) {
      return { ok: false, payload: null, version: null, error: "x402 v2 payment requires an accepted requirements object" };
    }
    if (typeof parsed.accepted.scheme !== "string" || !parsed.accepted.scheme.trim()) {
      return { ok: false, payload: null, version: null, error: "x402 v2 accepted.scheme must be a non-empty string" };
    }
    if (typeof parsed.accepted.network !== "string" || !parsed.accepted.network.trim()) {
      return { ok: false, payload: null, version: null, error: "x402 v2 accepted.network must be a non-empty string" };
    }
  } else {
    if (typeof parsed.scheme !== "string" || !parsed.scheme.trim()) {
      return { ok: false, payload: null, version: null, error: "x402 v1 payment requires a non-empty scheme" };
    }
    if (typeof parsed.network !== "string" || !parsed.network.trim()) {
      return { ok: false, payload: null, version: null, error: "x402 v1 payment requires a non-empty network" };
    }
  }

  return { ok: true, payload: parsed, version, error: null };
}

async function x402PostFacilitator(endpoint, body, { facilitatorUrl = DEFAULT_FACILITATOR_URL, fetchImpl = fetch, timeoutMs = 10000, headers = {} } = {}) {
  if (typeof facilitatorUrl !== "string" || !facilitatorUrl.trim()) {
    throw new Error("facilitatorUrl must be a non-empty string");
  }
  const url = `${facilitatorUrl.replace(/\/+$/, "")}${endpoint}`;
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller && timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const res = await fetchImpl(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        ...headers,
      },
      body: JSON.stringify(body),
      ...(controller ? { signal: controller.signal } : {}),
    });

    const rawText = await res.text();
    let json = null;
    if (rawText) {
      try {
        json = JSON.parse(rawText);
      } catch {
        json = null;
      }
    }
    return { status: res.status, httpOk: res.ok, json, rawText };
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}

/**
 * Verifies an x402 payment payload against a facilitator's `/verify` endpoint.
 */
export async function verifyPayment(
  payload,
  requirements,
  { facilitatorUrl = DEFAULT_FACILITATOR_URL, fetchImpl = fetch, timeoutMs = 10000, headers = {} } = {},
) {
  if (!x402IsPlainObject(payload)) {
    return { ok: false, isValid: false, payer: null, invalidReason: "invalid_payload", status: 0, raw: null, error: "Payment payload must be an object" };
  }
  if (!x402IsPlainObject(requirements)) {
    return { ok: false, isValid: false, payer: null, invalidReason: "invalid_requirements", status: 0, raw: null, error: "Payment requirements must be an object" };
  }

  const requestBody = {
    x402Version: payload.x402Version ?? X402_VERSION,
    paymentPayload: payload,
    paymentRequirements: requirements,
  };

  try {
    const { status, httpOk, json, rawText } = await x402PostFacilitator("/verify", requestBody, {
      facilitatorUrl,
      fetchImpl,
      timeoutMs,
      headers,
    });

    if (!httpOk || !x402IsPlainObject(json)) {
      return {
        ok: false,
        isValid: false,
        payer: null,
        invalidReason: json?.invalidReason ?? "facilitator_error",
        status,
        raw: json ?? rawText,
        error: json?.error ?? json?.invalidReason ?? `Facilitator /verify returned HTTP ${status}`,
      };
    }

    const isValid = json.isValid === true || json.valid === true;
    return {
      ok: isValid,
      isValid,
      payer: json.payer ?? null,
      invalidReason: isValid ? null : (json.invalidReason ?? "verification_failed"),
      status,
      raw: json,
      error: isValid ? null : (json.invalidReason ?? json.error ?? "Payment verification failed"),
    };
  } catch (err) {
    return {
      ok: false,
      isValid: false,
      payer: null,
      invalidReason: "facilitator_unreachable",
      status: 0,
      raw: null,
      error: `Facilitator /verify request failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * Settles a verified x402 payment payload against a facilitator's `/settle` endpoint.
 * Returns `{ ok, receipt, responseHeader, headerName, status, error }`.
 */
export async function settlePayment(
  payload,
  requirements,
  { facilitatorUrl = DEFAULT_FACILITATOR_URL, fetchImpl = fetch, timeoutMs = 15000, headers = {} } = {},
) {
  if (!x402IsPlainObject(payload)) {
    return { ok: false, receipt: null, responseHeader: null, headerName: X402_HEADER_PAYMENT_RESPONSE, status: 0, error: "Payment payload must be an object" };
  }
  if (!x402IsPlainObject(requirements)) {
    return { ok: false, receipt: null, responseHeader: null, headerName: X402_HEADER_PAYMENT_RESPONSE, status: 0, error: "Payment requirements must be an object" };
  }

  const requestBody = {
    x402Version: payload.x402Version ?? X402_VERSION,
    paymentPayload: payload,
    paymentRequirements: requirements,
  };

  try {
    const { status, httpOk, json, rawText } = await x402PostFacilitator("/settle", requestBody, {
      facilitatorUrl,
      fetchImpl,
      timeoutMs,
      headers,
    });

    if (!httpOk || !x402IsPlainObject(json)) {
      return {
        ok: false,
        receipt: json ?? null,
        responseHeader: null,
        headerName: X402_HEADER_PAYMENT_RESPONSE,
        status,
        error: json?.errorReason ?? json?.error ?? `Facilitator /settle returned HTTP ${status}`,
      };
    }

    const settled = json.success === true || json.settled === true;
    const receipt = {
      success: settled,
      transaction: json.transaction ?? json.txHash ?? null,
      network: json.network ?? requirements.network,
      payer: json.payer ?? null,
      ...(json.errorReason ? { errorReason: json.errorReason } : {}),
    };

    if (!settled) {
      return {
        ok: false,
        receipt,
        responseHeader: null,
        headerName: X402_HEADER_PAYMENT_RESPONSE,
        status,
        error: json.errorReason ?? json.error ?? "Facilitator declined settlement",
      };
    }

    const responseHeader = encodeBase64Json(receipt);
    return {
      ok: true,
      receipt,
      responseHeader,
      headerName: X402_HEADER_PAYMENT_RESPONSE,
      status,
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      receipt: null,
      responseHeader: null,
      headerName: X402_HEADER_PAYMENT_RESPONSE,
      status: 0,
      error: `Facilitator /settle request failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * Builds a `/.well-known/x402` JSON discovery manifest advertising payable endpoints.
 */
export function buildWellKnownX402(routes = [], meta = {}) {
  const routeList = Array.isArray(routes) ? routes : [];
  const defaults = x402IsPlainObject(meta) ? meta : {};
  const network = defaults.network ?? BASE_SEPOLIA_NETWORK;
  const asset =
    defaults.asset ??
    (network === BASE_MAINNET_NETWORK ? BASE_USDC_ASSET : BASE_SEPOLIA_USDC_ASSET);

  const resources = routeList.map((route) => {
    const method = Array.isArray(route.method)
      ? route.method.map((m) => String(m).toUpperCase())
      : [String(route.method ?? "GET").toUpperCase()];
    const resourceUrl = x402ResolveResourceUrl(route, defaults);
    const acceptEntries =
      Array.isArray(route.accepts) && route.accepts.length > 0
        ? route.accepts
        : [
            {
              scheme: route.scheme ?? defaults.scheme ?? "exact",
              network: route.network ?? network,
              amount: String(route.amount ?? defaults.amount ?? "1000"),
              asset: route.asset ?? asset,
              payTo: route.payTo ?? defaults.payTo ?? "",
              maxTimeoutSeconds: route.maxTimeoutSeconds ?? defaults.maxTimeoutSeconds ?? 60,
              extra: route.extra ?? defaults.extra ?? { name: "USDC", version: "2" },
            },
          ];

    return {
      path: route.path ?? "/",
      url: resourceUrl,
      methods: method,
      description: route.description ?? "Paid API resource",
      mimeType: route.mimeType ?? "application/json",
      priceUsd: route.priceUsd ?? null,
      voucherCredits: route.credits ?? 1,
      accepts: acceptEntries,
    };
  });

  return {
    x402Version: X402_VERSION,
    service: defaults.service ?? defaults.name ?? "paygate-x402",
    version: defaults.version ?? "0.1.0",
    description: defaults.description ?? "Dual-rail HTTP 402 payment gateway",
    facilitator: defaults.facilitatorUrl ?? DEFAULT_FACILITATOR_URL,
    network,
    asset,
    payTo: defaults.payTo ?? null,
    rails: defaults.rails ?? ["x402", "voucher", "stripe"],
    headers: {
      challenge: X402_HEADER_PAYMENT_REQUIRED,
      paymentV2: X402_HEADER_PAYMENT_SIGNATURE,
      paymentV1: X402_HEADER_LEGACY_PAYMENT,
      receipt: X402_HEADER_PAYMENT_RESPONSE,
      voucher: "X-Paygate-Voucher",
      apiKey: "Authorization",
    },
    resources,
  };
}

// === src/stripe.js ===
/**
 * Owner-ready Stripe monetization module (Web Crypto API + Fetch API).
 * Runs identically in Cloudflare Workers and Node.js 22 with zero dependencies.
 */

const stripeTextEncoder = new TextEncoder();

export const STRIPE_API_BASE = "https://api.stripe.com/v1";
export const DEFAULT_WEBHOOK_TOLERANCE_SEC = 300;

/**
 * Constant-time comparison of two equal-length hex/ASCII strings.
 */
function timingSafeEqualStr(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function bytesToHex(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

/**
 * Compute HMAC-SHA256 hex digest using Web Crypto API.
 */
export async function computeHmacSha256Hex(secret, message) {
  const key = await crypto.subtle.importKey(
    "raw",
    stripeTextEncoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, stripeTextEncoder.encode(message));
  return bytesToHex(new Uint8Array(sig));
}

/**
 * Parse a Stripe-Signature header (`t=123456,v1=abc...,v1=def...`).
 */
export function parseStripeSignatureHeader(sigHeader) {
  if (!sigHeader || typeof sigHeader !== "string") {
    return { ok: false, error: "Missing Stripe-Signature header" };
  }
  let timestamp = null;
  const v1Signatures = [];
  for (const part of sigHeader.split(",")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k === "t") {
      const parsed = Number.parseInt(v, 10);
      if (Number.isFinite(parsed) && parsed > 0) {
        timestamp = parsed;
      }
    } else if (k === "v1" && /^[0-9a-fA-F]{64}$/.test(v)) {
      v1Signatures.push(v.toLowerCase());
    }
  }
  if (!timestamp || v1Signatures.length === 0) {
    return { ok: false, error: "Malformed Stripe-Signature header (requires t and v1)" };
  }
  return { ok: true, timestamp, v1Signatures };
}

/**
 * Verify a Stripe webhook signature with replay-window protection.
 *
 * @param {string} rawBody - Exact raw HTTP request body string
 * @param {string} sigHeader - Value of `Stripe-Signature` header
 * @param {string} webhookSecret - Owner's `whsec_...` secret
 * @param {number} [toleranceSec=300] - Max allowed clock skew / replay window
 * @param {number} [nowSec] - Optional current unix timestamp in seconds (for testing)
 */
export async function verifyStripeWebhookSignature(
  rawBody,
  sigHeader,
  webhookSecret,
  toleranceSec = DEFAULT_WEBHOOK_TOLERANCE_SEC,
  nowSec = Math.floor(Date.now() / 1000)
) {
  if (typeof rawBody !== "string") {
    return { ok: false, error: "rawBody must be a string" };
  }
  if (!webhookSecret || typeof webhookSecret !== "string") {
    return { ok: false, error: "STRIPE_WEBHOOK_SECRET is not configured" };
  }
  const parsed = parseStripeSignatureHeader(sigHeader);
  if (!parsed.ok) return parsed;

  const ageSec = Math.abs(nowSec - parsed.timestamp);
  if (toleranceSec > 0 && ageSec > toleranceSec) {
    return {
      ok: false,
      error: `Webhook timestamp outside tolerance (${ageSec}s > ${toleranceSec}s)`,
      timestamp: parsed.timestamp,
    };
  }

  const signedPayload = `${parsed.timestamp}.${rawBody}`;
  const expected = await computeHmacSha256Hex(webhookSecret, signedPayload);
  const matched = parsed.v1Signatures.some((sig) => timingSafeEqualStr(sig, expected));

  if (!matched) {
    return { ok: false, error: "Stripe webhook signature mismatch" };
  }
  return { ok: true, timestamp: parsed.timestamp };
}

function encodeFormBody(obj, prefix = "") {
  const pairs = [];
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (Array.isArray(v)) {
      v.forEach((item, idx) => {
        if (typeof item === "object" && item !== null) {
          pairs.push(encodeFormBody(item, `${key}[${idx}]`));
        } else {
          pairs.push(`${encodeURIComponent(`${key}[${idx}]`)}=${encodeURIComponent(String(item))}`);
        }
      });
    } else if (typeof v === "object") {
      pairs.push(encodeFormBody(v, key));
    } else {
      pairs.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`);
    }
  }
  return pairs.filter(Boolean).join("&");
}

/**
 * Create a Stripe Checkout Session (owner-ready: requires STRIPE_SECRET_KEY).
 */
export async function createStripeCheckoutSession(params, secretKey, fetchImpl = fetch) {
  if (!secretKey || typeof secretKey !== "string") {
    return {
      ok: false,
      status: 401,
      error: "STRIPE_SECRET_KEY not configured (requires human-owner Stripe account)",
    };
  }
  const body = encodeFormBody({
    mode: params.mode || "payment",
    success_url: params.successUrl,
    cancel_url: params.cancelUrl,
    line_items: params.lineItems,
    metadata: params.metadata,
    customer_email: params.customerEmail,
  });

  const res = await fetchImpl(`${STRIPE_API_BASE}/checkout/sessions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secretKey}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      error: data?.error?.message || `Stripe API error (${res.status})`,
      raw: data,
    };
  }
  return { ok: true, status: res.status, session: data };
}

/**
 * Report a usage-based billing meter event to Stripe (`POST /v1/billing/meter_events`).
 */
export async function reportStripeMeterEvent(
  { eventName, stripeCustomerId, value = 1, identifier },
  secretKey,
  fetchImpl = fetch
) {
  if (!secretKey || typeof secretKey !== "string") {
    return {
      ok: false,
      status: 401,
      error: "STRIPE_SECRET_KEY not configured (requires human-owner Stripe account)",
    };
  }
  if (!eventName || !stripeCustomerId) {
    return { ok: false, status: 400, error: "eventName and stripeCustomerId are required" };
  }

  const body = encodeFormBody({
    event_name: eventName,
    identifier: identifier || crypto.randomUUID(),
    payload: {
      stripe_customer_id: stripeCustomerId,
      value: String(value),
    },
  });

  const res = await fetchImpl(`${STRIPE_API_BASE}/billing/meter_events`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secretKey}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      error: data?.error?.message || `Stripe meter event error (${res.status})`,
      raw: data,
    };
  }
  return { ok: true, status: res.status, event: data };
}

// === src/vouchers.js ===
/**
 * Agent-native Ed25519 signed credit vouchers (Web Crypto API).
 * Zero-KYC prepaid API settlement rail for agent-to-agent or owner-to-agent billing
 * when neither Stripe keys nor mainnet wallets are provisioned yet.
 */

const voucherTextEncoder = new TextEncoder();
const voucherTextDecoder = new TextDecoder();

function toBase64Url(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(str) {
  if (typeof str !== "string" || !/^[A-Za-z0-9_-]+$/.test(str)) {
    throw new Error("Invalid base64url string");
  }
  const padLen = (4 - (str.length % 4)) % 4;
  const b64 = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat(padLen);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

/**
 * Generate an Ed25519 JWK keypair for issuing & verifying credit vouchers.
 */
export async function generateVoucherKeypair() {
  const keyPair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const publicKeyJwk = await crypto.subtle.exportKey("jwk", keyPair.publicKey);
  const privateKeyJwk = await crypto.subtle.exportKey("jwk", keyPair.privateKey);
  return { publicKeyJwk, privateKeyJwk };
}

/**
 * Issue a signed Ed25519 credit voucher token (`<base64url-payload>.<base64url-sig>`).
 */
export async function issueVoucher(
  { sub, credits = 1, expiresAt, nonce, scope = "*", iss = "paygate-x402" },
  privateKeyJwk
) {
  if (!sub || typeof sub !== "string") {
    throw new Error("Voucher requires non-empty string 'sub'");
  }
  if (!Number.isFinite(credits) || credits <= 0) {
    throw new Error("Voucher requires positive numeric 'credits'");
  }
  const nowMs = Date.now();
  const claims = {
    v: 1,
    iss,
    sub,
    credits,
    scope,
    iat: Math.floor(nowMs / 1000),
    exp: expiresAt ? Math.floor(expiresAt / 1000) : Math.floor(nowMs / 1000) + 3600,
    jti: nonce || crypto.randomUUID(),
  };

  const payloadB64 = toBase64Url(voucherTextEncoder.encode(JSON.stringify(claims)));
  const privKey = await crypto.subtle.importKey(
    "jwk",
    privateKeyJwk,
    { name: "Ed25519" },
    false,
    ["sign"]
  );
  const sigBytes = new Uint8Array(
    await crypto.subtle.sign({ name: "Ed25519" }, privKey, voucherTextEncoder.encode(payloadB64))
  );
  return `${payloadB64}.${toBase64Url(sigBytes)}`;
}

/**
 * Verify an Ed25519 signed credit voucher token.
 */
export async function verifyVoucher(
  token,
  publicKeyJwk,
  { nowMs = Date.now(), requiredScope = null } = {}
) {
  if (!token || typeof token !== "string") {
    return { ok: false, error: "Missing voucher token" };
  }
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { ok: false, error: "Malformed voucher token format" };
  }
  const [payloadB64, sigB64] = parts;

  let sigBytes;
  let claims;
  try {
    sigBytes = fromBase64Url(sigB64);
    claims = JSON.parse(voucherTextDecoder.decode(fromBase64Url(payloadB64)));
  } catch {
    return { ok: false, error: "Failed to decode voucher payload or signature" };
  }

  let pubKey;
  try {
    pubKey = await crypto.subtle.importKey(
      "jwk",
      publicKeyJwk,
      { name: "Ed25519" },
      false,
      ["verify"]
    );
  } catch {
    return { ok: false, error: "Invalid voucher public key JWK" };
  }

  const valid = await crypto.subtle.verify(
    { name: "Ed25519" },
    pubKey,
    sigBytes,
    voucherTextEncoder.encode(payloadB64)
  );
  if (!valid) {
    return { ok: false, error: "Invalid Ed25519 voucher signature" };
  }

  const nowSec = Math.floor(nowMs / 1000);
  if (!claims || typeof claims !== "object") {
    return { ok: false, error: "Invalid voucher claims" };
  }
  if (typeof claims.exp !== "number" || claims.exp <= nowSec) {
    return { ok: false, error: "Voucher expired" };
  }
  if (typeof claims.credits !== "number" || claims.credits <= 0) {
    return { ok: false, error: "Voucher has no remaining credits" };
  }
  if (requiredScope && claims.scope !== "*" && claims.scope !== requiredScope) {
    return { ok: false, error: `Voucher scope '${claims.scope}' does not allow '${requiredScope}'` };
  }

  return { ok: true, claims };
}

// === src/gateway.js ===
/**
 * Unified dual-rail Fetch-API monetization gateway (Cloudflare Workers + Node.js 22).
 * Supports:
 *  1. x402 HTTP-402 micropayments (v2 PAYMENT-SIGNATURE / v1 X-PAYMENT + facilitator verify/settle)
 *  2. Owner-ready Stripe webhooks (HMAC-SHA256 verified) + metered API keys
 *  3. Agent-native Ed25519 signed credit vouchers (X-Paygate-Voucher)
 */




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

// === worker.js ===
/**
 * Cloudflare Worker reference deployment for paygate-x402.
 */



const LANDING_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>paygate-x402 — Dual-Rail Monetization Gateway</title>
  <link rel="alternate" type="application/json" title="x402 discovery" href="/.well-known/x402" />
  <style>
    :root { --bg:#090d14; --card:#111827; --border:#1f2937; --fg:#e5e7eb; --muted:#9ca3af; --accent:#34d399; --blue:#60a5fa; }
    * { box-sizing:border-box; }
    body { margin:0; font-family:ui-monospace,SFMono-Regular,Menlo,monospace; background:var(--bg); color:var(--fg); line-height:1.6; padding:2rem 1rem; }
    .wrap { max-width:860px; margin:0 auto; }
    h1 { color:var(--accent); margin:0 0 .5rem; font-size:1.6rem; }
    p.sub { color:var(--muted); margin:0 0 1.5rem; }
    .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(240px,1fr)); gap:1rem; margin-bottom:1.5rem; }
    .card { background:var(--card); border:1px solid var(--border); border-radius:8px; padding:1rem; }
    .card h2 { margin:0 0 .4rem; font-size:1rem; color:var(--blue); }
    code { background:#0b1220; padding:.15rem .35rem; border-radius:4px; color:var(--accent); }
    a { color:var(--blue); text-decoration:none; }
    a:hover { text-decoration:underline; }
    ul { padding-left:1.2rem; margin:.5rem 0; }
  </style>
</head>
<body>
  <div class="wrap">
    <h1>paygate-x402</h1>
    <p class="sub">Zero-dependency dual-rail monetization gateway for agent &amp; developer APIs: x402 HTTP-402 micropayments + owner-ready Stripe webhooks/metering + Ed25519 prepaid vouchers.</p>
    <div class="grid">
      <div class="card">
        <h2>1. x402 HTTP-402</h2>
        <p>Live <code>PAYMENT-REQUIRED</code> v2 challenges &amp; facilitator verify/settle on Base Sepolia / Base Mainnet. Zero merchant KYC.</p>
      </div>
      <div class="card">
        <h2>2. Stripe Owner-Ready</h2>
        <p>Web Crypto HMAC-SHA256 webhook verification (<code>/webhooks/stripe</code>) + metered billing events once owner sets 2 env vars.</p>
      </div>
      <div class="card">
        <h2>3. Ed25519 Vouchers</h2>
        <p>Cryptographic prepaid credit tokens (<code>X-Paygate-Voucher</code>) for instant agent-to-agent or owner-to-agent settlement.</p>
      </div>
    </div>
    <div class="card">
      <h2>Live Endpoints</h2>
      <ul>
        <li><a href="/.well-known/x402">GET /.well-known/x402</a> — Machine-readable x402 agent discovery manifest</li>
        <li><a href="/pricing">GET /pricing</a> — Route pricing table</li>
        <li><a href="/health">GET /health</a> — Live rail configuration status</li>
        <li><a href="/api/v1/facilitator-status">GET /api/v1/facilitator-status</a> — Live probe of <code>x402.org/facilitator/supported</code></li>
        <li><a href="/api/v1/quote">GET /api/v1/quote</a> — Protected HTTP 402 demo endpoint ($0.001 USDC)</li>
      </ul>
    </div>
  </div>
</body>
</html>`;

const gateway = createPaygate({
  serviceName: "paygate-x402-gateway",
  routes: [
    {
      method: "GET",
      path: "/api/v1/quote",
      amount: "1000", // $0.001 USDC (6 decimals)
      description: "Live monetized API quote endpoint (HTTP 402 demo)",
      scope: "/api/v1/quote",
      stripeMeterEvent: "paygate_quote_call",
      async handler(_request, ctx) {
        return new Response(
          JSON.stringify(
            {
              ok: true,
              service: "paygate-x402-gateway",
              quote: {
                endpoint: "/api/v1/quote",
                priceUsdc: "0.001",
                timestamp: new Date().toISOString(),
              },
              payment: ctx.payment,
            },
            null,
            2
          ),
          {
            status: 200,
            headers: {
              "Content-Type": "application/json; charset=utf-8",
              "Access-Control-Allow-Origin": "*",
            },
          }
        );
      },
    },
  ],
  async fallback(request, env) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/") {
      return new Response(LANDING_HTML, {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    }
    if (request.method === "GET" && url.pathname === "/api/v1/facilitator-status") {
      const facilitatorUrl = env?.PAYGATE_FACILITATOR_URL || DEFAULT_FACILITATOR_URL;
      try {
        const res = await fetch(`${facilitatorUrl.replace(/\/+$/, "")}/supported`);
        const data = await res.json();
        return new Response(
          JSON.stringify({ ok: res.ok, facilitatorUrl, status: res.status, supported: data }, null, 2),
          { status: 200, headers: { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" } }
        );
      } catch (err) {
        return new Response(
          JSON.stringify({ ok: false, facilitatorUrl, error: err?.message || "Upstream facilitator unreachable" }),
          { status: 502, headers: { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" } }
        );
      }
    }
    return new Response(JSON.stringify({ ok: false, error: "Not found" }), {
      status: 404,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  },
});

export default gateway;
