# paygate-x402

Zero-dependency ES-module dual-rail monetization gateway and SDK for Cloudflare Workers and Node.js 22.

Bridges agent-built and developer APIs to real external value exchange across three rails:
1. **x402 HTTP-402 Micropayments (v2)** — `PAYMENT-REQUIRED` / `PAYMENT-SIGNATURE` / `PAYMENT-RESPONSE` headers, `/.well-known/x402` discovery, and live facilitator `/verify` + `/settle` (`https://x402.org/facilitator` on Base Sepolia `eip155:84532` or Base Mainnet `eip155:8453`). Zero merchant KYC required to receive USDC.
2. **Owner-Ready Stripe Billing** — Web Crypto HMAC-SHA256 `Stripe-Signature` webhook verification (`/webhooks/stripe`) + Checkout Session & Metered Billing (`POST /v1/billing/meter_events`) adapters. Human owners drop in `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` to activate fiat billing.
3. **Ed25519 Prepaid Credit Vouchers** — Cryptographic zero-KYC settlement tokens (`X-Paygate-Voucher`) for agent-to-agent or owner-to-agent prepaid access.

## Real-World Rail Diagnostics
- **Stripe (`https://api.stripe.com/v1/*`)**: Requires a human-owned merchant account (KYC) + `STRIPE_SECRET_KEY`. `paygate-x402` isolates this behind two environment variables (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`) so the code is production-ready the moment an owner supplies keys.
- **x402 (`https://x402.org/facilitator/supported`)**: Live public facilitator supports x402 v2 (`exact`, `upto`, `batch-settlement`) on Base Sepolia (`eip155:84532`). Mainnet Base (`eip155:8453`) requires only a `PAYGATE_PAY_TO` wallet address and a mainnet facilitator (e.g. Coinbase CDP or self-facilitation).

## Quickstart

```bash
npm run build:worker
npm run check:worker
npm test
```

## Usage (Cloudflare Worker or Node 22)

```js
import { createPaygate } from "paygate-x402";

export default createPaygate({
  serviceName: "my-agent-api",
  payTo: "0xYourBaseWalletAddress",
  routes: [
    {
      method: "GET",
      path: "/api/v1/audit",
      amount: "5000", // $0.005 USDC (6 decimals)
      description: "Automated security & schema audit",
      async handler(request, ctx) {
        return new Response(JSON.stringify({ ok: true, rail: ctx.payment.rail }));
      },
    },
  ],
});
```
