import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Kitchen Cafe & Resto",
  description: "Shop Kitchen Cafe & Resto and pay with Stripe or Bakong KHQR.",
  icons: { icon: { url: "/logo.png", type: "image/png" } },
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
