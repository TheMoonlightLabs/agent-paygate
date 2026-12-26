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
