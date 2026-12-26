# Payment Service | Bakong KHQR and Stripe Checkout

This project uses one FastAPI backend, PostgreSQL, separate Bakong and Stripe clients, and a Next.js checkout. The demo store uses a sample vinyl order totaling USD 46.00. The page starts in Elements mode. The **Stripe mode** menu lets you switch between the four implementations.

**Stripe is test-only. Bakong uses the configured receiving account and can transfer real money.** You can demonstrate the QR and countdown without authorizing a transfer. This project still accepts the amount from the caller for the Part 2 demonstration. Customer authentication, fetching trusted totals from Order Service and updating the order are Part 3 work. Run this demo on a trusted machine.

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

Open [Checkout](http://localhost:3000) and [FastAPI docs](http://localhost:8000/docs). The frontend proxies `/api/payments` to FastAPI. Set `PAYMENT_API_URL` before building Next.js if FastAPI runs elsewhere. After changing the backend environment, run `docker compose up -d --force-recreate payment-service`.

## Compare the four Stripe UI modes

All modes use [Stripe Checkout Sessions](https://docs.stripe.com/api/checkout/sessions/create) with API version `2026-03-25.dahlia`. The mode selector creates a fresh session when you switch modes.

| Mode | Who hosts the page | Customization | When to use it |
|---|---|---|---|
| `hosted_page` | Stripe hosts the entire checkout on its domain | Stripe branding and Checkout settings | Fastest integration when a redirect is acceptable |
| `embedded_page` | Our page embeds Stripe’s complete checkout using `EmbeddedCheckout` | Custom surrounding page with Stripe controlling its internal layout | Keep customers on the site with a complete prebuilt flow |
| `form` | Our page hosts the summary and Stripe renders `CheckoutForm` | Style the form and arrange the content around it | Pair a store-specific layout with Stripe-managed form fields |
| `elements` | Our page owns the layout and mounts Stripe’s `PaymentElement` | Custom email input, order summary, payment selector, styling, submit button and errors | Final checkout combining eligible Stripe methods and Bakong KHQR |

### Payment confirmation

`POST /api/payments` creates a PostgreSQL payment and a Stripe session for the selected mode. Use the following body in Swagger to try it.

```json
{"order_id":"ORDER-2001","method":"STRIPE","amount":"46.00","currency":"USD","ui_mode":"elements"}
```

The hosted response includes a Checkout URL. The other three modes return a session client secret and the public key to initialize Stripe.js. The API secret and webhook secret stay on the server. Treat each session client secret as private to its checkout.

Stripe CLI forwards signed events to `POST /api/payments/webhooks/stripe`. FastAPI [verifies the raw body and signature](https://docs.stripe.com/webhooks/signature), matches the Checkout Session ID, payment and order metadata, amount and currency, and locks the payment row before updating it. A paid completion or asynchronous success marks it paid. Unpaid completions wait for settlement. Asynchronous failures and expiry update the status. Repeated notifications cannot downgrade a paid payment. The return page only reads `GET /api/payments/{id}`. Without a running webhook listener the page can stay pending even after a successful test charge.

### Test cards

Use [Stripe sandbox cards](https://docs.stripe.com/testing) only. Enter a test email, a future expiry such as `12/35` and CVC `123`. If prompted, use valid test billing details.

| Scenario | Test number | Expected behavior |
|---|---|---|
| Success | `4242 4242 4242 4242` | A signed completion marks the payment `PAID`. |
| Decline | `4000 0000 0000 0002` | Stripe shows the decline. The open session remains `PENDING` so the customer can retry. |
| Authentication | `4000 0025 0000 3155` | Complete the simulated 3D Secure challenge. Wait for the webhook to confirm `PAID`. |

For Bakong, choose **Bakong KHQR** to see the amount, QR and countdown. While the page is open, the first check runs after ten seconds and subsequent checks run about every 31 seconds. A successful check opens the payment result. Expiry offers a fresh QR. Each eligible check uses Bakong quota. If your account was debited, reconcile the transaction before retrying.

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

Use [test_main.http](test_main.http) in PyCharm or the commands below. Choose an amount supported by your bank and a currency matching your account. Creating a QR does not move money.

```sh
base=http://localhost:8000/api/payments
curl -sS -X POST "$base" -H 'Content-Type: application/json' \
  -d '{"order_id":"DEMO-1001","amount":"0.01","currency":"USD","method":"BAKONG"}'
```

Set `id` to the returned payment ID. The data endpoint includes `qr_payload`, `qr_md5` and `expires_at`.

```sh
id=1
curl -fsS "$base/$id/qr" -o payment.png
curl -fsS "$base/$id/qr/data"
```

For the live assignment demo, scan the PNG with a supported banking app. Verify the receiver, amount and currency before approving the small transfer. While the QR is still active, run the check. The GET request reads the stored status without contacting Bakong.

```sh
curl -sS -X POST "$base/$id/check"
curl -sS "$base/$id"
```

A successful check compares the receiver account, currency and exact decimal amount before changing `PENDING` to `PAID`. The returned transaction hash replaces the temporary bill reference. A duplicate hash gives HTTP 409. A failed transaction or mismatch becomes `FAILED`. A missing transaction stays pending. Checks must respect `BAKONG_POLL_INTERVAL_SECONDS` (default 30). Checks are caller-initiated. An unchecked payment expires when accessed after its deadline, so verify before expiry. If a bank reports a debit while the service shows expired or pending, reconcile using the Section A MD5 lookup before attempting another payment. Inactive QR endpoints return HTTP 410.

For up to 50 distinct IDs, the batch endpoint submits all due MD5s together, matches each result by MD5 and returns payments in input order. A single due payment uses the individual API.

```sh
curl -sS -X POST "$base/check-batch" -H 'Content-Type: application/json' \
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

## NBC references

- [Bakong Open API](https://api-bakong.nbc.gov.kh/document) and [request and response examples](https://sit-api-bakong.nbc.gov.kh/document)
- [QR Payment Integration](https://bakong.nbc.gov.kh/download/KHQR/integration/QR%20Payment%20Integration.pdf)
- [KHQR SDK document](https://bakong.nbc.gov.kh/en/download/KHQR%20SDK.pdf)
