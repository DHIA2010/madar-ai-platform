import { ROUTES } from "@/constants/routes"

import type { MarketingDoor } from "../marketing-constants"
import type { BlogCategory } from "./posts"

// The blog as each product sees it. A visitor who came through a page of Madar Booking or Madar
// POS (products with doors of their own) opens the blog on that product's sections only: its own
// front page (/blog/product/<product>), its own tabs, and sign-up links that lead to its own
// sign-up. Every other section belongs to Madar One, whose blog is the whole of it.
export const BLOG_PRODUCTS: Record<
  MarketingDoor,
  { title: string; description: string; categories: BlogCategory[] }
> = {
  booking: {
    title: "مدونة مدار للحجوزات",
    description:
      "أفكار ونصائح عملية للصالونات والعيادات والمراكز وكل نشاط يعمل بالمواعيد: الحجز أونلاين، تقليل الغياب، وكسب العملاء.",
    categories: ["booking"],
  },
  pos: {
    title: "مدونة مدار لنقاط البيع",
    description:
      "أفكار ونصائح عملية للمحلات والمطاعم والمقاهي: الكاشير، الفوترة الإلكترونية والضريبة، والمخزون.",
    categories: ["pos", "invoicing", "inventory"],
  },
}
export const BLOG_PRODUCT_SLUGS = Object.keys(BLOG_PRODUCTS) as MarketingDoor[]

export const isBlogProduct = (value: string): value is MarketingDoor => value in BLOG_PRODUCTS

// The product a section of the blog belongs to, if it is one with doors of its own.
export const productOfCategory = (category: BlogCategory): MarketingDoor | null =>
  BLOG_PRODUCT_SLUGS.find((product) => BLOG_PRODUCTS[product].categories.includes(category)) ?? null

// Where "the blog" is for a visitor of this product.
export const blogHome = (product?: MarketingDoor | null) =>
  product ? ROUTES.blogProduct(product) : ROUTES.blog
