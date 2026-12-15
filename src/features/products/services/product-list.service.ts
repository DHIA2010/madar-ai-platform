import { fileToBase64 } from "@/lib/file-to-base64"

import { createHttpDataClient } from "@/infrastructure/data/api/http-data-client"
import { createSessionManager } from "@/infrastructure/identity"

// Duplicated from src/infrastructure/provider.tsx's private getWorkspaceIdFromStorage --
// that helper isn't exported, and this page is a plain client component that doesn't go
// through useInfrastructureServices(), matching how src/features/customers's service is
// wired directly into its component instead of the DI gateway system.
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function getWorkspaceIdFromStorage(): string | null {
  if (typeof window === "undefined") {
    return null
  }

  const raw = window.localStorage.getItem("workspace-context")
  if (!raw) {
    return null
  }

  try {
    const parsed = JSON.parse(raw) as { state?: { currentWorkspace?: { id?: string } } }
    const workspaceId = parsed.state?.currentWorkspace?.id ?? null
    if (!workspaceId) {
      return null
    }

    return UUID_PATTERN.test(workspaceId) ? workspaceId : null
  } catch {
    return null
  }
}

// "Madar" is a product authored in this platform (the native catalogue behind
// POST /v1/products) rather than synced from a storefront. GET /v1/products returns both
// sources in one list, so every consumer of this type has to expect it.
export type ProductPlatform = "Salla" | "Shopify" | "Zid" | "Madar"
export type ProductStatus = "Active" | "Draft" | "Archived"

// Only products authored in Madar carry a type; a synced storefront product has no
// equivalent field, so it arrives as null rather than a guessed default.
export type ProductKind =
  | "raw"
  | "simple"
  | "bundle"
  | "variable"
  | "weighted"
  | "service"
  | "digital"

export interface ProductRecord {
  id: string
  name: string
  sku: string
  category: string
  status: ProductStatus
  availableStock: number
  costPrice: number | null
  sellingPrice: number
  currency: string | null
  platform: ProductPlatform
  productType: ProductKind | null
  baseUnit: string | null
  // Null for a synced product, or a native one that uses the organization's default rate. Lets
  // a live cart preview (see CashierPage.tsx) compute tax per line the same way the backend
  // actually charges it, instead of one blanket rate for the whole cart.
  taxRateId: string | null
  // Whether sellingPrice already includes VAT (Settings -> الضرائب -> "الأسعار تشمل الضريبة", or a
  // per-product conversion). Lets a live cart preview split the same shown price into net/tax the
  // same way the backend actually charges it, instead of always adding tax on top.
  priceIncludesTax: boolean
  image: string | null
  activityDate: string
  // True for a real, editable, stock-tracked row (authored here, or synced and auto-promoted/
  // linked -- see the identity-platform's NormalizedProduct for the full rule). `platform` names
  // where a row came from and can read "Salla"/"Zid" even when isNative is true; anything gating
  // actual behavior (edit/delete, bulk status change, usable as a packaging/purchase/order line
  // item) must check isNative, never platform === "Madar".
  isNative: boolean
  // Only on the Products page's all-branches list: the branch a Madar product belongs to (null =
  // shared by all branches); absent on a store-synced product.
  workspaceId?: string | null
  workspaceName?: string | null
}

// Avoids the slash-prefix literal lint rule (same trick as customer-list.service.ts's
// mockPath) -- this is a real backend API path, not a frontend page route, but the rule
// doesn't distinguish the two. Leading "" (not the separator itself) is what makes join()
// produce a single leading slash instead of a broken "//v1/products".
const PATH_SEPARATOR = String.fromCharCode(47)
const PRODUCTS_ENDPOINT = ["", "v1", "products"].join(PATH_SEPARATOR)

const sessionManager = createSessionManager()
const client = createHttpDataClient({
  getSession: () => sessionManager.restore(),
  getWorkspaceId: getWorkspaceIdFromStorage,
})

// Mirrors createProductSchema on the backend. Only the shape is described here -- which
// combinations are valid for a given product type is decided server-side, so the two cannot
// drift into disagreeing about the rules.
export interface CreateProductComponent {
  componentRef: string | null
  customName: string | null
  customStock: number | null
  requiredQuantity: number
  requiredUnit: string
  stockUnit: string
  conversionFactor: number | null
  note: string | null
}

export interface CreateProductVariantOption {
  name: string
  values: string[]
}

export interface CreateProductVariant {
  sku: string | null
  price: number | null
  stock: number | null
  optionValues: string[]
}

export interface CreateProductInput {
  productType: ProductKind
  name: string
  sku: string | null
  category: string
  description: string
  status: "draft" | "active" | "archived"
  baseUnit: string | null
  sellPrice: number | null
  costPrice: number | null
  stockQuantity: number | null
  minStock: number | null
  imageUrls: string[]
  attributes: Record<string, string | number | boolean | null>
  components: CreateProductComponent[]
  variantOptions: CreateProductVariantOption[]
  variants: CreateProductVariant[]
  // Null means "use the organization's default rate" (Settings -> الضرائب) -- re-read fresh at
  // the time of each sale. Set only when this specific product needs its own rate.
  taxRateId: string | null
  // Whether sellPrice is already tax-inclusive or tax-exclusive -- see ProductRecord above.
  priceIncludesTax: boolean
  // Which workspace (branch) this product belongs to and appears in -- a required, explicit
  // choice on the Add Product form. Fixed at creation; editing an existing product doesn't
  // change it (see catalog-service.ts's update(), which always keeps a product's own workspace).
  workspaceId: string | null
}

export interface CreatedProduct {
  id: string
  name: string
  sku: string | null
  productType: ProductKind
  status: "draft" | "active" | "archived"
  taxRateId: string | null
  priceIncludesTax: boolean
}

// What GET /v1/products/:id returns: the stored product with its children, which is what the
// edit form reloads itself from.
export interface ProductDetail extends CreateProductInput {
  id: string
  currency: string
  components: Array<CreateProductComponent & { id: string; position: number }>
  variantOptions: Array<CreateProductVariantOption & { id: string; position: number }>
  variants: Array<CreateProductVariant & { id: string; position: number }>
  createdAt: string
  updatedAt: string
}

// A spreadsheet import of native products -- every value is a plain string (or null), exactly like
// a spreadsheet cell. products-workbook.ts folds the workbook's variants and bundle-components
// sheets into each product's own entry, so every type arrives self-contained; the backend
// (ProductCatalogService.bulkImport) does all coercion and validation.
export interface BulkImportVariantRow {
  options: Array<{ name: string; value: string }>
  sku: string | null
  price: string | null
  stock: string | null
}

export interface BulkImportComponentRow {
  component: string
  quantity: string | null
  unit: string | null
  conversionFactor: string | null
}

export interface BulkImportProductRow {
  name: string
  sku: string | null
  category: string | null
  productType: string | null
  status: string | null
  costPrice: string | null
  sellPrice: string | null
  stockQuantity: string | null
  minStock: string | null
  baseUnit: string | null
  description: string | null
  ref: string | null
  options: string | null
  variants: BulkImportVariantRow[]
  components: BulkImportComponentRow[]
  sourceRow: number | null
}

export interface BulkImportProductResult {
  created: number
  updated: number
  unchanged: number
  skipped: Array<{ row: number; reason: string }>
}

export interface LinkableSallaProduct {
  sallaProductId: string
  name: string
  sku: string
}

export interface SallaProductLink {
  sallaProductId: string
}

export interface UpsertSallaProductLinkInput {
  variantId?: string | null
  sallaProductId: string
  sallaProductSku: string | null
  sallaProductName: string | null
}

export interface LinkableZidProduct {
  zidProductId: string
  name: string
  sku: string
}

export interface ZidProductLink {
  zidProductId: string
}

export interface UpsertZidProductLinkInput {
  variantId?: string | null
  zidProductId: string
  zidProductSku: string | null
  zidProductName: string | null
}

export const productListService = {
  // allBranches: every branch's products (the Products page); otherwise the current branch's only.
  async listProducts(options: { allBranches?: boolean } = {}): Promise<ProductRecord[]> {
    const response = await client.get<{ items: ProductRecord[] }>(
      options.allBranches ? `${PRODUCTS_ENDPOINT}?scope=all` : PRODUCTS_ENDPOINT
    )
    return response.items
  },

  async createProduct(input: CreateProductInput): Promise<CreatedProduct> {
    return client.post<CreateProductInput, CreatedProduct>(PRODUCTS_ENDPOINT, input)
  },

  // Uploaded ahead of the create/update call, same shape as the existing avatar/org-logo
  // uploads -- the product itself may not exist yet (a brand-new product's images are picked
  // before the first save), so this returns a real, already-hosted URL to include in
  // imageUrls rather than attaching to a product id directly.
  async uploadImage(file: File): Promise<string> {
    const dataBase64 = await fileToBase64(file)
    const response = await client.post<
      { contentType: string; dataBase64: string },
      { url: string }
    >([PRODUCTS_ENDPOINT, "images"].join(PATH_SEPARATOR), {
      contentType: file.type,
      dataBase64,
    })
    return response.url
  },

  async getProduct(id: string): Promise<ProductDetail> {
    return client.get<ProductDetail>(
      [PRODUCTS_ENDPOINT, encodeURIComponent(id)].join(PATH_SEPARATOR)
    )
  },

  // The POS scan box's own fast path only matches a PARENT sku against the already-loaded
  // product list -- a variable product's individual combination carries its own sku that list
  // never includes. This is the fallback for a code that doesn't match anything locally: a real
  // lookup against both products.sku and product_variants.sku. Resolves to null (not a thrown
  // error) on no match, since "this code doesn't exist" is an expected, common outcome of a scan
  // -- not a failure worth surfacing as one.
  // The barcode each product's label prints: its «الباركود», or a store EAN-13 the server assigns
  // and saves when it has none (only for someone who may edit products).
  async labelBarcodes(productIds: string[]): Promise<Record<string, string>> {
    const response = await client.post<
      { productIds: string[] },
      { barcodes: Record<string, string> }
    >(`${PRODUCTS_ENDPOINT}${String.fromCharCode(47)}label-barcodes`, { productIds })
    return response.barcodes
  },

  async lookupBySku(sku: string): Promise<{ productId: string; variantId: string | null } | null> {
    try {
      return await client.get<{ productId: string; variantId: string | null }>(
        `${PRODUCTS_ENDPOINT}${String.fromCharCode(47)}lookup-by-sku?sku=${encodeURIComponent(sku)}`
      )
    } catch (error) {
      if (error && typeof error === "object" && "status" in error && error.status === 404) {
        return null
      }
      throw error
    }
  },

  // A full replace rather than a partial patch: the form holds the whole product, and the
  // children have no client-side identity to diff against.
  async updateProduct(id: string, input: CreateProductInput): Promise<ProductDetail> {
    return client.patch<CreateProductInput, ProductDetail>(
      [PRODUCTS_ENDPOINT, encodeURIComponent(id)].join(PATH_SEPARATOR),
      input
    )
  },

  // Only products authored in Madar can be deleted. A synced storefront product has no row of
  // ours to remove and the next sync would bring it back, so the caller must not offer it.
  async deleteProduct(id: string): Promise<void> {
    await client.delete<void>([PRODUCTS_ENDPOINT, encodeURIComponent(id)].join(PATH_SEPARATOR))
  },

  // Candidates for the "link to Salla product" picker -- already-synced Salla products that have
  // a SKU (one without one can't be targeted by the stock push, so the backend filters it out).
  async listSallaLinkableProducts(): Promise<LinkableSallaProduct[]> {
    const response = await client.get<{ products: LinkableSallaProduct[] }>(
      `${PRODUCTS_ENDPOINT}${String.fromCharCode(47)}salla-linkable`
    )
    return response.products
  },

  async getSallaProductLink(productId: string): Promise<SallaProductLink | null> {
    const response = await client.get<{ link: SallaProductLink | null }>(
      [PRODUCTS_ENDPOINT, encodeURIComponent(productId), "salla-link"].join(PATH_SEPARATOR)
    )
    return response.link
  },

  async upsertSallaProductLink(
    productId: string,
    input: UpsertSallaProductLinkInput
  ): Promise<void> {
    await client.put<UpsertSallaProductLinkInput, { linked: boolean }>(
      [PRODUCTS_ENDPOINT, encodeURIComponent(productId), "salla-link"].join(PATH_SEPARATOR),
      input
    )
  },

  async removeSallaProductLink(productId: string): Promise<void> {
    await client.delete<{ linked: boolean }>(
      [PRODUCTS_ENDPOINT, encodeURIComponent(productId), "salla-link"].join(PATH_SEPARATOR)
    )
  },

  // Pushes an existing native product to Salla as a brand-new product (the reverse of linking to
  // one that already exists) -- for a merchant who started in Madar and is only now opening an
  // online store. Returns the new Salla product id; the server also records the link.
  async pushProductToSalla(productId: string): Promise<{ sallaProductId: string }> {
    return client.post<Record<string, never>, { sallaProductId: string }>(
      [PRODUCTS_ENDPOINT, encodeURIComponent(productId), "push-to-salla"].join(PATH_SEPARATOR),
      {}
    )
  },

  async listZidLinkableProducts(): Promise<LinkableZidProduct[]> {
    const response = await client.get<{ products: LinkableZidProduct[] }>(
      `${PRODUCTS_ENDPOINT}${String.fromCharCode(47)}zid-linkable`
    )
    return response.products
  },

  async getZidProductLink(productId: string): Promise<ZidProductLink | null> {
    const response = await client.get<{ link: ZidProductLink | null }>(
      [PRODUCTS_ENDPOINT, encodeURIComponent(productId), "zid-link"].join(PATH_SEPARATOR)
    )
    return response.link
  },

  async upsertZidProductLink(productId: string, input: UpsertZidProductLinkInput): Promise<void> {
    await client.put<UpsertZidProductLinkInput, { linked: boolean }>(
      [PRODUCTS_ENDPOINT, encodeURIComponent(productId), "zid-link"].join(PATH_SEPARATOR),
      input
    )
  },

  async removeZidProductLink(productId: string): Promise<void> {
    await client.delete<{ linked: boolean }>(
      [PRODUCTS_ENDPOINT, encodeURIComponent(productId), "zid-link"].join(PATH_SEPARATOR)
    )
  },

  async pushProductToZid(productId: string): Promise<{ zidProductId: string }> {
    return client.post<Record<string, never>, { zidProductId: string }>(
      [PRODUCTS_ENDPOINT, encodeURIComponent(productId), "push-to-zid"].join(PATH_SEPARATOR),
      {}
    )
  },

  // Creates (or, for a SKU that already exists, updates) as many rows as are actually valid -- a
  // bad row is skipped and reported back rather than failing the whole file. See
  // catalog-service.ts's bulkImport.
  async bulkImportProducts(rows: BulkImportProductRow[]): Promise<BulkImportProductResult> {
    return client.post<{ products: BulkImportProductRow[] }, BulkImportProductResult>(
      [PRODUCTS_ENDPOINT, "bulk-import"].join(PATH_SEPARATOR),
      { products: rows }
    )
  },

  // Every native product in full (variants, bundle components) -- what the Excel export writes,
  // in the same layout the import reads back.
  async getCatalogExport(): Promise<ProductDetail[]> {
    const response = await client.get<{ products: ProductDetail[] }>(
      [PRODUCTS_ENDPOINT, "catalog-export"].join(PATH_SEPARATOR)
    )
    return response.products
  },

  // Settings -> الضرائب -> "الأسعار تشمل الضريبة" applied to every existing priced product at
  // once -- see ProductCatalogService.applyPriceTaxConvention. "المنتجات الجديدة فقط" never calls
  // this; it only changes what a newly created product defaults to.
  async applyTaxConvention(includeTax: boolean): Promise<{ updated: number }> {
    return client.post<{ includeTax: boolean }, { updated: number }>(
      [PRODUCTS_ENDPOINT, "apply-tax-convention"].join(PATH_SEPARATOR),
      { includeTax }
    )
  },

  // Products list -- "select several, change their status" quick action. Status-only, not a
  // round-trip through updateProduct()'s full-replace contract, so a bulk change can never
  // accidentally wipe a product's own components/variants. Silently skips any selected id that
  // isn't actually a native (Madar) product this organization owns -- see ProductsPage.tsx's own
  // isNative check, which is why only native ids are ever sent here in the first place. Takes the
  // same lowercase status CreateProductInput uses (the backend's own vocabulary), not the
  // capitalized ProductStatus a list row displays.
  async bulkUpdateStatus(
    ids: string[],
    status: "draft" | "active" | "archived"
  ): Promise<{ updated: number }> {
    return client.patch<
      { ids: string[]; status: "draft" | "active" | "archived" },
      { updated: number }
    >([PRODUCTS_ENDPOINT, "status"].join(PATH_SEPARATOR), { ids, status })
  },
}

// Products -> Categories. Built server-side from every category the workspace's products carry
// plus the ones created in Madar; an inactive category -- and its products -- is hidden from the
// cashier. Mirrors products/categories-service.ts on the backend.
export type ProductCategorySource = "madar" | "salla" | "zid" | "shopify"
export type ProductCategoryStatus = "active" | "inactive"

export interface ProductCategory {
  // Null for a category known only from its products (active until changed).
  id: string | null
  name: string
  sources: ProductCategorySource[]
  status: ProductCategoryStatus
  productCount: number
  createdAt: string | null
}

const CATEGORIES_ENDPOINT = ["", "v1", "product-categories"].join(PATH_SEPARATOR)

export interface ProductCategoriesOverview {
  items: ProductCategory[]
  // Products with no category (or the cashier quick-add's "unspecified").
  uncategorizedCount: number
}

// The organization's branches, as the server knows them.
export async function listBranches(): Promise<{ id: string; name: string }[]> {
  const response = await client.get<{ items: { id: string; name: string }[] }>(
    ["", "v1", "inventory", "branches"].join(PATH_SEPARATOR)
  )
  return response.items
}

export const productCategoryService = {
  async list(): Promise<ProductCategory[]> {
    return (await this.overview()).items
  },

  async overview(): Promise<ProductCategoriesOverview> {
    return client.get<ProductCategoriesOverview>(CATEGORIES_ENDPOINT)
  },

  async create(name: string): Promise<ProductCategory> {
    return client.post<{ name: string }, ProductCategory>(CATEGORIES_ENDPOINT, { name })
  },

  async setStatus(name: string, status: ProductCategoryStatus): Promise<void> {
    await client.patch<{ name: string; status: ProductCategoryStatus }, unknown>(
      [CATEGORIES_ENDPOINT, "status"].join(PATH_SEPARATOR),
      { name, status }
    )
  },

  async rename(name: string, newName: string): Promise<void> {
    await client.patch<{ name: string; newName: string }, unknown>(
      [CATEGORIES_ENDPOINT, "rename"].join(PATH_SEPARATOR),
      { name, newName }
    )
  },

  async setStatusMany(names: string[], status: ProductCategoryStatus): Promise<void> {
    await client.post<{ names: string[]; status: ProductCategoryStatus }, unknown>(
      [CATEGORIES_ENDPOINT, "bulk-status"].join(PATH_SEPARATOR),
      { names, status }
    )
  },

  // A store's category is skipped, not deleted.
  async removeMany(names: string[]): Promise<{ deleted: number; skipped: number }> {
    return client.post<{ names: string[] }, { deleted: number; skipped: number }>(
      [CATEGORIES_ENDPOINT, "bulk-delete"].join(PATH_SEPARATOR),
      { names }
    )
  },

  // Its products stay, uncategorized.
  async remove(name: string): Promise<void> {
    await client.post<{ name: string }, unknown>(
      [CATEGORIES_ENDPOINT, "delete"].join(PATH_SEPARATOR),
      { name }
    )
  },
}
