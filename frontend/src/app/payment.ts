export const modes = {
  elements: "Elements",
  form: "Form",
  embedded_page: "Embedded page",
  hosted_page: "Hosted page",
} as const;

export type Mode = keyof typeof modes;
export type Method = "STRIPE" | "BAKONG";
export type Payment = {
  id: number;
  order_id: string;
  method: Method;
  amount: string;
  currency: string;
  transaction_reference: string | null;
  status: "PENDING" | "PAID" | "FAILED" | "EXPIRED";
  expires_at: string | null;
  order_synced_at: string | null;
};

export type Checkout = Payment & {
  merchant_name?: string;
  ui_mode?: Mode;
  client_secret?: string | null;
  publishable_key?: string | null;
  checkout_url?: string | null;
};

export const money = (amount: number | string, currency = "USD") =>
  new Intl.NumberFormat("en-US", { style: "currency", currency }).format(
    Number(amount),
  );
