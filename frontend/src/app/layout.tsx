import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Checkout · Side A Records",
  description: "Pay for your vinyl order with Stripe or Bakong KHQR.",
  icons: { icon: "/record.svg" },
  referrer: "no-referrer",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
