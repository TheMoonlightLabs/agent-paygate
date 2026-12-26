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
