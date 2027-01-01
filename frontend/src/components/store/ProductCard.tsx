import Image from "next/image";
import { Plus } from "lucide-react";
import { formatPrice, type StoreProduct } from "@/app/store/catalog";

export function ProductCard({
  product,
  onAdd,
}: {
  product: StoreProduct;
  onAdd: (product: StoreProduct) => void;
}) {
  return (
    <article className="product-card">
      <div className="product-preview">
        <Image
          src={product.image}
          alt={`${product.title} product photo`}
          fill
          sizes="(max-width: 760px) 50vw, (max-width: 1050px) 33vw, (max-width: 1280px) 25vw, 280px"
          className="product-preview-image"
        />
      </div>
      <div className="product-card-copy">
        <div className="product-card-title">
          <div>
            <h2>{product.title}</h2>
            <p>{product.artist}</p>
          </div>
          <strong>{formatPrice(product.price, product.currency)}</strong>
        </div>
        <p className="product-description">{product.description}</p>
        <div className="product-card-footer">
          <button
            className="add-product"
            type="button"
            onClick={() => onAdd(product)}
            aria-label={`Add ${product.title} to cart`}
          >
            <Plus size={16} /> Add to cart
          </button>
        </div>
      </div>
    </article>
  );
}
