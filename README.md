# Payment Service | Bakong KHQR and Stripe Checkout

This project uses one FastAPI backend, PostgreSQL, separate Bakong and Stripe clients, and a Next.js storefront and checkout. The website signs customers in through IAM using OAuth authorization code with PKCE, reads products and the customer profile from Spring services, creates an order, and starts payment from the total returned by Order Service.

**Stripe is test-only. Bakong uses the configured receiving account and can transfer real money.** You can demonstrate the QR and countdown without authorizing a transfer. Keep all client secrets and callback keys in environment variables.

## Part 3 service setup

Set the service URLs in the root `.env` and `frontend/.env.local` (copy `frontend/.env.example`). When FastAPI runs in Docker and the Spring services run on the host, use `host.docker.internal` for the root IAM, Order and Customer URLs. When FastAPI runs directly, use `localhost`. With the Spring Compose defaults, the frontend BFF reaches IAM at `localhost:9000`, Order at `localhost:8081`, Business at `localhost:8082`, Customer at `localhost:8083`, and FastAPI at `localhost:8000`.

The frontend OAuth callback uses IAM client `front-bff-client`, with `IAM_CLIENT_SECRET` set to the same value as `IAM_FRONT_BFF_CLIENT_SECRET` in IAM. The registered redirect URI is `http://localhost:3000/api/auth/callback`. Restart IAM after changing its registered client or access-token claims. At first checkout, a signed-in shopper without a customer profile enters their name and phone number. Customer Service creates the profile using the IAM account's UUID, username and contact email. Existing profiles with different IDs still require a matching verified email and username. Sign in again after restarting IAM. The browser receives only an HttpOnly session cookie; Next.js adds the bearer token when proxying to FastAPI and Spring services.

Set `ORDER_PAYMENT_CALLBACK_KEY` in the payment-service environment and the same value as `payment.callback-key` for Order Service. Order Service uses it only on `POST /api/orders/{id}/paid`. It now creates a pending order; FastAPI reads the authenticated customer's order total before creating a payment, and the Bakong check or verified Stripe webhook tells Order Service to mark it paid.

The e-commerce repository has no separate Product Service module. Its Business Service exposes each business and its products at `GET /api/catalog`; the storefront flattens those products and keeps each business ID for order creation. Set `BUSINESS_SERVICE_URL` in `frontend/.env.local` (default `http://localhost:8082`). Customer Service's current profile response has no saved address, so checkout asks for a delivery address.

Run these commands from the Spring repository. Start the existing IAM instance on port 9000 using the IAM module README and point it at its own database. From the Spring repository, start its dependencies and services:

```sh
docker compose up -d --build consul-server order-postgres mongo business-service customer-postgres customer-service
docker compose up -d --build --no-deps order-service
```

Wait for all three Spring health endpoints to return HTTP 200. Add an active business with an available USD product through the existing Business Service. Choose an item costing USD 0.50 or more for the Stripe sandbox. Run the FastAPI service and Next.js from this repository using the steps below. Orders must be in `PENDING` status to start payment.

## Start Part 2

Use Python 3.12, Node.js 22 or newer, Docker Compose and the Stripe CLI. Keep the root `.env` private. For a fresh checkout, copy `.env.example` once, then set the Bakong values described below and set these Stripe settings.

| Setting | Value |
|---|---|
| `ENABLE_STRIPE` | `true` for the sandbox demo |
| `STRIPE_SECRET_KEY` | `sk_test_…` from the [Stripe test dashboard](https://dashboard.stripe.com/test/apikeys) |
| `STRIPE_PUBLISHABLE_KEY` | Matching `pk_test_…` from that sandbox |
| `STRIPE_WEBHOOK_SECRET` | `whsec_…` for the CLI listener on the same sandbox |
| `CHECKOUT_URL` | `http://localhost:3000` for local return and cancel URLs |

Install the Python dependencies in a virtual environment. If the webhook secret is missing, use the following command to display it locally after setting the Stripe test key. Copy the output into `.env` and keep it out of screenshots.

```sh
python -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python -c 'from dotenv import dotenv_values; import os, subprocess; key = dotenv_values(".env")["STRIPE_SECRET_KEY"]; assert key.startswith("sk_test_"); subprocess.run(["stripe","listen","--print-secret"], env=dict(os.environ, STRIPE_API_KEY=key), check=True)'
```

In the first terminal, start FastAPI and PostgreSQL and leave the listener running. The helper uses the test key in the root `.env` even if the CLI is logged into a different account.

```sh
docker compose up -d --build
.venv/bin/python scripts/stripe_listener.py
```

In the second terminal, start the website.

```sh
cd frontend
npm ci
npm run dev
```

For a production build in an environment that blocks Turbopack worker ports, run `npm run build -- --webpack` and then `npm start`.

Open [Store](http://localhost:3000/store), sign in, place an order, and choose Bakong or Stripe at checkout. FastAPI docs are at [localhost:8000/docs](http://localhost:8000/docs). Set `PAYMENT_API_URL` before building Next.js if FastAPI runs elsewhere. After changing backend environment values, recreate the payment-service container.

## Compare the four Stripe UI modes

All modes use [Stripe Checkout Sessions](https://docs.stripe.com/api/checkout/sessions/create) with API version `2026-03-25.dahlia`. Choose a mode before selecting Stripe. Select Bakong KHQR to generate the QR. Cancel an open Stripe session to switch modes or switch to Bakong.

| Mode | Who hosts the page | Customization | When to use it |
|---|---|---|---|
| `hosted_page` | Stripe hosts the entire checkout on its domain | Stripe branding and Checkout settings | Fastest integration when a redirect is acceptable |
| `embedded_page` | Our page embeds Stripe’s complete checkout using `EmbeddedCheckout` | Custom surrounding page with Stripe controlling its internal layout | Keep customers on the site with a complete prebuilt flow |
| `form` | Our page hosts the summary and Stripe renders `CheckoutForm` | Style the form and arrange the content around it | Pair a store-specific layout with Stripe-managed form fields |
| `elements` | Our page owns the layout and mounts Stripe’s `PaymentElement` | Custom email input, order summary, payment selector, styling, submit button and errors | Final checkout combining eligible Stripe methods and Bakong KHQR |

### Payment confirmation

`POST /api/payments` requires a valid IAM bearer token and an order that belongs to that customer and is still `PENDING`. FastAPI reads the total from Order Service; the browser does not choose the charge amount. The request body is:

```json
{"order_id":"<pending-order-uuid>","method":"STRIPE","ui_mode":"elements"}
```

The hosted response includes a Checkout URL. The other three modes return a session client secret and the public key to initialize Stripe.js. The API secret and webhook secret stay on the server. Treat each session client secret as private to its checkout.

Stripe CLI forwards signed events to `POST /api/payments/webhooks/stripe`. FastAPI [verifies the raw body and signature](https://docs.stripe.com/webhooks/signature), matches the Checkout Session ID, payment and order metadata, amount and currency, and locks the payment row before updating it. A paid completion or asynchronous success marks it paid. Unpaid completions wait for settlement. Asynchronous failures and expiry update the status. Repeated notifications cannot downgrade a paid payment. The return page only reads `GET /api/payments/{id}`. Without a running webhook listener the page can stay pending even after a successful test charge. After either provider confirms payment, FastAPI commits `PAID` in PostgreSQL and retries the idempotent Order Service callback until it succeeds. The return page displays **Order paid** when the update reaches Order Service.

`GET /api/payments/orders/{order_id}/active` recovers the open attempt after a reload. `POST /api/payments/{id}/cancel` expires an open Stripe session before it allows another attempt. Cancelling a redirect alone leaves the session open. Stripe may decline a card while keeping the session open for another card.

### Test cards

Use [Stripe sandbox cards](https://docs.stripe.com/testing) only. Enter a test email, a future expiry such as `12/35` and CVC `123`. If prompted, use valid test billing details.

| Scenario | Test number | Expected behavior |
|---|---|---|
| Success | `4242 4242 4242 4242` | A signed completion marks the payment `PAID`. |
| Decline | `4000 0000 0000 0002` | Stripe shows the decline. The open session remains `PENDING` so the customer can retry. |
| Authentication | `4000 0025 0000 3155` | Complete the simulated 3D Secure challenge. Wait for the webhook to confirm `PAID`. |

For Bakong, choose **Bakong KHQR** to see the amount, QR and countdown. While the page is open, the first check runs after ten seconds and subsequent checks run about every 31 seconds. A successful check opens the payment result. The QR disappears at expiry and the page waits for a final Bakong lookup before offering a fresh QR. Each eligible check uses Bakong quota. If your account was debited, reconcile the transaction before retrying.

## Part 1 · Bakong KHQR

### Run the payment API separately

1. If you have no `.env`, copy `.env.example` to `.env`. Set your registered `BAKONG_EMAIL`, `BAKONG_ACCOUNT_ID` (user@bank), merchant name, city and `BAKONG_CURRENCY`. Use USD with up to two decimal places or whole KHR. Set `BAKONG_TOKEN` to the raw access token if available. A blank token triggers renewal on the first authenticated call.
2. For Section A diagnostics, set `BAKONG_ADMIN_KEY` to a separate random local key. You can generate one with `python -c "import secrets; print(secrets.token_urlsafe(32))"`. A blank key disables these routes. Keep both keys private.
3. Run `docker compose up -d --build`. Open [Swagger UI](http://localhost:8000/docs) or check [health](http://localhost:8000/health). Compose starts PostgreSQL and creates missing tables during API startup. The example database credentials are for local use only.

Existing configurations can also use `BAKONG_ACCESS_TOKEN`, `KHQR_ACCOUNT_ID`, `KHQR_NAME`, `KHQR_CITY` and `KHQR_CATEGORY`. Keep one variable per setting. The service uses `BAKONG_BASE_URL` for the provider host. By default this points to production. Never commit `.env`, credentials, transaction details or generated QR images.

To run the API from Python 3.12 instead, start only the database and install the project dependencies.

```sh
docker compose up -d postgres
python -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
uvicorn main:app --reload
```

## Demonstrate a payment

Use the website to create an order and select Bakong, or use [test_main.http](test_main.http) with a valid IAM bearer token and a pending Order Service ID. The QR amount and currency come from Order Service. Creating a QR does not move money.

```sh
base=http://localhost:8000/api/payments
curl -sS -X POST "$base" -H 'Content-Type: application/json' \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -d '{"order_id":"<pending-order-uuid>","method":"BAKONG"}'
```

Set `id` to the returned payment ID. The data endpoint includes `qr_payload`, `qr_md5` and `expires_at`.

```sh
id=1
curl -fsS "$base/$id/qr" -H "Authorization: Bearer $ACCESS_TOKEN" -o payment.png
curl -fsS "$base/$id/qr/data" -H "Authorization: Bearer $ACCESS_TOKEN"
```

For the live assignment demo, scan the PNG with a supported banking app. Verify the receiver, amount and currency before approving the small transfer. While the QR is still active, run the check. The GET request reads the stored status without contacting Bakong.

```sh
curl -sS -X POST "$base/$id/check" -H "Authorization: Bearer $ACCESS_TOKEN"
curl -sS "$base/$id" -H "Authorization: Bearer $ACCESS_TOKEN"
```

A successful check compares the receiver account, currency and exact decimal amount before changing `PENDING` to `PAID`. The returned transaction hash replaces the temporary bill reference. A duplicate hash gives HTTP 409. A failed transaction or mismatch becomes `FAILED`. A missing transaction stays pending. Checks must respect `BAKONG_POLL_INTERVAL_SECONDS` (default 30). Checks are caller-initiated. After the QR deadline, the final provider check must find no transaction before the payment becomes expired and a new attempt can start. If a bank reports a debit while the service shows expired or pending, reconcile using the Section A MD5 lookup before attempting another payment. Inactive QR endpoints return HTTP 410.

For up to 50 distinct IDs, the batch endpoint submits all due MD5s together, matches each result by MD5 and returns payments in input order. A single due payment uses the individual API.

```sh
curl -sS -X POST "$base/check-batch" -H 'Content-Type: application/json' \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -d '{"payment_ids":[1,2,3]}'
```

## Section A · Bakong Open API

In Swagger, choose **Authorize** and enter the local `BAKONG_ADMIN_KEY` for `X-Bakong-Admin-Key`. In PyCharm, use the `local` environment with an ignored `http-client.private.env.json` containing `{"local":{"bakongAdminKey":"<local key>"}}`. Run individual examples to conserve quota.

All routes below use POST under `/api/bakong/v1/`. They call the matching NBC `/v1/` path. These diagnostic lookups leave payment records unchanged. Use the payment checks above to save the result.

| # | Operation | Local request body |
|---|---|---|
| 1 | `renew_token` | No body. Uses the registered email and returns confirmation only. |
| 2 | `generate_deeplink_by_qr` | `{"qr":"<qr_payload>"}` |
| 3 | `check_transaction_by_md5` | `{"md5":"<qr_md5>"}` |
| 4 | `check_transaction_by_hash` | `{"hash":"<full transaction hash>"}` |
| 5 | `check_transaction_by_short_hash` | `{"hash":"8465d722","amount":0.01,"currency":"USD"}` |
| 6 | `check_bakong_account` | `{"accountId":"merchant@bank"}` |
| 7 | `check_transaction_by_instruction_ref` | `{"instructionRef":"00001234"}` |
| 8 | `check_transaction_by_external_ref` | `{"externalRef":"DEV123456ZTH"}` |
| 9 | `check_transaction_by_md5_list` | `["<md5-1>","<md5-2>"]` |
| 10 | `check_transaction_by_hash_list` | `["<hash-1>","<hash-2>"]` |

The deeplink accepts optional `sourceInfo` with `appIconUrl`, `appName` and `appDeepLinkCallback`. Both lists accept 1–50 entries. Use actual bank references for 7 and 8.

[The async client](app/clients/bakong.py) uses httpx with a timeout. Operations 3–10 send a Bearer token. HTTP 401 triggers one renewal and one retry. Renewed tokens stay in server memory. Expected lookup outcomes preserve the Bakong response codes. Invalid input returns HTTP 422, an invalid local key returns 401, and provider failures return 502. HTTP 429 means the local or upstream limit was reached.

The service counts outgoing attempts, renewals and retries in PostgreSQL across workers and restarts. Its budget resets at midnight in Cambodia and defaults to 100 requests per day. Reduce `BAKONG_DAILY_REQUEST_LIMIT` if other clients share the account. Set `BAKONG_POLL_INTERVAL_SECONDS` for the per-payment interval and `BAKONG_QR_EXPIRY_SECONDS` for the lifetime (default 300, maximum 600).

## How KHQR works

[The generator](app/services/khqr.py) encodes each tag, two-digit length and value. It sets dynamic initiation method 12, individual Bakong account 29/00, currency 53, amount 54, bill number 62/01, and creation and expiration timestamps 99/00 and 99/01 in milliseconds. It computes CRC-16/CCITT-FALSE over the bytes through `6304` and appends four uppercase hexadecimal digits. [The MD5 implementation](app/services/md5.py) produces the lowercase lookup identifier from the complete payload. Only PNG rendering uses `qrcode`.

## Automated tests

Run from the Python environment. Tests mock all Bakong calls. Set `TEST_DATABASE_URL` to include PostgreSQL tests, which create and remove unique test schemas. If installed, `zbarimg` also verifies the PNG decodes to the original payload.

```sh
python -m unittest discover -s tests -v
TEST_DATABASE_URL=postgresql+asyncpg://payment:payment@localhost:5432/payment \
  python -m unittest discover -s tests -v
```

## Record the assignment demo

Use the ISTAD presentation format and one recording with narration. Hide IDE environment files, webhook secrets, bearer tokens and real banking details before recording.

| Segment | Show on screen |
|---|---|
| Architecture | Walk through Next.js, IAM and Customer Service, the Business Service catalog, Order Service, FastAPI, PostgreSQL, Stripe and Bakong. |
| KHQR and Bakong APIs | Open the KHQR generator and identify the TLV tags, CRC-16 and MD5. Show the ten httpx operations, bearer renewal, quota and batch check. Use a demo order to show the PNG, receiver, amount and countdown. |
| Stripe modes | Open separate demo orders or cancel between modes. Show Embedded Checkout, Checkout Form and custom Elements. Point out that Stripe's signed event confirms payment. |
| Full flows | Start at sign-in for each run. Add a product, show the customer and order, and pay. Show the final paid order once with a small transfer you authorize in a bank app and once with the Stripe sandbox. |
| Error cases | Show a Stripe decline, a 3D Secure test flow, an expired QR with retry, and HTTP 401 for an invalid token. |

Use the logos supplied by ISTAD. The assignment specifies ISTAD on the left at 10% scale and position `(-1681, 958)`. It specifies MTPC at 22% and `(1030, 958)` and CBRD at 11% and `(1673, 958)` on the right.

## NBC references

- [Bakong Open API](https://api-bakong.nbc.gov.kh/document) and [request and response examples](https://sit-api-bakong.nbc.gov.kh/document)
- [QR Payment Integration](https://bakong.nbc.gov.kh/download/KHQR/integration/QR%20Payment%20Integration.pdf)
- [KHQR SDK document](https://bakong.nbc.gov.kh/en/download/KHQR%20SDK.pdf)
