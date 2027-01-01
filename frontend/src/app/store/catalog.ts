export type StoreProduct = {
  id: string;
  title: string;
  artist: string;
  description: string;
  price: number;
  currency: string;
  image: string;
  businessId?: string;
};

const productImages: Record<string, string> = {
  "2d434bfd-9e1d-4403-a29d-8b278e8539cf": "/products/product-00.webp",
  "4e053fa7-8449-4831-b9bf-8e37bc6a1672": "/products/product-01.webp",
  "34cb578f-6b77-4ab3-afd6-8d053c024239": "/products/product-02.webp",
  "8526289f-1c08-439f-9a37-f881de9bbe54": "/products/product-03.webp",
  "3d0c72ab-717e-4e00-b33f-02a09e81c26f": "/products/product-04.webp",
  "fc52a74d-40e6-4661-9b18-545b65d02b24": "/products/product-05.webp",
  "d3f2f94d-cfaa-4ce4-8c8c-6aee29f51211": "/products/product-06.webp",
  "d3f2f94d-cfaa-4ce4-8c8c-6aee29f51212": "/products/product-07.webp",
  "d3f2f94d-cfaa-4ce4-8c8c-6aee29f51213": "/products/product-08.webp",
};

export function normalizeProduct(
  value: unknown,
  index: number,
): StoreProduct | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const id = row.productId ?? row.id ?? row.uuid;
  const title = row.name ?? row.productName ?? row.title;
  const rawPrice = row.price ?? row.unitPrice;
  const price =
    rawPrice && typeof rawPrice === "object"
      ? (rawPrice as { amount?: unknown }).amount
      : rawPrice;
  if (
    typeof id !== "string" ||
    typeof title !== "string" ||
    !Number.isFinite(Number(price))
  )
    return null;
  const business = row.businessId ?? row.businessUuid;
  return {
    id,
    title,
    artist: String(row.artist ?? row.brand ?? "Kitchen Cafe & Resto"),
    description: String(
      row.description ?? "Details from the Business Service catalog.",
    ),
    price: Number(price),
    currency: String(row.currency ?? "USD").toUpperCase(),
    image:
      productImages[id] ??
      `/products/product-${String(index % 9).padStart(2, "0")}.webp`,
    ...(typeof business === "string" ? { businessId: business } : {}),
  };
}

export function formatPrice(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
    }).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(2)}`;
  }
}
