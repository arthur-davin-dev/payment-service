type Business = {
  businessId: string;
  active?: boolean;
  displayName?: string;
  legalName?: string;
  products?: Array<{
    productId: string;
    name: string;
    price: number | string;
    quantity?: number;
    available?: boolean;
  }>;
};

export async function GET() {
  const base = process.env.BUSINESS_SERVICE_URL ?? "http://localhost:8082";
  try {
    const response = await fetch(new URL("/api/catalog", base), {
      cache: "no-store",
    });
    if (!response.ok)
      return Response.json(
        {
          detail: `Business Service could not load its catalog (HTTP ${response.status})`,
        },
        { status: response.status },
      );
    const businesses = (await response.json()) as Business[];
    const products = businesses
      .filter((business) => business.active !== false)
      .flatMap((business) =>
        (business.products ?? [])
          .filter(
            (product) =>
              product.available !== false && (product.quantity ?? 1) > 0,
          )
          .map((product) => ({
            id: product.productId,
            name: product.name,
            price: product.price,
            currency: "USD",
            description: `Available from ${business.displayName ?? business.legalName ?? "our store"}.`,
            businessId: business.businessId,
          })),
      );
    return Response.json(products, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return Response.json(
      { detail: "Business Service is unavailable" },
      { status: 503 },
    );
  }
}
