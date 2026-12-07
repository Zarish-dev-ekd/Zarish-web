'use client';

import { useState, useMemo, useEffect } from 'react';
import Link from 'next/link';
import type { Product, ProductColor } from '@/lib/types';
import { formatPrice, optimizeCloudinaryUrl, isProductRestockingSoon } from '@/lib/utils';
import WishlistButton from './WishlistButton';
import Badge from './Badge';
import { getProductBadge } from '@/lib/badges';
import { useStockBadgeConfig } from '@/lib/stock-badge-settings';
import { resolveProductDisplayForSize } from '@/lib/order-item-display';

interface ProductCardProps {
  product: Product;
  /** When set (e.g. on Shop by Size or size-filtered Shop All), shows the cover image & swatches for colors actually in stock in this size */
  selectedSize?: string | null;
  /** Optional catalog colors for exact swatch hex codes */
  colors?: ProductColor[];
}

export default function ProductCard({
  product,
  selectedSize,
  colors,
}: ProductCardProps) {
  const defaultPrimaryImage =
    product.images?.find((img) => img.role === 'primary') || product.images?.[0] || null;
  const hasDiscount = product.compare_at_price && product.compare_at_price > product.price;
  const customBadge = getProductBadge(product);
  const config = useStockBadgeConfig();

  const sizeDisplay = useMemo(
    () => resolveProductDisplayForSize(product, selectedSize, colors),
    [product, selectedSize, colors]
  );

  // Interactive active color when browsing by size with available color variants
  const [pickedColorName, setPickedColorName] = useState<string | null>(null);

  // Reset manual swatch pick whenever the active size filter changes
  useEffect(() => {
    setPickedColorName(null);
  }, [selectedSize]);

  const activeColorOption = useMemo(() => {
    if (!sizeDisplay || sizeDisplay.availableColors.length === 0) return null;
    if (pickedColorName) {
      const found = sizeDisplay.availableColors.find(
        (c) => c.name.toLowerCase() === pickedColorName.toLowerCase()
      );
      if (found) return found;
    }
    return sizeDisplay.availableColors[0];
  }, [sizeDisplay, pickedColorName]);

  const displayImage = activeColorOption?.image || sizeDisplay?.defaultImage || defaultPrimaryImage;

  const totalStock =
    product.variants && product.variants.length > 0
      ? product.variants.reduce((sum, v) => sum + (v.stock_quantity ?? 0), 0)
      : (product.stock_quantity ?? 0);

  // When filtered by size, reflect real stock for the displayed size (and active color)
  const effectiveStock = sizeDisplay
    ? activeColorOption
      ? activeColorOption.stock
      : sizeDisplay.totalSizeStock
    : totalStock;

  const isOutOfStock = effectiveStock <= 0;
  const isRestockingSoon = totalStock <= 0 && isProductRestockingSoon(product);
  const isLowStock =
    !isOutOfStock && config.enable_low_stock_badge && effectiveStock <= (config.low_stock_threshold || 3);
  const isShowInStock = !isOutOfStock && !isLowStock && config.show_in_stock_badge;

  // Build deep link so product page auto-selects the exact available size & color
  const productHref = useMemo(() => {
    if (!sizeDisplay) return `/products/${product.slug}`;
    const params = new URLSearchParams();
    params.set('size', sizeDisplay.sizeName);
    if (activeColorOption?.name) {
      params.set('color', activeColorOption.name);
    }
    return `/products/${product.slug}?${params.toString()}`;
  }, [product.slug, sizeDisplay, activeColorOption]);

  const availableColorsForSize = sizeDisplay?.availableColors || [];

  return (
    <article className="group relative rounded-xl overflow-hidden transition-all duration-300 bg-white hover:-translate-y-1 hover:shadow-lg cursor-pointer border border-[#F0EBE5]">
      <Link href={productHref} aria-label={product.name} className="block">
        <div className="relative aspect-[3/4] overflow-hidden bg-white">
          {displayImage ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={optimizeCloudinaryUrl(displayImage.secure_url, { width: 600 })}
              alt={displayImage.alt_text || product.name}
              loading="lazy"
              width={displayImage.width}
              height={displayImage.height}
              className={`w-full h-full object-cover transition-transform duration-500 ${
                isOutOfStock ? 'grayscale-[25%] opacity-85' : 'group-hover:scale-105'
              }`}
            />
          ) : (
            <div className="w-full h-full bg-gradient-to-br from-[#F5EDE4] to-[#EAE0D5] flex items-center justify-center" aria-hidden="true" />
          )}

          {/* Top-Left: Custom Ribbon OR Fallback New Arrival Badge */}
          {customBadge ? (
            <Badge badge={customBadge} />
          ) : (
            product.is_new_arrival && (
              <div className="absolute top-2.5 left-2.5 sm:top-3 sm:left-3 z-10 pointer-events-none">
                <Badge variant="new" />
              </div>
            )
          )}

          {/* Top-Right: Wishlist Button */}
          <div className="absolute top-2.5 right-2.5 sm:top-3 sm:right-3 z-10">
            <WishlistButton product={product} />
          </div>

          {/* Center Overlay: Out of Stock / Restocking Soon */}
          {isOutOfStock && (
            <div
              className={`absolute inset-0 flex items-center justify-center z-10 pointer-events-none px-3 ${
                isRestockingSoon
                  ? 'bg-[#2C1D13]/25 backdrop-blur-[1.5px]'
                  : 'bg-white/55 backdrop-blur-[1.5px]'
              }`}
            >
              {isRestockingSoon ? (
                <span className="bg-white/95 text-[#2C1D13] border border-[#E2D5C7] px-3.5 py-2 rounded-full text-[10px] sm:text-[11px] font-bold tracking-[0.16em] uppercase shadow-[0_4px_16px_rgba(44,29,19,0.18)] text-center">
                  Restocking Soon
                </span>
              ) : (
                <span className="bg-[#2C1D13]/92 text-white border border-white/20 px-4 py-2 rounded-full text-[10px] sm:text-[11px] font-bold tracking-[0.18em] uppercase shadow-[0_4px_16px_rgba(44,29,19,0.28)] text-center">
                  Out of Stock
                </span>
              )}
            </div>
          )}

          {/* Bottom-Right: Stock Badge */}
          <div className="absolute bottom-2.5 right-2.5 z-10 pointer-events-none">
            {isRestockingSoon ? (
              <span className="inline-flex items-center px-2 py-1 rounded text-[9px] font-bold tracking-wider uppercase leading-none bg-[#2C1D13]/90 text-white shadow-xs">
                Out of Stock
              </span>
            ) : isOutOfStock ? null : isLowStock ? (
              <span className="inline-flex items-center px-1.5 py-1 rounded text-[9px] font-semibold tracking-wide uppercase leading-none bg-[#C0392B]/95 text-white shadow-xs">
                Only {effectiveStock} left
              </span>
            ) : isShowInStock ? (
              <span className="inline-flex items-center px-1.5 py-1 rounded text-[9px] font-semibold tracking-wide uppercase leading-none bg-[#0E7064]/95 text-white shadow-xs">
                In Stock
              </span>
            ) : null}
          </div>
        </div>

        <div className="p-3 sm:p-4">
          <h3 className="font-display text-[13px] font-semibold tracking-[0.03em] text-[#2C1D13] mb-2 leading-snug line-clamp-2">
            {product.name}
          </h3>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm sm:text-base font-semibold text-[#2C1D13]">{formatPrice(product.price)}</span>
            {hasDiscount && (
              <span className="text-xs sm:text-sm text-[#8C7B6B] line-through">
                {formatPrice(product.compare_at_price!)}
              </span>
            )}
          </div>

          {/* Available Color Swatches for Selected Size (interactive switcher when 2+ colors in stock) */}
          {sizeDisplay && availableColorsForSize.length > 0 && (
            <div className="mt-2.5 pt-2 border-t border-[#F4EFE9] flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 flex-wrap">
                {availableColorsForSize.map((colorOpt) => {
                  const isActive =
                    activeColorOption?.name.toLowerCase() === colorOpt.name.toLowerCase();
                  return (
                    <button
                      key={colorOpt.name}
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setPickedColorName(colorOpt.name);
                      }}
                      title={`${colorOpt.name} (${sizeDisplay.sizeName} in stock)`}
                      aria-label={`View ${product.name} in ${colorOpt.name} (${sizeDisplay.sizeName})`}
                      aria-pressed={isActive}
                      className={`w-4 h-4 rounded-full border transition-all cursor-pointer shrink-0 ${
                        isActive
                          ? 'ring-2 ring-offset-1 ring-[#613B24] border-[#613B24] scale-110'
                          : 'border-[#C8B9A6] hover:scale-110'
                      }`}
                      style={{ backgroundColor: colorOpt.hexCode }}
                    />
                  );
                })}
                <span className="text-[11px] font-medium text-[#6B5744] truncate max-w-[110px]">
                  {activeColorOption?.name}
                </span>
              </div>
              <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-[#FAF6F0] text-[#613B24] border border-[#E8DDD0] shrink-0">
                {sizeDisplay.sizeName}
              </span>
            </div>
          )}
        </div>
      </Link>
    </article>
  );
}
