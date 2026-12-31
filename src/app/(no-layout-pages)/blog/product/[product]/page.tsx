import type { Metadata } from "next"
import { notFound } from "next/navigation"

import { loadBlogPosts } from "@/features/marketing-site/blog/blog-data"
import { BlogIndexPage } from "@/features/marketing-site/blog/blog-index-page"
import {
  BLOG_PRODUCT_SLUGS,
  BLOG_PRODUCTS,
  isBlogProduct,
} from "@/features/marketing-site/blog/blog-products"

// The blog as one product sees it (Madar Booking, Madar POS): its own sections only. Any other
// name is a 404.
export const dynamicParams = false
// Articles published from Madar Admin show up within a few minutes.
export const revalidate = 300

export function generateStaticParams() {
  return BLOG_PRODUCT_SLUGS.map((product) => ({ product }))
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ product: string }>
}): Promise<Metadata> {
  const { product } = await params
  if (!isBlogProduct(product)) return {}
  return {
    title: { absolute: BLOG_PRODUCTS[product].title },
    description: BLOG_PRODUCTS[product].description,
    alternates: { canonical: `https://www.madar.my/blog/product/${product}/` },
  }
}

export default async function Page({ params }: { params: Promise<{ product: string }> }) {
  const { product } = await params
  if (!isBlogProduct(product)) notFound()
  return <BlogIndexPage allPosts={await loadBlogPosts()} product={product} />
}
