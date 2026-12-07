'use client';

import { useState, useEffect, useMemo, useCallback } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { formatPrice, optimizeCloudinaryUrl, sortSizesByApparelOrder, isProductRestockingSoon } from '@/lib/utils';
import { IconArrowRight, IconTruck, IconShield, IconPackage, IconShoppingBag, IconRuler, IconTapeMeasure, IconWhatsapp, IconShare } from '@/components/icons';
import Badge from './Badge';
import WishlistButton from './WishlistButton';
import CheckoutModal from '@/components/checkout/CheckoutModal';
import SizeGuideModal from './SizeGuideModal';
import ProductShareModal from './ProductShareModal';
import { useCart } from '@/context/CartContext';
import type { Product, SiteSettings, ProductColor } from '@/lib/types';
import { getProductBadge } from '@/lib/badges';
import { resolveProductImageForColor } from '@/lib/order-item-display';
import { useStockBadgeConfig } from '@/lib/stock-badge-settings';

interface ProductDetailViewProps {
  product: Product;
  settings: SiteSettings | null;
  colors?: ProductColor[];
}

export default function ProductDetailView({ product, settings, colors = [] }: ProductDetailViewProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlColorParam = (searchParams.get('color') || '').trim();
  const urlSizeParam = (searchParams.get('size') || '').trim();
  const customBadge = getProductBadge(product);
  const stockBadgeConfig = useStockBadgeConfig();
  // Checkout modal state
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  // Size Guide modal state
  const [isSizeGuideOpen, setIsSizeGuideOpen] = useState(false);
  const [sizeGuideTab, setSizeGuideTab] = useState<'chart' | 'measure'>('chart');
  // Share modal state
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);
  const isSizeChartActive = product?.size_chart?.is_active !== false;

  // 1. Detect colors available for this product (from variants and image alt tags)
  const productColors = useMemo(() => {
    const colorNamesSet = new Set<string>();

    // From variants
    product.variants?.forEach((v) => {
      if (v.is_active && v.color) {
        colorNamesSet.add(v.color.trim());
      }
    });

    // From images: direct color field OR [Color: name] pattern in alt_text
    product.images?.forEach((img) => {
      if (img.color) {
        colorNamesSet.add(img.color.trim());
      } else {
        const match = img.alt_text?.match(/\[Color:\s*([^\]]+)\]/i);
        if (match) {
          colorNamesSet.add(match[1].trim());
        }
      }
    });

    const list = Array.from(colorNamesSet);
    if (list.length === 0) return [];

    return list.map((cName) => {
      const matched = colors?.find(
        (c) => c.name.toLowerCase() === cName.toLowerCase()
      );
      return {
        name: cName,
        hex_code: matched?.hex_code || '#8C7B6B',
      };
    });
  }, [product.variants, product.images, colors]);

  // Helper: compute sorted size availability for a given color
  const getSizesForColor = useCallback(
    (colorName: string | null) => {
      let variants = product.variants?.filter((v) => v.is_active && v.size) || [];

      if (colorName && productColors.length > 0) {
        const colorVariants = variants.filter(
          (v) => v.color?.toLowerCase() === colorName.toLowerCase()
        );
        if (colorVariants.length > 0) {
          variants = colorVariants;
        }
      }

      const sizeMap = new Map<
        string,
        { id: string; name: string; slug: string; stock: number; inStock: boolean; display_order?: number | null }
      >();
      variants.forEach((v) => {
        if (v.size) {
          const existing = sizeMap.get(v.size.name);
          if (existing) {
            existing.stock += v.stock_quantity ?? 0;
            existing.inStock = existing.stock > 0;
          } else {
            sizeMap.set(v.size.name, {
              id: v.size.id,
              name: v.size.name,
              slug: v.size.slug || v.size.name.toLowerCase(),
              stock: v.stock_quantity ?? 0,
              inStock: (v.stock_quantity ?? 0) > 0,
              display_order: v.size.display_order,
            });
          }
        }
      });

      return sortSizesByApparelOrder(Array.from(sizeMap.values()));
    },
    [product.variants, productColors.length]
  );

  // Helper: resolve the best initial color respecting ?color= and ?size= URL params
  const resolvePreferredColor = useCallback(
    (requestedColor: string, requestedSize: string): string | null => {
      if (productColors.length === 0) return null;

      // 1. Explicit ?color= param from listing card click
      if (requestedColor) {
        const directMatch = productColors.find(
          (c) => c.name.toLowerCase() === requestedColor.toLowerCase()
        );
        if (directMatch) return directMatch.name;
      }

      // Find primary cover image's color (if tagged)
      let primaryCoverColor: string | null = null;
      const primaryImg = product.images?.find((img) => img.role === 'primary');
      if (primaryImg?.alt_text) {
        const match = primaryImg.alt_text.match(/\[Color:\s*([^\]]+)\]/i);
        if (match) {
          const found = productColors.find(
            (c) => c.name.toLowerCase() === match[1].trim().toLowerCase()
          );
          if (found) primaryCoverColor = found.name;
        }
      }

      // 2. If ?size= param is present (e.g. from Shop by Size -> XXL), prefer a color with that size in stock
      if (requestedSize) {
        const targetSize = requestedSize.toLowerCase();
        const hasSizeInStock = (cName: string) =>
          (product.variants || []).some(
            (v) =>
              v.is_active !== false &&
              (v.stock_quantity ?? 0) > 0 &&
              v.color?.trim().toLowerCase() === cName.toLowerCase() &&
              (v.size?.name?.trim().toLowerCase() === targetSize ||
                v.size?.slug?.trim().toLowerCase() === targetSize)
          );

        if (primaryCoverColor && hasSizeInStock(primaryCoverColor)) {
          return primaryCoverColor;
        }
        const firstColorWithSize = productColors.find((c) => hasSizeInStock(c.name));
        if (firstColorWithSize) return firstColorWithSize.name;
      }

      // 3. Default to primary cover color or first product color
      return primaryCoverColor || productColors[0].name;
    },
    [product.images, product.variants, productColors]
  );

  // Selected Color state: initialized from URL (?color= / ?size=) or card cover color
  const [selectedColor, setSelectedColor] = useState<string | null>(() =>
    resolvePreferredColor(urlColorParam, urlSizeParam)
  );

  // Filter gallery images by selected color
  const displayedImages = useMemo(() => {
    if (!selectedColor || productColors.length === 0) {
      return product.images && product.images.length > 0 ? product.images : [];
    }

    const filtered = (product.images || []).filter((img) => {
      // Check direct color field first
      if (img.color) {
        return img.color.trim().toLowerCase() === selectedColor.toLowerCase();
      }
      // Fallback: check [Color: name] pattern in alt_text
      const match = img.alt_text?.match(/\[Color:\s*([^\]]+)\]/i);
      if (match) {
        return match[1].trim().toLowerCase() === selectedColor.toLowerCase();
      }
      return false;
    });

    if (filtered.length === 0) {
      return product.images && product.images.length > 0 ? product.images : [];
    }
    return filtered;
  }, [product.images, selectedColor, productColors]);

  const [activeImageIndex, setActiveImageIndex] = useState(0);
  const [isLightboxOpen, setIsLightboxOpen] = useState(false);

  // Filter sizes based on selected color (or standard sizes if no colors)
  const availableSizes = useMemo(
    () => getSizesForColor(selectedColor),
    [getSizesForColor, selectedColor]
  );

  const [selectedSize, setSelectedSize] = useState<string>(() => {
    if (urlSizeParam) {
      const target = urlSizeParam.toLowerCase();
      const matched = availableSizes.find(
        (s) => s.name.toLowerCase() === target || s.slug.toLowerCase() === target
      );
      if (matched) return matched.name;
    }
    const firstInStock = availableSizes.find((s) => s.inStock);
    if (firstInStock) return firstInStock.name;
    return availableSizes.length > 0 ? availableSizes[0].name : 'Standard';
  });
  const [quantity, setQuantity] = useState(1);
  const [activeTab, setActiveTab] = useState<'details' | 'materials'>('details');

  // Sync when URL ?color= or ?size= parameters change via navigation
  useEffect(() => {
    if (!urlColorParam && !urlSizeParam) return;
    const nextColor = resolvePreferredColor(urlColorParam, urlSizeParam);
    setSelectedColor(nextColor);
    setActiveImageIndex(0);

    const nextSizes = getSizesForColor(nextColor);
    if (urlSizeParam) {
      const target = urlSizeParam.toLowerCase();
      const matched = nextSizes.find(
        (s) => s.name.toLowerCase() === target || s.slug.toLowerCase() === target
      );
      if (matched) {
        setSelectedSize(matched.name);
        return;
      }
    }
    const firstInStock = nextSizes.find((s) => s.inStock);
    if (firstInStock) {
      setSelectedSize(firstInStock.name);
    } else if (nextSizes.length > 0) {
      setSelectedSize(nextSizes[0].name);
    }
  }, [urlColorParam, urlSizeParam, resolvePreferredColor, getSizesForColor]);

  // When customer manually switches color, reset active image AND switch away from an out-of-stock size
  const handleSelectColor = (colorName: string) => {
    setSelectedColor(colorName);
    setActiveImageIndex(0);

    const nextSizes = getSizesForColor(colorName);
    if (nextSizes.length > 0) {
      const currentInNext = nextSizes.find(
        (s) => s.name.toLowerCase() === selectedSize.toLowerCase()
      );
      if (!currentInNext || !currentInNext.inStock) {
        const firstInStock = nextSizes.find((s) => s.inStock);
        if (firstInStock) {
          setSelectedSize(firstInStock.name);
        } else if (!currentInNext) {
          setSelectedSize(nextSizes[0].name);
        }
      }
    }
  };

  // Keep selectedSize synchronized if it doesn't exist in availableSizes
  useEffect(() => {
    if (availableSizes.length > 0) {
      const exists = availableSizes.some((s) => s.name === selectedSize);
      if (!exists) {
        const firstInStock = availableSizes.find((s) => s.inStock);
        setSelectedSize(firstInStock ? firstInStock.name : availableSizes[0].name);
      }
    }
  }, [availableSizes, selectedSize]);

  // Determine current variant stock based on selectedColor and selectedSize
  const currentStock = useMemo(() => {
    if (product.variants && product.variants.length > 0) {
      let matched = product.variants.filter((v) => v.is_active);

      if (selectedColor && productColors.length > 0) {
        matched = matched.filter(
          (v) => v.color?.toLowerCase() === selectedColor.toLowerCase()
        );
      }

      if (selectedSize && availableSizes.length > 0) {
        matched = matched.filter(
          (v) => v.size?.name?.toLowerCase() === selectedSize.toLowerCase()
        );
      }

      if (matched.length > 0) {
        return matched.reduce((acc, v) => acc + (v.stock_quantity ?? 0), 0);
      }
    }
    return product.stock_quantity ?? 0;
  }, [product.variants, product.stock_quantity, selectedColor, selectedSize, productColors.length, availableSizes.length]);

  const isCurrentInStock = currentStock > 0;
  const totalProductStock =
    product.variants && product.variants.length > 0
      ? product.variants.reduce((sum, v) => sum + (v.stock_quantity ?? 0), 0)
      : (product.stock_quantity ?? 0);
  const isProductOutOfStock = totalProductStock <= 0;
  const isRestockingSoon = isProductRestockingSoon(product);
  const showLowStockIndicator =
    isCurrentInStock &&
    stockBadgeConfig.enable_low_stock_badge &&
    currentStock <= (stockBadgeConfig.low_stock_threshold || 3);

  // Auto-adjust quantity if stock changes
  useEffect(() => {
    if (isCurrentInStock && quantity > currentStock) {
      setQuantity(Math.max(1, currentStock));
    }
  }, [currentStock, isCurrentInStock, quantity]);

  const images = displayedImages;
  const activeImage = images[activeImageIndex];
  const hasDiscount = product.compare_at_price && product.compare_at_price > product.price;

  const handlePrevImage = useCallback(() => {
    setActiveImageIndex((prev) => (prev > 0 ? prev - 1 : images.length - 1));
  }, [images.length]);

  const handleNextImage = useCallback(() => {
    setActiveImageIndex((prev) => (prev < images.length - 1 ? prev + 1 : 0));
  }, [images.length]);

  // Lock scroll and handle keyboard shortcuts for Lightbox modal
  useEffect(() => {
    if (!isLightboxOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsLightboxOpen(false);
      if (e.key === 'ArrowLeft') handlePrevImage();
      if (e.key === 'ArrowRight') handleNextImage();
    };
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = '';
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isLightboxOpen, handlePrevImage, handleNextImage]);

  const { addToCart } = useCart();

  const handleAddToCart = () => {
    const primaryImg =
      resolveProductImageForColor(product.images, selectedColor) ||
      images[0]?.secure_url ||
      null;

    addToCart(
      {
        productId: product.id,
        name: product.name,
        slug: product.slug,
        price: product.price,
        compare_at_price: product.compare_at_price,
        image_url: primaryImg,
        color: selectedColor,
        size: selectedSize || null,
        quantity,
      },
      true
    );
  };

  const handleGoToCheckout = () => {
    const params = new URLSearchParams();
    params.set('product', product.id);
    if (selectedSize) params.set('size', selectedSize);
    if (selectedColor) params.set('color', selectedColor);
    params.set('quantity', String(quantity));
    router.push(`/checkout?${params.toString()}`);
  };

  const handleWhatsAppOrder = () => {
    const rawNumber = settings?.social_whatsapp
      ? settings.social_whatsapp.replace(/[^0-9]/g, '')
      : '919562292945';
    const waNumber = rawNumber || '919562292945';
    const currentUrl =
      typeof window !== 'undefined'
        ? window.location.href
        : `https://www.zarishbynehalamufeed.com/products/${product.slug}`;
    const totalPrice = formatPrice(product.price * quantity);

    const message = [
      `Hello ZARISH by Nehala Mufeed,`,
      `I would like to order this garment via WhatsApp:`,
      ``,
      `*Product:* ${product.name}`,
      product.sku ? `*SKU:* ${product.sku}` : null,
      `*Size:* ${selectedSize || 'Standard'}`,
      selectedColor ? `*Color:* ${selectedColor}` : null,
      `*Quantity:* ${quantity}`,
      `*Total Price:* ${totalPrice}`,
      ``,
      `*Link:* ${currentUrl}`,
      ``,
      `Please confirm my order and share payment / delivery details. Thank you!`,
    ]
      .filter((line) => line !== null)
      .join('\n');

    const waUrl = `https://wa.me/${waNumber}?text=${encodeURIComponent(message)}`;
    window.open(waUrl, '_blank', 'noopener,noreferrer');
  };

  return (
    <div className="w-full pb-20 lg:pb-0">
      {/* Main Grid: Equal width 50/50 split between product image and right side content */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-12 xl:gap-14 items-start">
        {/* Left Column: Gallery (sticky on desktop, same width as right content) */}
        <div className="w-full flex flex-col gap-3 sm:gap-4 static lg:sticky lg:top-28 z-0">
          {/* Main Showcase Image */}
          <div
            onClick={() => activeImage && setIsLightboxOpen(true)}
            className="relative aspect-[3/4] sm:aspect-[4/5] lg:aspect-auto lg:h-[660px] xl:h-[700px] w-full bg-[#F5EDE3] rounded-2xl sm:rounded-3xl overflow-hidden shadow-[0_4px_24px_rgba(44,29,19,0.06)] group cursor-zoom-in select-none"
            title="Click to view full uncropped photo"
          >
            {activeImage ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={optimizeCloudinaryUrl(activeImage.secure_url, { width: 1200 })}
                alt={activeImage.alt_text || product.name}
                className="w-full h-full object-cover object-top transition-transform duration-500 group-hover:scale-[1.02]"
                width={activeImage.width || 800}
                height={activeImage.height || 1000}
              />
            ) : (
              <div className="w-full h-full bg-gradient-to-tr from-[#F0E4D8] to-[#FAF6F0]" />
            )}

            {/* Full View / Zoom Pill Button */}
            {activeImage && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsLightboxOpen(true);
                }}
                className="absolute bottom-3 left-3 z-10 px-3 py-1.5 rounded-full bg-white/90 hover:bg-white backdrop-blur-md shadow-sm flex items-center gap-1.5 text-[#2C1D13] text-[11px] font-semibold tracking-wider uppercase transition-all hover:scale-105 active:scale-95 cursor-pointer"
                aria-label="View full uncropped photo"
              >
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <circle cx="11" cy="11" r="8" />
                  <line x1="21" y1="21" x2="16.65" y2="16.65" />
                  <line x1="11" y1="8" x2="11" y2="14" />
                  <line x1="8" y1="11" x2="14" y2="11" />
                </svg>
                <span>Full View</span>
              </button>
            )}

            {/* Top-Left: Custom Ribbon OR Fallback Badges */}
            {customBadge ? (
              <Badge badge={customBadge} />
            ) : (
              <div className="absolute top-3 left-3 sm:top-4 sm:left-4 z-10 flex flex-col gap-1.5 pointer-events-none">
                {product.is_new_arrival && <Badge variant="new" />}
                {product.is_on_sale && <Badge variant="sale" />}
              </div>
            )}

            {/* Center Overlay: Out of Stock / Restocking Soon (when entire product is out of stock) */}
            {isProductOutOfStock && (
              <div
                className={`absolute inset-0 flex items-center justify-center z-10 pointer-events-none px-4 ${
                  isRestockingSoon
                    ? 'bg-[#2C1D13]/20 backdrop-blur-[1px]'
                    : 'bg-white/45 backdrop-blur-[1px]'
                }`}
              >
                {isRestockingSoon ? (
                  <span className="bg-white/95 text-[#2C1D13] border border-[#E2D5C7] px-5 py-2.5 rounded-full text-xs sm:text-sm font-bold tracking-[0.18em] uppercase shadow-[0_6px_24px_rgba(44,29,19,0.2)] text-center">
                    Restocking Soon
                  </span>
                ) : (
                  <span className="bg-[#2C1D13]/92 text-white border border-white/20 px-5 py-2.5 rounded-full text-xs sm:text-sm font-bold tracking-[0.2em] uppercase shadow-[0_6px_24px_rgba(44,29,19,0.28)] text-center">
                    Out of Stock
                  </span>
                )}
              </div>
            )}

            {/* Bottom-Right: Stock Badge (shown alongside Restocking Soon) */}
            {isProductOutOfStock && isRestockingSoon && (
              <div className="absolute bottom-3.5 right-3.5 sm:bottom-5 sm:right-5 z-10 pointer-events-none">
                <span className="inline-flex items-center px-2.5 py-1 rounded text-[10px] font-bold tracking-wider uppercase leading-none bg-[#2C1D13]/90 text-white shadow-xs">
                  Out of Stock
                </span>
              </div>
            )}


            {/* Floating Action Buttons (Top Right): Wishlist & Share */}
            <div className="absolute top-3 right-3 sm:top-4 sm:right-4 z-10 flex flex-col gap-2">
              <div className="w-9 h-9 rounded-full bg-white/85 backdrop-blur-md shadow-sm flex items-center justify-center hover:bg-white transition-all">
                <WishlistButton product={product} />
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsShareModalOpen(true);
                }}
                className="w-9 h-9 rounded-full bg-white/85 backdrop-blur-md shadow-sm flex items-center justify-center text-[#2C1D13] hover:text-[#7B5B3A] hover:bg-white hover:scale-105 active:scale-90 transition-all cursor-pointer"
                title="Share this product"
                aria-label="Share this product"
              >
                <IconShare size={15} />
              </button>
            </div>

            {/* Touch Previous / Next Buttons */}
            {images.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={handlePrevImage}
                  aria-label="Previous image"
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 z-10 w-9 h-9 rounded-full bg-white/85 backdrop-blur-md shadow-sm flex items-center justify-center text-[#2C1D13] hover:bg-white active:scale-90 transition-all opacity-80 hover:opacity-100 cursor-pointer"
                >
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <polyline points="15 18 9 12 15 6" />
                  </svg>
                </button>
                <button
                  type="button"
                  onClick={handleNextImage}
                  aria-label="Next image"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 z-10 w-9 h-9 rounded-full bg-white/85 backdrop-blur-md shadow-sm flex items-center justify-center text-[#2C1D13] hover:bg-white active:scale-90 transition-all opacity-80 hover:opacity-100 cursor-pointer"
                >
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <polyline points="9 18 15 12 9 6" />
                  </svg>
                </button>
              </>
            )}

            {/* Image Counter Badge (Bottom Right) */}
            {images.length > 1 && (
              <div className="absolute bottom-3 right-3 z-10 px-2.5 py-1 rounded-full bg-black/50 backdrop-blur-md text-white text-[11px] font-medium tracking-wider pointer-events-none">
                {activeImageIndex + 1} / {images.length}
              </div>
            )}
          </div>

          {/* Thumbnails Strip */}
          {images.length > 1 && (
            <div className="flex gap-2 sm:gap-2.5 overflow-x-auto py-1 scrollbar-none -mx-1 px-1">
              {images.map((img, idx) => (
                <button
                  key={img.id || idx}
                  type="button"
                  onClick={() => setActiveImageIndex(idx)}
                  className={`relative w-14 h-18 sm:w-16 sm:h-20 rounded-xl overflow-hidden flex-shrink-0 transition-all duration-200 border-2 cursor-pointer ${
                    idx === activeImageIndex
                      ? 'border-[#7B5B3A] shadow-sm ring-2 ring-[#7B5B3A]/25 scale-100'
                      : 'border-transparent opacity-65 hover:opacity-100'
                  }`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={optimizeCloudinaryUrl(img.secure_url, { width: 140 })}
                    alt={img.alt_text || `${product.name} preview ${idx + 1}`}
                    className="w-full h-full object-cover"
                  />
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Right Column: Product Info & Actions (Equal 50% width) */}
        <div className="w-full flex flex-col">
          {/* Top Eyebrow Row: Category & Product Code */}
          <div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
            {product.category ? (
              <p className="text-[11px] font-bold tracking-[0.22em] text-[#7B5B3A] uppercase m-0">
                {product.category.name}
              </p>
            ) : (
              <span />
            )}

            <div className="flex items-center gap-2">
              {product.sku && (
                <span className="inline-flex items-center gap-1.5 text-[11px] font-mono font-bold tracking-wider text-[#7B5B3A] bg-[#FAF6F0] px-2.5 py-0.5 rounded-full border border-[#E2D5C7] shadow-2xs">
                  <span className="text-[#8C7B6B] font-sans font-medium text-[10px] uppercase tracking-normal">CODE:</span>
                  <span className="text-[#2C1D13]">{product.sku}</span>
                </span>
              )}
              <button
                type="button"
                onClick={() => setIsShareModalOpen(true)}
                className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#7B5B3A] hover:text-[#2C1D13] bg-[#FAF6F0] hover:bg-[#F2ECE4] px-2.5 py-1 rounded-full border border-[#E2D5C7] transition-all cursor-pointer shadow-2xs active:scale-95 group"
                title="Share this garment"
              >
                <IconShare size={13} className="text-[#7B5B3A] group-hover:scale-110 transition-transform" />
                <span>Share</span>
              </button>
            </div>
          </div>

          {/* Title */}
          <h1 className="text-2xl sm:text-3xl lg:text-[32px] font-serif font-medium text-[#2C1D13] mb-2 leading-tight tracking-[-0.01em]">
            {product.name}
          </h1>

          {/* Pricing */}
          <div className="flex items-baseline gap-3 mb-1 flex-wrap">
            <span className="font-sans text-2xl sm:text-3xl font-bold tracking-tight text-[#2C1D13]">
              {formatPrice(product.price)}
            </span>
            {hasDiscount && (
              <span className="font-sans text-base sm:text-lg text-[#8C7B6B] line-through font-normal">
                {formatPrice(product.compare_at_price!)}
              </span>
            )}
          </div>
          <p className="text-[11px] text-[#8C7B6B] mb-5">Taxes included. Worldwide dispatch.</p>

          {/* Short Tagline */}
          {product.short_description && (
            <p className="text-xs text-[#6B5744] leading-relaxed mb-2 pb-2">
              {product.short_description}
            </p>
          )}

          {/* Color Selector (Rendered when product has colors) */}
          {productColors.length > 0 && (
            <div className="mb-5">
              <div className="flex items-center justify-between mb-2">
                <label className="text-xs sm:text-sm font-medium text-[#3D2B1F]">
                  Select Color: <strong className="font-bold text-[#2C1D13] capitalize">{selectedColor}</strong>
                </label>
                <span className="text-[11px] text-[#8C7B6B]">
                  {productColors.length} {productColors.length === 1 ? 'color' : 'colors'}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {productColors.map((clr) => {
                  const isSelected = selectedColor?.toLowerCase() === clr.name.toLowerCase();
                  return (
                    <button
                      key={clr.name}
                      type="button"
                      onClick={() => handleSelectColor(clr.name)}
                      className={`group flex items-center gap-2 h-9 px-3 rounded-full border transition-all duration-200 cursor-pointer ${
                        isSelected
                          ? 'border-[#2C1D13] bg-[#FAF6F0] ring-2 ring-[#2C1D13]/20 shadow-xs'
                          : 'border-[#E2D5C7] bg-white hover:border-[#7B5B3A]'
                      }`}
                    >
                      <span
                        className="w-4 h-4 rounded-full border border-black/15 shadow-inner shrink-0"
                        style={{ backgroundColor: clr.hex_code }}
                      />
                      <span
                        className={`text-xs capitalize ${
                          isSelected ? 'font-bold text-[#2C1D13]' : 'font-medium text-[#6B5744]'
                        }`}
                      >
                        {clr.name}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Size Selector */}
          {availableSizes.length > 0 && (
            <div className="mb-4">
              <div className="flex items-center justify-between mb-2.5">
                <label className="text-xs sm:text-sm font-medium text-[#3D2B1F]">
                  Select Size: <strong className="font-bold text-[#2C1D13]">{selectedSize}</strong>
                </label>

                {/* Mobile Size Guide Pill Button */}
                {isSizeChartActive && (
                  <button
                    type="button"
                    onClick={() => {
                      setSizeGuideTab('chart');
                      setIsSizeGuideOpen(true);
                    }}
                    className="sm:hidden inline-flex items-center gap-1.5 text-[11px] font-bold text-[#7B5B3A] hover:text-[#2C1D13] bg-[#FAF6F0] hover:bg-[#F2ECE4] px-2.5 py-1 rounded-full border border-[#E2D5C7] transition-all cursor-pointer shadow-2xs active:scale-95 group"
                    title="View Size Chart & Measurement Guide"
                  >
                    <IconRuler size={13} className="text-[#7B5B3A] group-hover:scale-110 transition-transform" />
                    <span>Size Guide</span>
                    <svg
                      className="w-3 h-3 text-[#7B5B3A] group-hover:translate-x-0.5 transition-transform"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <polyline points="9 18 15 12 9 6" />
                    </svg>
                  </button>
                )}
              </div>

              <div className="flex flex-wrap gap-2 items-center">
                {availableSizes.map((s) => {
                  const isSelected = selectedSize === s.name;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setSelectedSize(s.name)}
                      className={`min-w-[48px] h-10 px-3.5 rounded-xl text-xs sm:text-sm font-medium transition-all border cursor-pointer relative overflow-hidden flex items-center justify-center select-none ${
                        isSelected
                          ? s.inStock
                            ? 'bg-[#2C1D13] text-white border-[#2C1D13] shadow-xs'
                            : 'bg-[#FAF6F0] text-[#2C1D13] border-2 border-[#2C1D13]'
                          : s.inStock
                          ? 'bg-white text-[#3D2B1F] border-[#E2D5C7] hover:border-[#7B5B3A] active:scale-95'
                          : 'bg-white text-[#6B5E55] border-[#D6CEC5] hover:border-[#B8AEA3]'
                      }`}
                      title={s.inStock ? `${s.name} (In stock)` : `${s.name} (Out of stock)`}
                    >
                      <span className="relative z-10">{s.name}</span>
                      {!s.inStock && (
                        <svg
                          className={`absolute inset-0 w-full h-full pointer-events-none ${
                            isSelected ? 'stroke-[#A89C91]' : 'stroke-[#D4CCC4]'
                          }`}
                          preserveAspectRatio="none"
                          viewBox="0 0 100 100"
                          aria-hidden="true"
                        >
                          <line
                            x1="0"
                            y1="100"
                            x2="100"
                            y2="0"
                            stroke="currentColor"
                            strokeWidth="0.75"
                            vectorEffect="non-scaling-stroke"
                          />
                        </svg>
                      )}
                    </button>
                  );
                })}

                {/* Desktop Inline Size Guide Pill Button (same row with small gap) */}
                {isSizeChartActive && (
                  <button
                    type="button"
                    onClick={() => {
                      setSizeGuideTab('chart');
                      setIsSizeGuideOpen(true);
                    }}
                    className="hidden sm:inline-flex h-10 px-3.5 sm:px-4 rounded-xl text-xs sm:text-sm font-bold transition-all border border-[#7B5B3A]/40 bg-[#FAF6F0] hover:bg-[#7B5B3A] text-[#7B5B3A] hover:text-white shadow-2xs hover:shadow-xs cursor-pointer active:scale-95 items-center justify-center gap-1.5 ml-1 group"
                    title="View Size Chart & Measurement Guide"
                  >
                    <IconRuler size={14} className="group-hover:scale-110 transition-transform" />
                    <span>Size Guide</span>
                    <svg
                      className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <polyline points="9 18 15 12 9 6" />
                    </svg>
                  </button>
                )}
              </div>

              {/* Dynamic Stock Indicator below Select Size */}
              <div className="mt-2.5">
                {!isCurrentInStock ? (
                  <span className="text-xs sm:text-sm font-medium text-[#DC2626]">
                    Out of stock
                    {isRestockingSoon && (
                      <span className="ml-2 inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold tracking-wider uppercase bg-[#FAF6F0] text-[#7B5B3A] border border-[#E2D5C7]">
                        Restocking Soon
                      </span>
                    )}
                  </span>
                ) : showLowStockIndicator ? (
                  <span className="text-xs sm:text-sm font-medium text-[#EA580C]">
                    Only {currentStock} left in stock
                  </span>
                ) : (
                  <span className="text-xs sm:text-sm font-medium text-[#16A34A]">
                    In stock
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Dynamic Stock Indicator when no sizes */}
          {availableSizes.length === 0 && (
            <div className="mb-4 flex items-center justify-between">
              <div>
                {!isCurrentInStock ? (
                  <span className="text-xs sm:text-sm font-medium text-[#DC2626]">
                    Out of stock
                    {isRestockingSoon && (
                      <span className="ml-2 inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold tracking-wider uppercase bg-[#FAF6F0] text-[#7B5B3A] border border-[#E2D5C7]">
                        Restocking Soon
                      </span>
                    )}
                  </span>
                ) : showLowStockIndicator ? (
                  <span className="text-xs sm:text-sm font-medium text-[#EA580C]">
                    Only {currentStock} left in stock
                  </span>
                ) : (
                  <span className="text-xs sm:text-sm font-medium text-[#16A34A]">
                    In stock
                  </span>
                )}
              </div>
              {isSizeChartActive && (
                <button
                  type="button"
                  onClick={() => {
                    setSizeGuideTab('chart');
                    setIsSizeGuideOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 text-[11px] sm:text-xs font-bold text-[#7B5B3A] hover:text-[#2C1D13] bg-[#FAF6F0] hover:bg-[#F2ECE4] px-2.5 py-1 rounded-full border border-[#E2D5C7] transition-all cursor-pointer shadow-2xs hover:shadow-xs active:scale-95 group"
                >
                  <IconRuler size={13} className="text-[#7B5B3A] group-hover:scale-110 transition-transform" />
                  <span>Size Guide</span>
                  <svg
                    className="w-3 h-3 text-[#7B5B3A] group-hover:translate-x-0.5 transition-transform"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <polyline points="9 18 15 12 9 6" />
                  </svg>
                </button>
              )}
            </div>
          )}

          {/* Quantity */}
          <div className="mb-6">
            <label className="block text-xs sm:text-sm font-medium text-[#3D2B1F] mb-2">
              Quantity:
            </label>

            <div className="inline-flex items-center border border-[#E2D5C7] rounded-full bg-white overflow-hidden shadow-xs">
              <button
                type="button"
                disabled={!isCurrentInStock || quantity <= 1}
                onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                aria-label="Decrease quantity"
                className="w-9 h-9 flex items-center justify-center text-base text-[#3D2B1F] hover:bg-[#FAF6F0] active:scale-90 transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                −
              </button>
              <span className="w-9 text-center text-sm font-bold text-[#2C1D13]">{quantity}</span>
              <button
                type="button"
                disabled={!isCurrentInStock || quantity >= currentStock}
                onClick={() => setQuantity((q) => Math.min(currentStock, q + 1))}
                aria-label="Increase quantity"
                className="w-9 h-9 flex items-center justify-center text-base text-[#3D2B1F] hover:bg-[#FAF6F0] active:scale-90 transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                +
              </button>
            </div>
          </div>

          {/* Main Action Buttons (Properly aligned with equal widths and balanced heights) */}
          <div className="flex flex-col gap-3 mb-8">
            {/* Primary Row: Add to Bag + Instant Checkout */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                disabled={!isCurrentInStock}
                onClick={handleAddToCart}
                className="h-12 flex items-center justify-center gap-2 rounded-xl border-2 border-[#2C1D13] bg-transparent hover:bg-[#2C1D13] text-[#2C1D13] hover:text-white px-5 text-xs font-bold tracking-[0.14em] uppercase transition-all duration-200 shadow-xs cursor-pointer active:scale-[0.99] disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-[#2C1D13] disabled:cursor-not-allowed"
              >
                <IconShoppingBag size={17} />
                <span>{isCurrentInStock ? 'Add to Bag' : 'Out of Stock'}</span>
              </button>

              <button
                type="button"
                disabled={!isCurrentInStock}
                onClick={handleGoToCheckout}
                className="h-12 flex items-center justify-center gap-2 rounded-xl bg-[#2C1D13] hover:bg-[#7B5B3A] text-white px-5 text-xs font-bold tracking-[0.14em] uppercase shadow-[0_4px_16px_rgba(44,29,19,0.18)] hover:shadow-[0_6px_20px_rgba(123,91,58,0.25)] active:scale-[0.99] transition-all duration-200 cursor-pointer disabled:opacity-40 disabled:hover:bg-[#2C1D13] disabled:cursor-not-allowed"
              >
                <span>{isCurrentInStock ? 'Instant Checkout' : 'Unavailable'}</span>
              </button>
            </div>

            {/* Subtle Secondary Actions: WhatsApp Help & Share (keeps focus on Instant Checkout) */}
            <div className="flex items-center justify-center flex-wrap gap-x-4 gap-y-2 pt-1.5">
              <button
                type="button"
                onClick={handleWhatsAppOrder}
                className={`inline-flex items-center gap-1.5 text-xs font-medium transition-colors cursor-pointer py-1.5 px-3 rounded-full select-none ${
                  isCurrentInStock
                    ? 'text-[#5C4A3C] hover:text-[#128C7E] hover:bg-[#FAF6F0] border border-[#EAE2D8]'
                    : 'text-[#128C7E] bg-[#F2FBF6] hover:bg-[#E5F7ED] border border-[#BDE8CE]'
                }`}
              >
                <IconWhatsapp size={14} className="text-[#25D366] shrink-0" />
                <span>
                  {isCurrentInStock ? 'Need help? Chat on WhatsApp' : 'Ask about restock on WhatsApp'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setIsShareModalOpen(true)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#7B5B3A] hover:text-[#2C1D13] transition-colors cursor-pointer py-1.5 px-3 rounded-full hover:bg-[#FAF6F0] group"
              >
                <IconShare size={14} className="text-[#7B5B3A] group-hover:scale-110 transition-transform" />
                <span>Share piece</span>
              </button>
            </div>
          </div>



          {/* Information Tabs */}
          <div className="border-t border-[#E2D5C7] pt-6">
            <div className="flex border-b border-[#E2D5C7] gap-5 sm:gap-8 overflow-x-auto whitespace-nowrap scrollbar-none">
              <button
                type="button"
                className={`pb-3 text-xs font-semibold uppercase tracking-wider transition-all border-b-2 cursor-pointer ${
                  activeTab === 'details'
                    ? 'border-[#2C1D13] text-[#2C1D13]'
                    : 'border-transparent text-[#8C7B6B] hover:text-[#2C1D13]'
                }`}
                onClick={() => setActiveTab('details')}
              >
                Garment Story
              </button>
              {product.materials && (
                <button
                  type="button"
                  className={`pb-3 text-xs font-semibold uppercase tracking-wider transition-all border-b-2 cursor-pointer ${
                    activeTab === 'materials'
                      ? 'border-[#2C1D13] text-[#2C1D13]'
                      : 'border-transparent text-[#8C7B6B] hover:text-[#2C1D13]'
                  }`}
                  onClick={() => setActiveTab('materials')}
                >
                  Fabric & Care
                </button>
              )}
            </div>

            <div className="pt-4 text-xs text-[#6B5744] leading-relaxed">
              {activeTab === 'details' && (
                <p>{product.description || 'Crafted with timeless modesty and graceful silhouettes.'}</p>
              )}
              {activeTab === 'materials' && (
                <div className="space-y-1.5">
                  {product.materials && (
                    <p>
                      <strong>Fabric:</strong> {product.materials}
                    </p>
                  )}
                  {product.care_instructions && (
                    <p>
                      <strong>Care:</strong> {product.care_instructions}
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Sticky Mobile Bottom Order Bar */}
      <div className="fixed bottom-0 inset-x-0 z-50 bg-white/95 backdrop-blur-xl border-t border-[#E2D5C7] px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-8px_30px_rgba(44,29,19,0.12)] flex items-center justify-between gap-3 md:hidden">
        <div className="flex flex-col min-w-0">
          <span className="text-[11px] text-[#8C7B6B] truncate font-medium">
            {selectedColor ? `${selectedColor} • ` : ''}{selectedSize ? `Size: ${selectedSize}` : product.name}
          </span>
          <span className="text-base font-bold text-[#2C1D13] leading-tight">
            {formatPrice(product.price * quantity)}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={!isCurrentInStock}
            onClick={handleAddToCart}
            className="flex items-center justify-center gap-1 rounded-full border border-[#2C1D13] bg-white text-[#2C1D13] hover:bg-[#FAF6F0] py-2.5 px-3 text-xs font-bold tracking-wider uppercase active:scale-95 transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            aria-label="Add to Bag"
          >
            <IconShoppingBag size={14} />
            <span>Bag</span>
          </button>
          <button
            type="button"
            disabled={!isCurrentInStock}
            onClick={handleGoToCheckout}
            className="flex-1 flex items-center justify-center rounded-full bg-[#2C1D13] hover:bg-[#7B5B3A] text-white py-2.5 px-4 text-xs font-bold tracking-wider uppercase shadow-md active:scale-95 transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <span>{isCurrentInStock ? 'Buy Now' : 'Out of Stock'}</span>
          </button>
        </div>
      </div>

      {/* Checkout Modal */}
      <CheckoutModal
        isOpen={isCheckoutOpen}
        onClose={() => setIsCheckoutOpen(false)}
        product={product}
        selectedSize={selectedSize}
        selectedColor={selectedColor}
        quantity={quantity}
      />

      {/* Size & Measurement Guide Modal */}
      {isSizeChartActive && (
        <SizeGuideModal
          isOpen={isSizeGuideOpen}
          onClose={() => setIsSizeGuideOpen(false)}
          initialTab={sizeGuideTab}
          selectedSize={selectedSize}
          onSelectSize={(size) => setSelectedSize(size)}
          availableSizes={availableSizes}
          product={product}
          settings={settings}
        />
      )}

      {/* Product Share Modal */}
      <ProductShareModal
        isOpen={isShareModalOpen}
        onClose={() => setIsShareModalOpen(false)}
        product={product}
      />

      {/* Fullscreen High-Res Luxury Lightbox Modal */}
      {isLightboxOpen && activeImage && (
        <div
          className="fixed inset-0 z-[999999] bg-black/92 backdrop-blur-md flex items-center justify-center p-4 sm:p-6 select-none animate-in fade-in duration-200"
          onClick={() => setIsLightboxOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Product image full view"
        >
          {/* Close Button */}
          <button
            type="button"
            onClick={() => setIsLightboxOpen(false)}
            className="absolute top-4 right-4 sm:top-6 sm:right-6 z-20 w-11 h-11 rounded-full bg-white/15 hover:bg-white/30 text-white flex items-center justify-center backdrop-blur-md transition-all cursor-pointer"
            aria-label="Close full view"
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>

          {/* Counter Badge */}
          {images.length > 1 && (
            <div className="absolute top-4 left-4 sm:top-6 sm:left-6 z-20 px-3.5 py-1.5 rounded-full bg-white/15 backdrop-blur-md text-white text-xs font-semibold tracking-wider">
              {activeImageIndex + 1} / {images.length}
            </div>
          )}

          {/* Prev Button */}
          {images.length > 1 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handlePrevImage();
              }}
              className="absolute left-3 sm:left-6 top-1/2 -translate-y-1/2 z-20 w-11 h-11 rounded-full bg-white/15 hover:bg-white/30 text-white flex items-center justify-center backdrop-blur-md transition-all active:scale-90 cursor-pointer"
              aria-label="Previous image"
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <polyline points="15 18 9 12 15 6" />
              </svg>
            </button>
          )}

          {/* Next Button */}
          {images.length > 1 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleNextImage();
              }}
              className="absolute right-3 sm:right-6 top-1/2 -translate-y-1/2 z-20 w-11 h-11 rounded-full bg-white/15 hover:bg-white/30 text-white flex items-center justify-center backdrop-blur-md transition-all active:scale-90 cursor-pointer"
              aria-label="Next image"
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <polyline points="9 18 15 12 9 6" />
              </svg>
            </button>
          )}

          {/* Main Full Image (Completely Uncropped) */}
          <div
            className="relative max-w-[92vw] max-h-[88vh] flex items-center justify-center"
            onClick={(e) => e.stopPropagation()}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={activeImage.secure_url}
              alt={activeImage.alt_text || product.name}
              className="max-w-full max-h-[88vh] w-auto h-auto object-contain rounded-lg shadow-2xl transition-all"
            />
          </div>
        </div>
      )}
    </div>
  );
}
