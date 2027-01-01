"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Image from "next/image";
import { Dialog } from "@base-ui/react/dialog";
import {
  ArrowLeft,
  ArrowRight,
  LogOut,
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
import { StoreLogo } from "@/components/StoreLogo";
import { AccountAvatar } from "./AccountAvatar";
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
    if (itemCount === 1 && delta < 0) {
      setCheckoutOpen(false);
      setCheckoutError("");
    }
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

  return (
    <Dialog.Root open={cartOpen} onOpenChange={setCartOpen}>
      <header className="store-header">
        <div className="store-nav">
          <StoreLogo />
          <nav aria-label="Store navigation">
            {signedIn ? (
              <>
                <Link className="nav-account" href="/profile">
                  <AccountAvatar
                    size={28}
                    fallback={<UserRound size={15} />}
                    pictureUrl={account?.pictureUrl}
                  />
                  <span className="nav-account-name">
                    {account?.name ||
                      [account?.givenName, account?.familyName]
                        .filter(Boolean)
                        .join(" ") ||
                      account?.username ||
                      "Profile"}
                  </span>
                </Link>
                <form action="/api/auth/logout" method="post">
                  <button className="nav-signout" type="submit">
                    <LogOut size={16} aria-hidden="true" />
                    Sign out
                  </button>
                </form>
              </>
            ) : (
              <a className="nav-account" href="/api/auth/login">
                Sign in
              </a>
            )}
            <Dialog.Trigger className="cart-toggle">
              <ShoppingBag size={18} /> Cart <b>{itemCount}</b>
            </Dialog.Trigger>
          </nav>
        </div>
      </header>

      <main className="store-main">
        <section className="store-hero">
          <p className="eyebrow">A small record shop</p>
          <h1>Find your next side A.</h1>
          <p className="store-hero-description">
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
              <h2 id="catalog-title" tabIndex={-1}>
                Featured records
              </h2>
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

      <Dialog.Portal>
        <Dialog.Backdrop className="cart-scrim" />
        <Dialog.Popup className="cart-panel" aria-modal="true">
          <div className="cart-panel-heading">
            <div>
              <Dialog.Title className="cart-title">Shopping cart</Dialog.Title>
              {itemCount > 0 && (
                <p className="cart-count" aria-live="polite">
                  {itemCount} {itemCount === 1 ? "item" : "items"}
                </p>
              )}
            </div>
            <Dialog.Close className="cart-close" aria-label="Close cart">
              <X size={20} />
            </Dialog.Close>
          </div>

          {!lines.length ? (
            <div className="cart-panel-body cart-empty">
              <div className="cart-empty-content">
                <span className="cart-empty-icon" aria-hidden="true">
                  <ShoppingBag size={34} strokeWidth={1.5} />
                </span>
                <Dialog.Description render={<h3 />}>
                  Your cart is empty
                </Dialog.Description>
                <Dialog.Close
                  render={<a href="#catalog-title" />}
                  nativeButton={false}
                  className="cart-checkout"
                >
                  Browse the collection <ArrowRight size={17} />
                </Dialog.Close>
              </div>
            </div>
          ) : (
            <>
              <div className="cart-panel-body">
                {checkoutOpen ? (
                  <form
                    id="cart-address-form"
                    className="address-form"
                    onSubmit={placeOrder}
                  >
                    <button
                      className="cart-back"
                      type="button"
                      onClick={() => setCheckoutOpen(false)}
                    >
                      <ArrowLeft size={16} /> Back to cart
                    </button>
                    <h3>Delivery details</h3>
                    {needsProfile && (
                      <>
                        <p role="status">
                          Set up your customer profile to continue.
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
                      Street address
                      <input
                        autoFocus={!needsProfile}
                        autoComplete="address-line1"
                        required
                        value={street}
                        onChange={(event) => setStreet(event.target.value)}
                      />
                    </label>
                    <div className="address-locality">
                      <label>
                        City
                        <input
                          autoComplete="address-level2"
                          required
                          value={city}
                          onChange={(event) => setCity(event.target.value)}
                        />
                      </label>
                      <label>
                        Postal code
                        <input
                          autoComplete="postal-code"
                          required
                          value={postalCode}
                          onChange={(event) => setPostalCode(event.target.value)}
                        />
                      </label>
                    </div>
                    {checkoutError && <p role="alert">{checkoutError}</p>}
                  </form>
                ) : (
                  <ul className="cart-lines">
                    {lines.map(({ product, quantity }) => (
                      <li className="cart-line" key={product.id}>
                        <div className="cart-art">
                          <Image src={product.image} alt="" fill sizes="64px" />
                        </div>
                        <div className="cart-line-copy">
                          <h3>{product.title}</h3>
                          <div
                            className="quantity-control"
                            role="group"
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
                        <div className="cart-line-price">
                          <strong>
                            {formatPrice(
                              product.price * quantity,
                              product.currency,
                            )}
                          </strong>
                          {quantity > 1 && (
                            <small>
                              {formatPrice(product.price, product.currency)} each
                            </small>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="cart-summary">
                <div className="cart-subtotal">
                  <span>Subtotal</span>
                  <strong>{formatPrice(subtotal, currency)}</strong>
                </div>
                {!signedIn ? (
                  <a className="cart-checkout" href="/api/auth/login">
                    {checkoutOpen ? "Sign in again" : "Sign in to checkout"}
                    <ArrowRight size={17} />
                  </a>
                ) : checkoutOpen ? (
                  <button
                    className="cart-checkout"
                    type="submit"
                    form="cart-address-form"
                    disabled={busy}
                  >
                    {busy
                      ? "Preparing payment…"
                      : needsProfile
                        ? "Save profile and continue to payment"
                        : "Continue to payment"}
                    <ArrowRight size={17} />
                  </button>
                ) : (
                  <button
                    className="cart-checkout"
                    type="button"
                    onClick={() => setCheckoutOpen(true)}
                  >
                    Continue to checkout <ArrowRight size={17} />
                  </button>
                )}
              </div>
            </>
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
