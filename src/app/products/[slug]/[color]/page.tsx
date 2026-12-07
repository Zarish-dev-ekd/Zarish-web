import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import {
  getProductBySlug,
  getRelatedProducts,
  getSiteSettings,
  getAnnouncements,
  getNavigationItems,
  getAllColors,
} from '@/lib/supabase';
import {
  matchColorNameFromSlug,
  optimizeOgImageUrl,
  resolveProductImageForColor,
} from '@/lib/order-item-display';
import AnnouncementBar from '@/components/layout/AnnouncementBar';
import Header from '@/components/layout/Header';
import Footer from '@/components/layout/Footer';
import ProductDetailView from '@/components/product/ProductDetailView';
import ProductCard from '@/components/product/ProductCard';

export const revalidate = 60;

interface ProductColorPageProps {
  params: Promise<{ slug: string; color: string }>;
}

export async function generateMetadata({ params }: ProductColorPageProps): Promise<Metadata> {
  const { slug, color } = await params;
  const product = await getProductBySlug(slug);

  if (!product) {
    return {
      title: 'Garment Not Found | ZARISH by Nehala Mufeed',
    };
  }

  const matchedColor = matchColorNameFromSlug(product, color);
  const colorImgUrl = resolveProductImageForColor(product.images, matchedColor);
  const ogImageUrl = optimizeOgImageUrl(colorImgUrl);
  const pageUrl = `https://www.zarishbynehalamufeed.com/products/${slug}/${encodeURIComponent(color)}`;
  const canonicalUrl = `https://www.zarishbynehalamufeed.com/products/${slug}`;
  const titleText = matchedColor
    ? `${product.name} (${matchedColor}) | ZARISH by Nehala Mufeed`
    : `${product.name} | ZARISH by Nehala Mufeed`;
  const metaDesc =
    product.short_description ||
    product.description ||
    `Shop ${product.name}${matchedColor ? ` in ${matchedColor}` : ''} by ZARISH by Nehala Mufeed.`;

  return {
    title: titleText,
    description: metaDesc,
    alternates: {
      canonical: canonicalUrl,
    },
    openGraph: {
      title: titleText,
      description: metaDesc,
      url: pageUrl,
      siteName: 'ZARISH by Nehala Mufeed',
      type: 'website',
      images: [
        {
          url: ogImageUrl,
          alt: matchedColor ? `${product.name} - ${matchedColor}` : product.name,
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      title: titleText,
      description: metaDesc,
      images: [ogImageUrl],
      creator: '@zarishbynehala',
      site: '@zarishbynehala',
    },
  };
}

export default async function ProductColorDetailPage({ params }: ProductColorPageProps) {
  const { slug, color } = await params;

  const [product, settings, announcements, navigationItems, colors] = await Promise.all([
    getProductBySlug(slug),
    getSiteSettings(),
    getAnnouncements(),
    getNavigationItems(),
    getAllColors(),
  ]);

  if (!product) {
    notFound();
  }

  const matchedColor = matchColorNameFromSlug(product, color);
  const relatedProducts = await getRelatedProducts(product.category_id, product.id, 4);

  return (
    <>
      <AnnouncementBar announcements={announcements} />
      <Header navigationItems={navigationItems} cartItemCount={0} />

      <main className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-10 pt-4 sm:pt-8 pb-16 sm:pb-24">
        <Suspense fallback={null}>
          <ProductDetailView
            product={product}
            settings={settings}
            colors={colors}
            initialColor={matchedColor}
          />
        </Suspense>

        {relatedProducts.length > 0 && (
          <section className="sm:mt-20 sm:pt-14 border-t border-[#E2D5C7]">
            <div className="text-center mb-8 sm:mb-12">
              <h2 className="font-display text-2xl sm:text-3xl lg:text-4xl font-bold text-[#2C1D13] tracking-wide mb-2">
                YOU MAY ALSO LOVE
              </h2>
              <p className="text-xs sm:text-sm text-[#6B5744]">
                Curated styles to complement your wardrobe
              </p>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 md:gap-6">
              {relatedProducts.map((relProduct) => (
                <ProductCard key={relProduct.id} product={relProduct} />
              ))}
            </div>
          </section>
        )}
      </main>

      <Footer
        footerGroups={[]}
        brandDescription={
          settings?.meta_description ||
          'Elegant modest fashion crafted with love. Premium quality pieces for your everyday and special moments.'
        }
        socialLinks={{
          instagram: settings?.social_instagram || undefined,
          facebook: settings?.social_facebook || undefined,
          whatsapp: settings?.social_whatsapp || undefined,
        }}
      />
    </>
  );
}
