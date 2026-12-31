"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Image from "next/image";
import {
  ArrowRight,
  Minus,
  Plus,
  ShoppingBag,
  UserRound,
  X,
} from "lucide-react";
import {
  formatPrice,
  normalizeProduct,
  type StoreProduct,
} from "@/app/store/catalog";
import { ProductCard } from "./ProductCard";

type CartLine = { product: StoreProduct; quantity: number };
type Contact = { givenName: string; familyName: string; phoneNumber: string };
type AccountProfile = Partial<Contact> & {
  name?: string;
  username?: string;
  email?: string;
  pictureUrl?: string;
};

function responseMessage(body: unknown, fallback: string): string {
  if (!body || typeof body !== "object") return fallback;
  for (const key of ["detail", "message", "title"] as const) {
    const value = (body as Record<string, unknown>)[key];
    if (typeof value === "string" && value) return value;
  }
  return fallback;
}
type Customer = {
  customerId?: string;
  uuid?: string;
  id?: string;
  givenName?: string;
  familyName?: string;
  email?: string;
};

export function Storefront() {
  const router = useRouter();
  const [products, setProducts] = useState<StoreProduct[]>([]);
  const [loadError, setLoadError] = useState("");
  const [catalogRetry, setCatalogRetry] = useState(0);
  const [signedIn, setSignedIn] = useState(false);
  const [account, setAccount] = useState<AccountProfile | null>(null);
  const [cart, setCart] = useState<Record<string, CartLine>>({});
  const [cartReady, setCartReady] = useState(false);
  const orderDraft = useRef<{ contents: string; addressId: string }>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [needsProfile, setNeedsProfile] = useState(false);
  const [contact, setContact] = useState<Contact>({
    givenName: "",
    familyName: "",
    phoneNumber: "",
  });
  const [street, setStreet] = useState("");
  const [city, setCity] = useState("Phnom Penh");
  const [postalCode, setPostalCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [checkoutError, setCheckoutError] = useState("");

  useEffect(() => {
    let active = true;
    fetch("/api/store/products", { cache: "no-store" })
      .then(async (response) => {
        const payload: unknown = await response.json();
        if (!response.ok) {
          const detail =
            payload && typeof payload === "object" && "detail" in payload
              ? String(payload.detail)
              : `Catalog request failed with HTTP ${response.status}.`;
          throw new Error(
            response.status === 401
              ? "Your sign-in is no longer valid. Sign in again."
              : detail,
          );
        }
        const rows = Array.isArray(payload)
          ? payload
          : payload &&
              typeof payload === "object" &&
              Array.isArray((payload as { content?: unknown }).content)
            ? (payload as { content: unknown[] }).content
            : [];
        const mapped = rows
          .map(normalizeProduct)
          .filter((item): item is StoreProduct => item !== null);
        if (!mapped.length)
          throw new Error("Business Service returned no usable products.");
        if (active) setProducts(mapped);
      })
      .catch((error: unknown) => {
        if (active)
          setLoadError(
            error instanceof Error ? error.message : "Could not load products.",
          );
      });
    fetch("/api/auth/session", { cache: "no-store" })
      .then(async (response) => {
        if (active) setSignedIn(response.ok);
        if (!response.ok) return;
        const { profile } = (await response.json()) as {
          profile?: AccountProfile;
        };
        if (active && profile) {
          setAccount(profile);
          setContact((current) => ({
            givenName: current.givenName || profile.givenName || "",
            familyName: current.familyName || profile.familyName || "",
            phoneNumber: current.phoneNumber || profile.phoneNumber || "",
          }));
        }
      })
      .catch(() => {
        if (active) setSignedIn(false);
      });
    return () => {
      active = false;
    };
  }, [catalogRetry]);

  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        setCart(
          JSON.parse(sessionStorage.getItem("payment-store-cart") ?? "{}"),
        );
      } catch {
        setCart({});
      }
      setCartReady(true);
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (cartReady)
      sessionStorage.setItem("payment-store-cart", JSON.stringify(cart));
  }, [cart, cartReady]);

  const lines = Object.values(cart);
  const itemCount = lines.reduce((count, line) => count + line.quantity, 0);
  const currency = lines[0]?.product.currency ?? "USD";
  const subtotal = lines.reduce(
    (sum, line) => sum + line.product.price * line.quantity,
    0,
  );

  function add(product: StoreProduct) {
    if (!cartReady) return;
    setCart((current) => ({
      ...current,
      [product.id]: {
        product,
        quantity: (current[product.id]?.quantity ?? 0) + 1,
      },
    }));
    setCartOpen(true);
  }

  function changeQuantity(productId: string, delta: number) {
    setCart((current) => {
      const line = current[productId];
      if (!line) return current;
      const quantity = line.quantity + delta;
      if (quantity <= 0) {
        const next = { ...current };
        delete next[productId];
        return next;
      }
      return { ...current, [productId]: { ...line, quantity } };
    });
  }

  async function placeOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !lines.length) return;
    setBusy(true);
    setCheckoutError("");
    try {
      const businessId = lines[0].product.businessId;
      if (!businessId)
        throw new Error(
          "Business Service did not return a businessId for this product.",
        );
      if (lines.some(({ product }) => product.businessId !== businessId)) {
        throw new Error(
          "Please place separate orders for products from different businesses.",
        );
      }

      let profileResponse = await fetch("/api/store/customer", {
        cache: "no-store",
      });
      if (profileResponse.status === 404) {
        if (!needsProfile) {
          setNeedsProfile(true);
          return;
        }
        profileResponse = await fetch("/api/store/customer", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            givenName: contact.givenName.trim(),
            familyName: contact.familyName.trim(),
            phoneNumber: contact.phoneNumber.replace(/[\s()-]/g, ""),
          }),
        });
      }
      const profile: unknown = await profileResponse.json().catch(() => null);
      if (!profileResponse.ok) {
        if (profileResponse.status === 401) setSignedIn(false);
        throw new Error(
          profileResponse.status === 401
            ? "Sign in again to continue checkout."
            : responseMessage(
                profile,
                `Could not load your customer profile (HTTP ${profileResponse.status}).`,
              ),
        );
      }
      const customer = profile as Customer | null;
      const customerId = customer?.customerId ?? customer?.uuid ?? customer?.id;
      if (!customerId)
        throw new Error("Customer Service did not return a customer ID.");
      setNeedsProfile(false);
      const order = {
        customerId,
        businessId,
        price: subtotal.toFixed(2),
        items: lines.map(({ product, quantity }) => ({
          productId: product.id,
          quantity,
          price: product.price.toFixed(2),
          subTotal: (product.price * quantity).toFixed(2),
        })),
      };
      const delivery = { street, postalCode, city };
      const contents = JSON.stringify({ order, delivery });
      if (orderDraft.current?.contents !== contents) {
        orderDraft.current = { contents, addressId: crypto.randomUUID() };
      }
      const response = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...order,
          address: { ...delivery, id: orderDraft.current.addressId },
        }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(
          responseMessage(
            result,
            `Order Service could not create the order (HTTP ${response.status}).`,
          ),
        );
      }
      const orderId = result?.orderId ?? result?.id;
      if (!orderId)
        throw new Error("Order Service did not return an order ID.");
      sessionStorage.removeItem("payment-store-cart");
      setCart({});
      router.push(`/?order_id=${encodeURIComponent(orderId)}`);
    } catch (error) {
      setCheckoutError(
        error instanceof Error ? error.message : "Checkout failed.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    setSignedIn(false);
    setAccount(null);
    setNeedsProfile(false);
    setContact({ givenName: "", familyName: "", phoneNumber: "" });
  }

  return (
    <>
      <header className="store-header">
        <div className="store-nav">
          <Link className="brand" href="/">
            Side A <span>Records</span>
          </Link>
          <nav aria-label="Store navigation">
            {signedIn ? (
              <>
                <Link className="nav-account" href="/profile">
                  <UserRound size={17} />
                  <span>
                    {account?.name ||
                      [account?.givenName, account?.familyName]
                        .filter(Boolean)
                        .join(" ") ||
                      account?.username ||
                      "Profile"}
                  </span>
                </Link>
                <button className="nav-signout" type="button" onClick={logout}>
                  Sign out
                </button>
              </>
            ) : (
              <a className="nav-account" href="/api/auth/login">
                Sign in
              </a>
            )}
            <button
              className="cart-toggle"
              type="button"
              aria-expanded={cartOpen}
              aria-controls="store-cart"
              onClick={() => setCartOpen((open) => !open)}
            >
              <ShoppingBag size={18} /> Cart <b>{itemCount}</b>
            </button>
          </nav>
        </div>
      </header>

      <main className="store-main">
        <section className="store-hero">
          <p className="eyebrow">A small record shop</p>
          <h1>Find your next side A.</h1>
          <p>
            Independent sounds for slow mornings, long drives, and everything in
            between.
          </p>
          <a className="hero-cta" href="#catalog-title">
            Shop the collection <ArrowRight size={17} />
          </a>
        </section>

        <section className="catalog-section" aria-labelledby="catalog-title">
          <div className="catalog-heading">
            <div>
              <p className="eyebrow">The listening room</p>
              <h2 id="catalog-title">Featured records</h2>
            </div>
            <span>{products.length} records</span>
          </div>
          {loadError ? (
            <div className="catalog-error" role="alert">
              <p>{loadError}</p>
              <button
                type="button"
                onClick={() => {
                  setLoadError("");
                  setCatalogRetry((attempt) => attempt + 1);
                }}
              >
                Retry loading products
              </button>
            </div>
          ) : products.length === 0 ? (
            <p role="status">Loading products…</p>
          ) : (
            <div className="product-grid">
              {products.map((product) => (
                <ProductCard key={product.id} product={product} onAdd={add} />
              ))}
            </div>
          )}
        </section>
      </main>

      {cartOpen && (
        <>
          <button
            className="cart-scrim"
            type="button"
            aria-label="Close cart"
            onClick={() => setCartOpen(false)}
          />
          <aside
            className="cart-panel"
            id="store-cart"
            aria-label="Shopping cart"
          >
            <div className="cart-panel-heading">
              <div>
                <p className="eyebrow">Your picks</p>
                <h2>Shopping cart</h2>
              </div>
              <button
                className="cart-close"
                type="button"
                aria-label="Close cart"
                onClick={() => setCartOpen(false)}
              >
                <X size={20} />
              </button>
            </div>
            {!lines.length ? (
              <p className="cart-empty">
                Your cart is empty. Add a record to get started.
              </p>
            ) : (
              <div className="cart-lines">
                {lines.map(({ product, quantity }) => (
                  <div className="cart-line" key={product.id}>
                    <div className="cart-art">
                      <Image src={product.image} alt="" fill sizes="58px" />
                    </div>
                    <div className="cart-line-copy">
                      <strong>{product.title}</strong>
                      <span>
                        {formatPrice(product.price, product.currency)}
                      </span>
                      <div
                        className="quantity-control"
                        aria-label={`${product.title} quantity`}
                      >
                        <button
                          type="button"
                          aria-label={`Remove one ${product.title}`}
                          onClick={() => changeQuantity(product.id, -1)}
                        >
                          <Minus size={14} />
                        </button>
                        <span>{quantity}</span>
                        <button
                          type="button"
                          aria-label={`Add one ${product.title}`}
                          onClick={() => changeQuantity(product.id, 1)}
                        >
                          <Plus size={14} />
                        </button>
                      </div>
                    </div>
                    <strong className="cart-line-total">
                      {formatPrice(product.price * quantity, product.currency)}
                    </strong>
                  </div>
                ))}
              </div>
            )}
            <div className="cart-summary">
              <div>
                <span>
                  Subtotal · {itemCount} {itemCount === 1 ? "item" : "items"}
                </span>
                <strong>{formatPrice(subtotal, currency)}</strong>
              </div>
              {checkoutOpen && (
                <form className="address-form" onSubmit={placeOrder}>
                  {needsProfile && (
                    <>
                      <p role="status">
                        Set up your customer profile to continue. You only need
                        to do this once.
                      </p>
                      <label>
                        First name
                        <input
                          autoFocus
                          autoComplete="given-name"
                          maxLength={100}
                          required
                          value={contact.givenName}
                          onChange={(event) =>
                            setContact({
                              ...contact,
                              givenName: event.target.value,
                            })
                          }
                        />
                      </label>
                      <label>
                        Last name
                        <input
                          autoComplete="family-name"
                          maxLength={100}
                          required
                          value={contact.familyName}
                          onChange={(event) =>
                            setContact({
                              ...contact,
                              familyName: event.target.value,
                            })
                          }
                        />
                      </label>
                      <label>
                        Phone number
                        <input
                          type="tel"
                          autoComplete="tel"
                          maxLength={24}
                          required
                          value={contact.phoneNumber}
                          onChange={(event) =>
                            setContact({
                              ...contact,
                              phoneNumber: event.target.value,
                            })
                          }
                        />
                      </label>
                    </>
                  )}
                  <label>
                    Delivery street
                    <input
                      required
                      value={street}
                      onChange={(event) => setStreet(event.target.value)}
                    />
                  </label>
                  <label>
                    City
                    <input
                      required
                      value={city}
                      onChange={(event) => setCity(event.target.value)}
                    />
                  </label>
                  <label>
                    Postal code
                    <input
                      required
                      value={postalCode}
                      onChange={(event) => setPostalCode(event.target.value)}
                    />
                  </label>
                  {checkoutError && <p role="alert">{checkoutError}</p>}
                  {signedIn ? (
                    <button
                      className="cart-checkout"
                      type="submit"
                      disabled={busy}
                    >
                      {busy
                        ? "Preparing payment…"
                        : needsProfile
                          ? "Save profile and continue to payment"
                          : "Continue to payment"}{" "}
                      <ArrowRight size={17} />
                    </button>
                  ) : (
                    <a className="cart-checkout" href="/api/auth/login">
                      Sign in again <ArrowRight size={17} />
                    </a>
                  )}
                </form>
              )}
              {!checkoutOpen && (
                <>
                  <p>
                    Order Service checks each product price and calculates the
                    trusted total.
                  </p>
                  {signedIn ? (
                    <button
                      className="cart-checkout"
                      type="button"
                      disabled={!lines.length}
                      onClick={() => setCheckoutOpen(true)}
                    >
                      Continue to checkout <ArrowRight size={17} />
                    </button>
                  ) : (
                    <a className="cart-checkout" href="/api/auth/login">
                      Sign in to checkout <ArrowRight size={17} />
                    </a>
                  )}
                </>
              )}
            </div>
          </aside>
        </>
      )}
    </>
  );
}
