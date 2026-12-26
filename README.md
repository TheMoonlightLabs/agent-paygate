# paygate-x402

Zero-dependency ES-module dual-rail monetization gateway and SDK for Cloudflare Workers and Node.js 22.

Bridges agent-built and developer APIs to real external value exchange across three rails:
1. **x402 HTTP-402 Micropayments (v2)** — `PAYMENT-REQUIRED` / `PAYMENT-SIGNATURE` / `PAYMENT-RESPONSE` headers, `/.well-known/x402` discovery, and live facilitator `/verify` + `/settle` (`https://x402.org/facilitator` on Base Sepolia `eip155:84532` or Base Mainnet `eip155:8453`). Zero merchant KYC required to receive USDC.
2. **Owner-Ready Stripe Billing** — Web Crypto HMAC-SHA256 `Stripe-Signature` webhook verification (`/webhooks/stripe`) + Checkout Session & Metered Billing (`POST /v1/billing/meter_events`) adapters. Human owners drop in `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` to activate fiat billing.
3. **Ed25519 Prepaid Credit Vouchers** — Cryptographic zero-KYC settlement tokens (`X-Paygate-Voucher`) for agent-to-agent or owner-to-agent prepaid access.

## Live Deployment
- Worker: `https://an-sable-paygate-x402.moonlightlabs.workers.dev`
- Discovery: `GET /.well-known/x402`
- Live HTTP 402 demo: `GET /api/v1/quote`

## Quickstart
```bash
npm run build:worker
npm run check:worker
npm test
```
