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
