# Side A Records checkout

See the [project README](../README.md) for the FastAPI, Stripe CLI and Bakong setup. Run `npm ci` and `npm run dev` from this directory. Open the local URL printed by Next.js. For Stripe redirects, the backend's `CHECKOUT_URL` must match that URL, including the port.

## Inspect requests with Redux DevTools

1. Open the checkout in development mode with the Redux DevTools browser extension enabled. Select **Payment checkout** in the Redux panel.
2. Filter the action list by an endpoint name from the table. Select a `pending`, `fulfilled` or `rejected` action. **Action → meta → arg → originalArgs** contains the request input. **Action → payload** contains the result or API error.
3. Expand **State → paymentApi → queries** for active status and QR requests, or **mutations** for the current checkout creation. Unused entries are removed when the component unmounts. Use the action history to inspect previous attempts.

All four FastAPI requests are defined in [paymentApi.ts](src/store/paymentApi.ts). The Next.js route handlers proxy these requests to FastAPI on port 8000 and attach the IAM access token from the HttpOnly session cookie.

| Endpoint filter | HTTP request | When to look |
|---|---|---|
| `createPayment` | `POST /api/payments` | Load checkout, switch method or Stripe mode, or request a fresh QR. |
| `getPaymentQr` | `GET /api/payments/{id}/qr` | Select Bakong KHQR. The PNG appears on the page. |
| `checkBakong` | `POST /api/payments/{id}/check` | The first check runs ten seconds after QR creation. While pending, the page checks about every 31 seconds. Each eligible verification uses Bakong quota; configure `BAKONG_POLL_INTERVAL_SECONDS` to match the desired provider request interval. |
| `getPayment` | `GET /api/payments/{id}` | Open `/?payment_id=123` with an existing payment ID. Pending results refresh every three seconds until the payment is finalized or checkout is cancelled. |

A quick check without a bank transfer is to select Bakong, find the payment ID in the `createPayment` result and open the result URL in a second tab. Only approve a QR in your banking app if you intend to send real money.

[store.ts](src/store/store.ts) configures the reducer, middleware and development tools. DevTools masks session secrets, hosted checkout URLs and QR images. The browser Network panel can still contain private checkout values. Avoid sharing raw captures.

[StoreProvider.tsx](src/app/StoreProvider.tsx) creates a store for the checkout. [page.tsx](src/app/page.tsx) consumes the generated hooks, [payment.ts](src/app/payment.ts) holds the demo order and types, and [stripe-checkout.tsx](src/app/stripe-checkout.tsx) uses Stripe.js directly for card collection and confirmation. Card details stay out of Redux.

## Part 3 storefront

Open `/store` to sign in through IAM, read business catalog products, add them to the cart, load the matching Customer Service profile, and create an order through Order Service. Checkout sends only the order ID to FastAPI; FastAPI reads the trusted amount from Order Service. The session uses an HttpOnly cookie and a PKCE verifier. Configure the service URLs and OAuth client values in `.env.local` from `.env.example`.

Use `npm run lint` and `npm run build` to check the frontend.

Choose a payment method before starting a checkout. Reloading an order resumes its active attempt. Cancel an open Stripe session before selecting another mode or Bakong. A Bakong attempt remains active until a bank lookup confirms payment or checks the expired QR.

## Bakong KHQR card

Select **Bakong KHQR** to see the receiver, amount, currency and live expiry countdown. **Download KHQR** saves the same card as a PNG. The saved QR expires at the same time as the original.

[KhqrCard](src/app/khqr-card.tsx) follows the [NBC KHQR Card Guideline](https://bakong.nbc.gov.kh/download/KHQR/guideline/KHQR%20Card%20Guideline.pdf). It draws the QR from the API inside the card margins. Keep the crop in sync with the API's four-module border and ten pixels per module.
