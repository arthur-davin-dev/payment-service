import { configureStore } from "@reduxjs/toolkit";
import { createApiActionSanitizer } from "@reduxjs/toolkit/query";
import { paymentApi } from "./paymentApi";

const labelEndpoint = createApiActionSanitizer(paymentApi);

// Mask only the DevTools copy. Stripe.js still needs the original session data.
function redact<T>(value: T): T {
  return JSON.parse(
    JSON.stringify(value, (key, item) => {
      if (key === "client_secret" || key === "checkout_url")
        return "[redacted]";
      if (typeof item === "string" && item.startsWith("data:image/"))
        return "[QR image]";
      return item;
    }),
  );
}

export function makeStore() {
  return configureStore({
    reducer: { [paymentApi.reducerPath]: paymentApi.reducer },
    middleware: (getDefaultMiddleware) =>
      getDefaultMiddleware().concat(paymentApi.middleware),
    devTools: process.env.NODE_ENV === "development" && {
      name: "Payment checkout",
      actionSanitizer: (action) => redact(labelEndpoint(action)),
      stateSanitizer: redact,
    },
  });
}
