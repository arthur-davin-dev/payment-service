"use client";

import { useState, type FormEvent } from "react";
import {
  EmbeddedCheckout,
  EmbeddedCheckoutProvider,
} from "@stripe/react-stripe-js";
import {
  CheckoutElementsProvider,
  CheckoutFormProvider,
  CheckoutForm,
  PaymentElement,
  useCheckoutElements,
  useCheckoutForm,
} from "@stripe/react-stripe-js/checkout";
import {
  loadStripe,
  type Appearance,
  type StripeCheckoutFormConfirmEvent,
} from "@stripe/stripe-js";
import { ArrowUpRight, LockKeyhole } from "lucide-react";
import { money, type Checkout } from "./payment";

const appearance: Appearance = {
  theme: "stripe",
  variables: {
    colorPrimary: "#d94016",
    colorText: "#191915",
    colorDanger: "#bd321c",
    fontFamily: "Arial, sans-serif",
    borderRadius: "9px",
    spacingUnit: "4px",
  },
  rules: {
    ".Input": { borderColor: "#d4d3ce", boxShadow: "none", padding: "12px" },
    ".Label": { fontSize: "14px", fontWeight: "500", marginBottom: "7px" },
  },
};

type SubmitProps = { onSubmitted: () => void };

function ElementsForm({
  amount,
  onSubmitted,
}: SubmitProps & { amount: string }) {
  const state = useCheckoutElements();
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (state.type !== "success" || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await state.checkout.confirm({
        email,
        redirect: "if_required",
      });
      if (result.type === "error") setError(result.error.message);
      else onSubmitted();
    } catch {
      setError(
        "Could not confirm the payment. Check your payment status before retrying.",
      );
    } finally {
      setBusy(false);
    }
  }
  if (state.type === "error") return <p role="alert">{state.error.message}</p>;
  return (
    <form onSubmit={submit}>
      <label className="contact">
        Email address
        <input
          type="email"
          autoComplete="email"
          required
          placeholder="you@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </label>
      <PaymentElement options={{ layout: "tabs" }} />
      {error && <p role="alert">{error}</p>}
      <button className="primary" disabled={state.type !== "success" || busy}>
        <LockKeyhole size={17} />
        {busy ? "Processing…" : "Pay " + money(amount)}
      </button>
    </form>
  );
}

function StripeForm({ onSubmitted }: SubmitProps) {
  const state = useCheckoutForm();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function confirm(formConfirmEvent: StripeCheckoutFormConfirmEvent) {
    if (state.type !== "success" || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await state.checkout.confirm({
        formConfirmEvent,
        redirect: "if_required",
      });
      if (result.type === "error") setError(result.error.message);
      else onSubmitted();
    } catch {
      setError("Could not confirm payment. Please check your payment status.");
    } finally {
      setBusy(false);
    }
  }
  if (state.type === "error") return <p role="alert">{state.error.message}</p>;
  return (
    <>
      <CheckoutForm onConfirm={confirm} />
      {error && <p role="alert">{error}</p>}
    </>
  );
}

function InPageCheckout({
  payment,
  onSubmitted,
}: SubmitProps & { payment: Checkout }) {
  const [stripe] = useState(() => loadStripe(payment.publishable_key!));
  const clientSecret = payment.client_secret!;
  if (payment.ui_mode === "embedded_page") {
    return (
      <EmbeddedCheckoutProvider stripe={stripe} options={{ clientSecret }}>
        <EmbeddedCheckout />
      </EmbeddedCheckoutProvider>
    );
  }
  if (payment.ui_mode === "form") {
    return (
      <CheckoutFormProvider
        stripe={stripe}
        options={{
          clientSecret,
          appearance: { variables: appearance.variables },
        }}
      >
        <StripeForm onSubmitted={onSubmitted} />
      </CheckoutFormProvider>
    );
  }
  return (
    <CheckoutElementsProvider
      stripe={stripe}
      options={{ clientSecret, elementsOptions: { appearance } }}
    >
      <ElementsForm amount={payment.amount} onSubmitted={onSubmitted} />
    </CheckoutElementsProvider>
  );
}

export function StripeCheckout({
  payment,
  onSubmitted,
}: SubmitProps & { payment: Checkout }) {
  if (payment.checkout_url)
    return (
      <a className="primary" href={payment.checkout_url}>
        Continue to Stripe <ArrowUpRight size={19} />
      </a>
    );
  if (!payment.client_secret || !payment.publishable_key)
    return <p role="alert">Stripe checkout is unavailable.</p>;
  return <InPageCheckout payment={payment} onSubmitted={onSubmitted} />;
}
