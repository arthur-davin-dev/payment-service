import type { Metadata } from "next";
import { Storefront } from "@/components/store/Storefront";

export const metadata: Metadata = {
  title: "Store · Side A Records",
  description: "Browse records from the Side A Records listening room.",
};

export default function StorePage() {
  return <Storefront />;
}
