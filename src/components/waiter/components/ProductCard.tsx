import { IconBottle, IconCheck, IconMinus, IconPlus, IconSparkles } from "@tabler/icons-react"
import type { PosProduct } from "#/components/pos/posShared"
import { formatCents } from "#/lib/format"
import { cn } from "#/lib/utils"

interface ProductCardProps {
  product: PosProduct
  cartQty: number
  editable: boolean
  pending: boolean
  onAdd: (product: PosProduct, asShots: boolean) => void
  onRemove: (product: PosProduct) => void
}

export function ProductCard({
  product,
  cartQty,
  editable,
  pending,
  onAdd,
  onRemove,
}: ProductCardProps) {
  const outOfStock = product.trackStock && (product.stockQty ?? 0) <= 0
  const canServeShots =
    product.shotsPerUnit !== undefined && product.shotPriceCents !== undefined
  const inCart = cartQty > 0
  const canAdd = editable && !outOfStock && !pending

  return (
    <div
      onClick={() => {
        if (editable && !outOfStock && !pending) {
          onAdd(product, false)
        }
      }}
      className={cn(
        "group relative flex flex-col justify-between overflow-hidden rounded-2xl border-2 bg-card p-3 text-left transition-all duration-150 select-none",
        inCart
          ? "border-primary/80 ring-2 ring-primary/20 bg-primary/[0.03] shadow-md"
          : "border-border/80 hover:border-primary/50 hover:shadow-md",
        editable && !outOfStock && !pending
          ? "cursor-pointer active:scale-[0.98]"
          : "opacity-60 cursor-not-allowed",
      )}
    >
      {/* In-cart quantity floating badge */}
      {inCart ? (
        <div className="absolute right-2.5 top-2.5 z-10 flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-xs font-black text-primary-foreground shadow-md animate-in zoom-in-75">
          <IconCheck className="size-3" />
          <span>{cartQty} in cart</span>
        </div>
      ) : null}

      {/* Product Image / Placeholder Banner (portrait) */}
      <div className="relative mb-2.5 aspect-[3/4] w-full overflow-hidden rounded-xl bg-muted/60">
        {product.imageUrl ? (
          <img
            src={product.imageUrl}
            alt={product.name}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
            loading="lazy"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-1 bg-gradient-to-br from-primary/10 via-muted to-muted/40 p-2 text-center">
            <IconBottle className="size-7 text-primary/70 transition-transform group-hover:scale-110" />
            <span className="line-clamp-1 text-[11px] font-bold text-muted-foreground/80">
              {product.brand ?? "Product"}
            </span>
          </div>
        )}

        {/* Out of stock overlay */}
        {outOfStock ? (
          <div className="absolute inset-0 flex items-center justify-center bg-background/85 backdrop-blur-[1px]">
            <span className="rounded-md bg-destructive/15 border border-destructive/40 px-2 py-0.5 text-xs font-black uppercase tracking-wider text-destructive">
              Out of stock
            </span>
          </div>
        ) : null}

        {/* Stock tag if tracked & low */}
        {!outOfStock && product.trackStock && (product.stockQty ?? 0) <= 5 ? (
          <span className="absolute bottom-1.5 left-1.5 rounded-md bg-amber-500/90 px-1.5 py-0.5 text-[10px] font-black text-white shadow-xs">
            {product.stockQty} left
          </span>
        ) : null}
      </div>

      {/* Title & Brand/Size */}
      <div className="flex flex-col gap-0.5 min-h-[44px]">
        <h4 className="text-sm font-extrabold leading-snug line-clamp-2 text-foreground group-hover:text-primary transition-colors">
          {product.name}
        </h4>
        <p className="text-[11px] font-semibold text-muted-foreground truncate">
          {[product.brand, product.size, product.unit].filter(Boolean).join(" · ") || "Standard"}
        </p>
      </div>

      {/* Bottom Pricing & Direct Tactile Buttons */}
      <div className="mt-1 flex flex-col gap-1.5 border-t border-border/40 pt-1.5">
        <div className="flex items-center justify-between">
          <div>
            <span className="text-xs font-black tabular-nums text-foreground">
              {formatCents(product.priceCents)}
            </span>
            {product.unit ? (
              <span className="text-[10px] font-semibold text-muted-foreground ml-1">
                /{product.unit}
              </span>
            ) : null}
          </div>

          {/* "+ Shot / Serve" quick button if product supports shots */}
          {canServeShots ? (
            <button
              type="button"
              disabled={!editable || outOfStock || pending}
              onClick={(e) => {
                e.stopPropagation()
                onAdd(product, true)
              }}
              title={`Single serve · ${formatCents(product.shotPriceCents ?? 0)}`}
              className="flex items-center gap-1 rounded-lg border border-primary/40 bg-primary/10 px-2 py-1 text-[11px] font-black text-primary hover:bg-primary hover:text-primary-foreground active:scale-95 transition-all shadow-2xs"
            >
              <IconSparkles className="size-3" />
              <span>+{formatCents(product.shotPriceCents ?? 0)}</span>
            </button>
          ) : null}
        </div>

        {/* Quantity stepper: − qty + (card itself also adds on tap) */}
        {editable ? (
          <div
            className="flex items-center gap-1 w-full"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              disabled={pending || !inCart}
              onClick={() => onRemove(product)}
              className={cn(
                "flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg border font-black transition-all",
                inCart
                  ? "border-destructive/30 bg-destructive/10 text-destructive hover:bg-destructive hover:text-destructive-foreground active:scale-90"
                  : "border-border bg-muted/40 text-muted-foreground/50",
              )}
              title="Decrease quantity"
            >
              <IconMinus className="size-4" />
            </button>

            <span
              className={cn(
                "w-6 text-center text-xs font-black tabular-nums",
                inCart ? "text-primary" : "text-muted-foreground/60",
              )}
            >
              {cartQty}
            </span>

            <button
              type="button"
              disabled={!canAdd}
              onClick={() => onAdd(product, false)}
              className={cn(
                "flex h-7 flex-1 cursor-pointer items-center justify-center gap-1 rounded-lg text-[11px] font-black transition-all active:scale-95",
                inCart
                  ? "bg-primary text-primary-foreground hover:bg-primary/90"
                  : "bg-secondary text-secondary-foreground hover:bg-primary hover:text-primary-foreground",
              )}
              title="Add to order"
            >
              <IconPlus className="size-4" />
              <span>Add</span>
            </button>
          </div>
        ) : null}
      </div>
    </div>
  )
}
