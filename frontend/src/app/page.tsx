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
  Truck,
} from "lucide-react";
import StoreProvider from "./StoreProvider";
import { StripeCheckout } from "./stripe-checkout";
import {
  useCheckBakongQuery,
  useCreatePaymentMutation,
  useGetPaymentQuery,
  useGetPaymentQrQuery,
} from "@/store/paymentApi";
import {
  items,
  modes,
  money,
  shipping,
  subtotal,
  total,
  type Checkout,
  type Method,
  type Mode,
} from "./payment";

function Summary() {
  return (
    <aside className="ticket">
      <div className="spread">
        <h2>Order summary</h2>
        <span className="count">{items.length} items</span>
      </div>
      <div className="albums">
        {items.map((item) => (
          <div className="album" key={item.title}>
            <div className={"sleeve " + item.cover} aria-hidden="true">
              <i />
              <b>{item.title}</b>
            </div>
            <div>
              <h3>{item.title}</h3>
              <p>{item.artist}</p>
              <small>12″ Vinyl · Qty 1</small>
            </div>
            <strong>{money(item.price)}</strong>
          </div>
        ))}
      </div>
      <div className="fees">
        <div className="spread">
          <span>Subtotal</span>
          <span>{money(subtotal)}</span>
        </div>
        <div className="spread">
          <span>
            <Truck size={16} /> Standard shipping
          </span>
          <span>{money(shipping)}</span>
        </div>
      </div>
      <div className="tear" />
      <div className="spread total">
        <span>Total due</span>
        <strong>
          <small>USD</small> {money(total)}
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
  const { data: payment, isError } = useGetPaymentQuery(id, {
    pollingInterval: ({ data }) =>
      cancelled || (data && data.status !== "PENDING") ? 0 : 3000,
  });
  const paid = payment?.status === "PAID";
  const retry = payment && !paid && (cancelled || payment.status !== "PENDING");
  return (
    <section className="result" aria-live="polite">
      {paid ? <Check size={40} /> : <Clock3 size={38} />}
      <h2>
        {paid
          ? "Payment received"
          : retry
            ? cancelled
              ? "Checkout cancelled"
              : "Payment " + payment.status.toLowerCase()
            : "Confirming payment"}
      </h2>
      {payment && (
        <p>
          {payment.order_id} · {payment.currency} {payment.amount}
        </p>
      )}
      {isError ? (
        <p role="alert">
          Unable to refresh your payment.{!cancelled && " Retrying…"}
        </p>
      ) : !paid && !retry ? (
        <p>
          Waiting for confirmation from the payment service. Please don’t pay
          again.
        </p>
      ) : null}
      {(paid || retry) && (
        <Link className="primary" href="/">
          {paid ? "New demo order" : "Try again"}
        </Link>
      )}
    </section>
  );
}

function Bakong({
  payment,
  onRenew,
}: {
  payment: Checkout;
  onRenew: () => void;
}) {
  const router = useRouter();
  const { id, expires_at } = payment;
  const [remaining, setRemaining] = useState<number>();
  const [readyToCheck, setReadyToCheck] = useState(false);
  const { data: qr, isError: imageError } = useGetPaymentQrQuery(id);
  const { data: verification, isError } = useCheckBakongQuery(id, {
    skip: !readyToCheck,
    pollingInterval:
      remaining === 0
        ? 0
        : ({ data }) => (data && data.status !== "PENDING" ? 0 : 31000),
  });

  useEffect(() => {
    const expiry = Date.parse(expires_at!);
    const countdown = setInterval(
      () => setRemaining(Math.max(0, Math.ceil((expiry - Date.now()) / 1000))),
      500,
    );
    const firstCheck = setTimeout(() => {
      if (Date.now() < expiry) setReadyToCheck(true);
    }, 10000);
    return () => {
      clearInterval(countdown);
      clearTimeout(firstCheck);
    };
  }, [expires_at]);

  useEffect(() => {
    if (verification?.status === "PAID") router.replace("/?payment_id=" + id);
  }, [verification?.status, id, router]);

  const failed = verification?.status === "FAILED";
  if (remaining === 0 || verification?.status === "EXPIRED" || failed)
    return (
      <div className="qr">
        <h3>{failed ? "Payment failed" : "QR code expired"}</h3>
        <p>Check your bank history before trying again.</p>
        <button className="primary" onClick={onRenew}>
          <RefreshCw size={17} />
          Generate new QR
        </button>
      </div>
    );
  return (
    <div className="qr">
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
      {isError && (
        <p role="alert">
          Bank confirmation unavailable. If debited, do not pay again.
        </p>
      )}
    </div>
  );
}

function PaymentPanel({
  method,
  mode,
  order,
  renew,
}: {
  method: Method;
  mode: Mode;
  order: string;
  renew: () => void;
}) {
  const router = useRouter();
  const [createPayment, { data: payment, error }] = useCreatePaymentMutation();

  useEffect(() => {
    // Cancel the first mount in React Strict Mode before it creates a session.
    const timer = setTimeout(() => {
      createPayment({
        order_id: order,
        amount: total.toFixed(2),
        currency: "USD",
        method,
        ui_mode: mode,
      });
    }, 0);
    return () => clearTimeout(timer);
  }, [createPayment, order, method, mode]);

  if (error) {
    const body = "data" in error ? error.data : null;
    const message =
      body &&
      typeof body === "object" &&
      "detail" in body &&
      typeof body.detail === "string"
        ? body.detail
        : "Payment service unavailable. Please try again.";
    return (
      <>
        <p role="alert">{message}</p>
        <button className="primary" onClick={renew}>
          Try again
        </button>
      </>
    );
  }
  if (!payment)
    return (
      <p className="loading" role="status">
        Preparing secure checkout…
      </p>
    );
  const submitted = () => router.replace("/?payment_id=" + payment.id);
  if (method === "BAKONG") return <Bakong payment={payment} onRenew={renew} />;
  return <StripeCheckout payment={payment} onSubmitted={submitted} />;
}

function CheckoutRoute() {
  const params = useSearchParams();
  const id = Number(params.get("payment_id"));
  if (Number.isSafeInteger(id) && id > 0) {
    return (
      <Result key={id} id={id} cancelled={params.get("cancelled") === "1"} />
    );
  }
  return <CheckoutPage />;
}

function CheckoutPage() {
  const [method, setMethod] = useState<Method>("STRIPE");
  const [mode, setMode] = useState<Mode>("elements");
  const [attempt, setAttempt] = useState(0);
  const [order, setOrder] = useState("");
  useEffect(() => {
    const timer = setTimeout(
      () => setOrder("SA-" + crypto.randomUUID().slice(0, 8).toUpperCase()),
      0,
    );
    return () => clearTimeout(timer);
  }, []);
  return (
    <main>
      <div className="heading spread">
        <h1>Checkout</h1>
        <label className="mode">
          Stripe mode
          <span>
            <select
              value={mode}
              onChange={(e) => {
                setMode(e.target.value as Mode);
                setMethod("STRIPE");
              }}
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
      </div>
      <div className="columns">
        <Summary />
        <section className="payment">
          <h2>Payment method</h2>
          <div className="methods">
            <button
              aria-pressed={method === "STRIPE"}
              onClick={() => setMethod("STRIPE")}
            >
              <CreditCard size={21} />
              Stripe
            </button>
            <button
              aria-pressed={method === "BAKONG"}
              onClick={() => setMethod("BAKONG")}
            >
              <QrCode size={21} />
              Bakong KHQR
            </button>
          </div>
          {order && (
            <PaymentPanel
              key={method + mode + attempt}
              method={method}
              mode={mode}
              order={order}
              renew={() => setAttempt((n) => n + 1)}
            />
          )}
          <div className="secure">
            <ShieldCheck size={16} />
            {method === "STRIPE"
              ? "Test payment secured by Stripe"
              : "Bank transfer via Bakong"}
          </div>
        </section>
      </div>
    </main>
  );
}

export default function Home() {
  return (
    <>
      <header>
        <div className="spread">
          <div className="brand">
            Side A <span>Records</span>
          </div>
          <div className="lock">
            <LockKeyhole size={16} />
            Secure checkout
          </div>
        </div>
      </header>
      <Suspense fallback={<main>Loading checkout…</main>}>
        <StoreProvider>
          <CheckoutRoute />
        </StoreProvider>
      </Suspense>
    </>
  );
}
