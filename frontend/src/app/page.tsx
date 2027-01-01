"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { KhqrCard } from "./khqr-card";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Check,
  ChevronDown,
  Clock3,
  CreditCard,
  LockKeyhole,
  QrCode,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import StoreProvider from "./StoreProvider";
import { StoreLogo } from "@/components/StoreLogo";
import { Storefront } from "@/components/store/Storefront";
import { StripeCheckout } from "./stripe-checkout";
import {
  useCancelPaymentMutation,
  useCheckBakongQuery,
  useCreatePaymentMutation,
  useGetActiveCheckoutQuery,
  useGetPaymentQuery,
  useGetPaymentQrQuery,
} from "@/store/paymentApi";
import { modes, money, type Checkout, type Method, type Mode } from "./payment";

type OrderView = {
  orderId?: string;
  id?: { value?: string } | string;
  price?: { amount?: number | string } | number | string;
  orderStatus?: string;
  currency?: string;
  items?: Array<{
    product?: { name?: string; id?: { value?: string } };
    quantity?: number;
    subTotal?: { amount?: number | string } | number | string;
  }>;
};

function amountOf(value: OrderView["price"]): number {
  if (value && typeof value === "object") return Number(value.amount ?? 0);
  return Number(value ?? 0);
}

function Summary({
  order,
  productNames,
}: {
  order?: OrderView;
  productNames: Record<string, string>;
}) {
  const totalDue = amountOf(order?.price);
  const currency = order?.currency ?? "USD";
  return (
    <aside className="ticket">
      <div className="spread">
        <h2>Order summary</h2>
        <span className="count">{order?.items?.length ?? 0} items</span>
      </div>
      {order?.items?.map((item, index) => {
        const productId = item.product?.id?.value ?? "";
        const name =
          item.product?.name || productNames[productId] || `Item ${index + 1}`;
        return (
          <div className="album" key={productId || index}>
            <div
              className={`sleeve ${["sun", "wave", "violet", "green"][index % 4]}`}
              aria-hidden="true"
            >
              <i />
              <b>{name}</b>
            </div>
            <div>
              <h3>{name}</h3>
              <small>Quantity {item.quantity ?? 1}</small>
            </div>
            <strong>{money(amountOf(item.subTotal), currency)}</strong>
          </div>
        );
      })}
      <div className="tear" />
      <div className="spread total">
        <span>Total due</span>
        <strong>
          <small>{currency}</small> {money(totalDue, currency)}
        </strong>
      </div>
    </aside>
  );
}

function Result({
  id,
  cancelled = false,
}: {
  id: number;
  cancelled?: boolean;
}) {
  const {
    data: payment,
    isError,
    error,
  } = useGetPaymentQuery(
    { id, verify: !cancelled },
    {
      pollingInterval: ({ data, error }) =>
        cancelled ||
        (error && "status" in error && error.status === 401) ||
        (data &&
          (data.status === "PAID"
            ? data.order_synced_at
            : data.status !== "PENDING"))
          ? 0
          : 3000,
    },
  );
  const paid = payment?.status === "PAID";
  const completed = paid && Boolean(payment.order_synced_at);
  const retry = payment && !paid && (cancelled || payment.status !== "PENDING");
  return (
    <section className="result" aria-live="polite">
      {paid ? <Check size={40} /> : <Clock3 size={38} />}
      <h2>
        {completed
          ? "Order paid"
          : paid
            ? "Payment received"
            : retry
              ? cancelled
                ? "Checkout cancelled"
                : "Payment " + payment.status.toLowerCase()
              : "Confirming payment"}
      </h2>
      {payment && (
        <p>Payment total · {money(payment.amount, payment.currency)}</p>
      )}
      {isError ? (
        <p role="alert">
          {errorMessage(error, "Unable to refresh your payment.")}
        </p>
      ) : paid && !completed ? (
        <p>Updating your order status…</p>
      ) : !paid && !retry ? (
        <p>Waiting for payment confirmation. Please don’t pay again.</p>
      ) : null}
      {error && "status" in error && error.status === 401 && (
        <a
          className="primary"
          href={`/api/auth/login?return_to=${encodeURIComponent(`/?payment_id=${id}`)}`}
        >
          Sign in
        </a>
      )}
      {completed && (
        <Link className="primary" href="/">
          Back to store
        </Link>
      )}
      {retry && (
        <Link
          className="primary"
          href={`/?order_id=${encodeURIComponent(payment.order_id)}`}
        >
          {cancelled ? "Return to checkout" : "Try again"}
        </Link>
      )}
    </section>
  );
}

function errorMessage(error: unknown, fallback: string) {
  if (error && typeof error === "object" && "data" in error) {
    const body = error.data;
    if (
      body &&
      typeof body === "object" &&
      "detail" in body &&
      typeof body.detail === "string"
    ) {
      return body.detail;
    }
  }
  return fallback;
}

function Bakong({
  payment,
  onRenew,
  onChangeMethod,
}: {
  payment: Checkout;
  onRenew: () => void;
  onChangeMethod: () => void;
}) {
  const router = useRouter();
  const { id, expires_at } = payment;
  const [remaining, setRemaining] = useState<number>();
  const [readyToCheck, setReadyToCheck] = useState(false);
  const { data: qr, isError: imageError } = useGetPaymentQrQuery(id, {
    skip: remaining === 0,
  });
  const {
    data: verification,
    isError,
    error,
  } = useCheckBakongQuery(id, {
    skip: !readyToCheck,
    pollingInterval: ({ data }) =>
      data && data.status !== "PENDING" ? 0 : 31000,
  });

  useEffect(() => {
    const expiry = Date.parse(expires_at!);
    const countdown = setInterval(
      () => setRemaining(Math.max(0, Math.ceil((expiry - Date.now()) / 1000))),
      500,
    );
    const firstCheck = setTimeout(
      () => setReadyToCheck(true),
      remainingDelay(expiry),
    );
    return () => {
      clearInterval(countdown);
      clearTimeout(firstCheck);
    };
  }, [expires_at]);

  useEffect(() => {
    if (verification?.status === "PAID") router.replace("/?payment_id=" + id);
  }, [verification?.status, id, router]);

  const failed = verification?.status === "FAILED";
  if (verification?.status === "EXPIRED" || failed)
    return (
      <div className="qr">
        <h3>{failed ? "Payment failed" : "QR code expired"}</h3>
        <p>Check your bank history before trying again.</p>
        <button className="primary" onClick={onRenew}>
          <RefreshCw size={17} />
          Generate new QR
        </button>
        <button className="save-qr" onClick={onChangeMethod}>
          Change payment method
        </button>
      </div>
    );
  return (
    <div className="qr">
      {remaining === 0 ? (
        <>
          <h3>QR code expired</h3>
          <p>
            Checking Bakong for a final payment result before you can generate a
            new QR.
          </p>
        </>
      ) : (
        <>
          <p>Scan with Bakong or a KHQR banking app</p>
          {imageError ? (
            <p role="alert">Unable to load the QR code. Please refresh.</p>
          ) : !qr ? (
            <p role="status">Loading QR code…</p>
          ) : (
            <KhqrCard qr={qr} payment={payment} />
          )}
          <p>
            <Clock3 size={16} /> Expires in{" "}
            {remaining == null
              ? "…"
              : String(Math.floor(remaining / 60)).padStart(2, "0") +
                ":" +
                String(remaining % 60).padStart(2, "0")}
          </p>
          <small>Real transfer · Confirm the recipient before paying.</small>
        </>
      )}
      {isError && (
        <p role="alert">
          {errorMessage(error, "Bank confirmation unavailable.")} If debited, do
          not pay again.
        </p>
      )}
    </div>
  );
}

function remainingDelay(expiry: number) {
  return Math.max(0, Math.min(10000, expiry - Date.now()));
}

const loginMessages: Record<string, string> = {
  expired: "This sign-in attempt expired or belongs to another browser.",
  cancelled: "Sign-in was cancelled.",
  client: "IAM could not authenticate the storefront.",
  grant: "IAM rejected the authorization code. Start a fresh sign-in.",
  authorization: "IAM did not complete authorization.",
  exchange: "IAM could not issue a storefront session.",
  connection: "The storefront could not reach IAM to finish signing in.",
};

function CheckoutRoute() {
  const params = useSearchParams();
  const authError = params.get("auth_error");
  const authStatus = params.get("auth_status");
  const iamError = params.get("iam_error");
  if (authError) {
    return (
      <section className="result" role="alert">
        <h2>Sign-in did not finish</h2>
        <p>
          {Object.hasOwn(loginMessages, authError)
            ? loginMessages[authError]
            : "Start a fresh sign-in to continue to the store."}
        </p>
        {authError === "exchange" && (
          <p>
            IAM token endpoint returned HTTP {authStatus ?? "unknown"}
            {iamError ? ` (${iamError})` : ""}.
          </p>
        )}
        <a className="primary" href="/api/auth/login">
          Sign in again
        </a>
      </section>
    );
  }
  const id = Number(params.get("payment_id"));
  const orderId = params.get("order_id");
  if (Number.isSafeInteger(id) && id > 0) {
    return (
      <Result key={id} id={id} cancelled={params.get("cancelled") === "1"} />
    );
  }
  if (!orderId)
    return (
      <section className="result">
        <h2>Start with the store</h2>
        <p>
          Sign in, add products to your cart, and place an order before
          checkout.
        </p>
        <Link className="primary" href="/">
          Browse products
        </Link>
      </section>
    );
  return <CheckoutPage key={orderId} orderId={orderId} />;
}

function CheckoutPage({ orderId }: { orderId: string }) {
  const router = useRouter();
  const [method, setMethod] = useState<Method | null>("BAKONG");
  const [mode, setMode] = useState<Mode>("elements");
  const [order, setOrder] = useState<OrderView>();
  const [orderError, setOrderError] = useState("");
  const [productNames, setProductNames] = useState<Record<string, string>>({});
  const [needsLogin, setNeedsLogin] = useState(false);
  const [actionError, setActionError] = useState("");
  const [current, setCurrent] = useState<Checkout | null>();
  const active = useGetActiveCheckoutQuery(orderId, { skip: !order });
  const [start, starting] = useCreatePaymentMutation();
  const [cancel, cancelling] = useCancelPaymentMutation();
  const busy = starting.isLoading || cancelling.isLoading;
  const payment = current === undefined ? active.data : current;

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/orders/${encodeURIComponent(orderId)}`, {
      signal: controller.signal,
    })
      .then(async (response) => {
        const payload = await response.json();
        if (!response.ok) {
          setNeedsLogin(response.status === 401);
          throw new Error(payload.detail ?? "Could not load this order.");
        }
        setOrder(payload as OrderView);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setOrderError(
            error instanceof Error
              ? error.message
              : "Could not load this order.",
          );
        }
      });
    fetch("/api/store/products", { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) return;
        const products: Array<{ id: string; name: string }> =
          await response.json();
        if (!controller.signal.aborted) {
          setProductNames(
            Object.fromEntries(
              products.map((product) => [product.id, product.name]),
            ),
          );
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [orderId]);

  const checkoutLink = `/api/auth/login?return_to=${encodeURIComponent(`/?order_id=${orderId}`)}`;
  const showResult = (id: number) => router.replace(`/?payment_id=${id}`);
  async function create(selectedMethod: Method, selectedMode = mode) {
    setMethod(selectedMethod);
    setActionError("");
    try {
      setCurrent(
        await start({
          order_id: orderId,
          method: selectedMethod,
          ui_mode: selectedMode,
        }).unwrap(),
      );
    } catch (error) {
      setActionError(errorMessage(error, "Could not start checkout."));
      setCurrent(undefined);
      void active.refetch();
    }
  }

  async function cancelCheckout(id: number) {
    setActionError("");
    try {
      const result = await cancel(id).unwrap();
      if (result.status === "PAID") showResult(id);
      else {
        setMethod("BAKONG");
        setCurrent(null);
      }
    } catch (error) {
      setActionError(errorMessage(error, "Could not cancel checkout."));
    }
  }

  const waiting = !order || (current === undefined && active.isLoading);
  const open = payment?.status === "PENDING" || payment?.status === "PAID";
  const checkoutSignInRequired =
    active.error && "status" in active.error && active.error.status === 401;
  const canChoose =
    order?.orderStatus === "PENDING" &&
    !open &&
    (current !== undefined || (active.isSuccess && !active.isError));
  const checkoutMethod = open && payment ? payment.method : method;
  const showMethods =
    order?.orderStatus === "PENDING" &&
    (current !== undefined || !active.isError) &&
    payment?.status !== "PAID";

  return (
    <main>
      <div className="heading spread">
        <h1>Checkout</h1>
        {canChoose && method === "STRIPE" && (
          <label className="mode">
            Stripe mode
            <span>
              <select
                value={mode}
                disabled={busy}
                onChange={(event) => setMode(event.target.value as Mode)}
              >
                {Object.entries(modes).map(([value, name]) => (
                  <option key={value} value={value}>
                    {name}
                  </option>
                ))}
              </select>
              <ChevronDown size={16} />
            </span>
          </label>
        )}
      </div>
      {orderError ? (
        <>
          <p role="alert">{orderError}</p>
          {needsLogin && (
            <a className="primary" href={checkoutLink}>
              Sign in
            </a>
          )}
        </>
      ) : waiting ? (
        <p role="status">Loading order…</p>
      ) : (
        <div className="columns">
          <Summary order={order} productNames={productNames} />
          <section className="payment">
            <h2>Payment method</h2>
            {showMethods && (
              <div className="methods">
                <button
                  className="method-card"
                  type="button"
                  disabled={busy || open}
                  aria-pressed={checkoutMethod === "BAKONG"}
                  onClick={() => setMethod("BAKONG")}
                >
                  <span className="method-icon">
                    <QrCode size={21} />
                  </span>
                  <span className="method-copy">
                    <strong>Bakong KHQR</strong>
                    <small>Scan and pay with Bakong or a KHQR bank app</small>
                  </span>
                  <span className="method-radio" aria-hidden="true" />
                </button>
                <button
                  className="method-card"
                  type="button"
                  disabled={busy || open}
                  aria-pressed={checkoutMethod === "STRIPE"}
                  onClick={() => setMethod("STRIPE")}
                >
                  <span className="method-icon">
                    <CreditCard size={21} />
                  </span>
                  <span className="method-copy">
                    <strong>Credit or debit card</strong>
                    <small>Secure card payment through Stripe</small>
                  </span>
                  <span className="method-radio" aria-hidden="true" />
                </button>
              </div>
            )}
            {actionError && <p role="alert">{actionError}</p>}
            {active.isError && current === undefined ? (
              <>
                <p role="alert">
                  {checkoutSignInRequired
                    ? "Sign in again to continue with this order."
                    : errorMessage(active.error, "Could not load checkout.")}
                </p>
                {checkoutSignInRequired ? (
                  <a className="primary" href={checkoutLink}>
                    Sign in to continue
                  </a>
                ) : (
                  <button
                    className="primary"
                    onClick={() => void active.refetch()}
                  >
                    Retry loading checkout
                  </button>
                )}
              </>
            ) : payment?.status === "PAID" ? (
              <button
                className="primary"
                onClick={() => showResult(payment.id)}
              >
                View payment result
              </button>
            ) : payment?.status === "PENDING" && payment.method === "BAKONG" ? (
              <Bakong
                key={payment.id}
                payment={payment}
                onRenew={() => void create("BAKONG")}
                onChangeMethod={() => {
                  setMethod("BAKONG");
                  setCurrent(null);
                }}
              />
            ) : payment?.status === "PENDING" ? (
              <>
                {payment.client_secret || payment.checkout_url ? (
                  <StripeCheckout
                    key={payment.id}
                    payment={payment}
                    onSubmitted={() => showResult(payment.id)}
                  />
                ) : !payment.transaction_reference && payment.ui_mode ? (
                  <button
                    className="primary"
                    disabled={busy}
                    onClick={() => void create("STRIPE", payment.ui_mode)}
                  >
                    {busy ? "Loading…" : "Resume Stripe checkout"}
                  </button>
                ) : (
                  <button
                    className="primary"
                    onClick={() => showResult(payment.id)}
                  >
                    View payment status
                  </button>
                )}
                {payment.transaction_reference &&
                  (payment.client_secret || payment.checkout_url) && (
                    <button
                      className="save-qr"
                      disabled={busy}
                      onClick={() => void cancelCheckout(payment.id)}
                    >
                      {cancelling.isLoading
                        ? "Cancelling…"
                        : "Cancel Stripe checkout"}
                    </button>
                  )}
              </>
            ) : canChoose ? (
              <>
                <button
                  className="primary"
                  disabled={busy || !method}
                  onClick={() => method && void create(method)}
                >
                  {busy
                    ? "Preparing checkout…"
                    : method === "STRIPE"
                      ? "Continue to card payment"
                      : "Generate Bakong QR"}
                </button>
                <p className="method-note">
                  {method === "STRIPE"
                    ? "Your card details are handled securely by Stripe."
                    : "A payment QR will be generated for this order."}
                </p>
              </>
            ) : (
              <p>Order status · {order?.orderStatus}</p>
            )}
            {checkoutMethod && order?.orderStatus === "PENDING" && (
              <div className="secure">
                <ShieldCheck size={16} />
                {checkoutMethod === "STRIPE"
                  ? "Test payment secured by Stripe"
                  : "Bank transfer via Bakong"}
              </div>
            )}
          </section>
        </div>
      )}
    </main>
  );
}

function RootRoute() {
  const params = useSearchParams();
  const isCheckout =
    params.has("order_id") ||
    params.has("payment_id") ||
    params.has("auth_error");
  if (!isCheckout) return <Storefront />;
  return (
    <>
      <header>
        <div className="spread">
          <StoreLogo />
          <div className="lock">
            <LockKeyhole size={16} />
            Secure checkout
          </div>
        </div>
      </header>
      <StoreProvider>
        <CheckoutRoute />
      </StoreProvider>
    </>
  );
}

export default function Home() {
  return (
    <Suspense fallback={<main>Loading storefront…</main>}>
      <RootRoute />
    </Suspense>
  );
}
