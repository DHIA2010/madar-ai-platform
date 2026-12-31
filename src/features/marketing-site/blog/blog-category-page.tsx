import { cn } from "@/lib/utils"

import { BLOG_PRODUCTS, productOfCategory } from "./blog-products"
import { BlogHero, BlogShell, PostCard } from "./blog-shared"
import { type BlogCategoryInfo, type BlogPost, postsInCategory } from "./posts"

// Every article in one section of the blog.
export function BlogCategoryPage({
  category,
  allPosts,
}: {
  category: BlogCategoryInfo
  allPosts: BlogPost[]
}) {
  const posts = postsInCategory(allPosts, category.slug)
  // A section of a product with doors of its own (Madar Booking, Madar POS) stays in that
  // product's blog: its tabs, and its sign-up and sign-in.
  const product = productOfCategory(category.slug)
  return (
    <BlogShell door={product}>
      <BlogHero
        eyebrow={product ? BLOG_PRODUCTS[product].title : "المدونة"}
        title={category.label}
        description={category.description}
        active={category.slug}
        product={product}
      />
      <div className="mx-auto w-full max-w-7xl px-4 py-16 sm:px-6 sm:py-20 lg:px-8">
        {posts.length === 0 ? (
          <p className="py-16 text-center text-lg text-slate-500">
            لا توجد مقالات في هذا القسم بعد.
          </p>
        ) : (
          <div className={cn("grid gap-8 md:grid-cols-2", posts.length >= 3 && "lg:grid-cols-3")}>
            {posts.map((post, index) => (
              <PostCard key={post.slug} post={post} variant={index} />
            ))}
          </div>
        )}
      </div>
    </BlogShell>
  )
}
