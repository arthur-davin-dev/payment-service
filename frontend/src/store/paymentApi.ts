import { createApi, fetchBaseQuery } from "@reduxjs/toolkit/query/react";
import type { Checkout, Method, Mode, Payment } from "@/app/payment";

type CreatePaymentRequest = {
  order_id: string;
  method: Method;
  ui_mode: Mode;
};

// A data URL keeps the QR serializable in Redux without storing a Blob.
async function readQr(response: Response): Promise<string> {
  if (!response.ok) return response.json();
  const png = await response.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(png);
  });
}

export const paymentApi = createApi({
  reducerPath: "paymentApi",
  baseQuery: fetchBaseQuery({ baseUrl: "/api/payments", cache: "no-store" }),
  keepUnusedDataFor: 0,
  endpoints: (build) => ({
    createPayment: build.mutation<Checkout, CreatePaymentRequest>({
      query: (body) => ({ url: "", method: "POST", body }),
    }),

    getActiveCheckout: build.query<Checkout | null, string>({
      query: (order) => `/orders/${encodeURIComponent(order)}/active`,
    }),

    cancelPayment: build.mutation<Payment, number>({
      query: (id) => ({ url: `/${id}/cancel`, method: "POST" }),
    }),

    getPayment: build.query<Payment, { id: number; verify: boolean }>({
      query: ({ id, verify }) =>
        verify ? { url: `/${id}/check`, method: "POST" } : `/${id}`,
    }),

    getPaymentQr: build.query<string, number>({
      query: (id) => ({ url: `/${id}/qr`, responseHandler: readQr }),
    }),

    // The service uses POST for verification. A query lets RTK poll by payment ID.
    checkBakong: build.query<Payment, number>({
      query: (id) => ({ url: `/${id}/check`, method: "POST" }),
    }),
  }),
});

export const {
  useCancelPaymentMutation,
  useCreatePaymentMutation,
  useGetActiveCheckoutQuery,
  useGetPaymentQuery,
  useGetPaymentQrQuery,
  useCheckBakongQuery,
} = paymentApi;
