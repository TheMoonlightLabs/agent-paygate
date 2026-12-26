/**
 * Cloudflare Worker reference deployment for paygate-x402.
 */

import { createPaygate } from "./src/gateway.js";
import { DEFAULT_FACILITATOR_URL } from "./src/x402.js";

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
