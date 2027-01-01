import type { Metadata } from "next";
import { Storefront } from "@/components/store/Storefront";

export const metadata: Metadata = {
  title: "Store · Kitchen Cafe & Resto",
  description: "Browse the Kitchen Cafe & Resto storefront.",
};

export default function StorePage() {
  return <Storefront />;
}
