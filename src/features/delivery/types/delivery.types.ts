// The add-on «التوصيل والطلب أونلاين» (the backend's delivery/service.ts).

export type DeliveryOrderType = "delivery" | "pickup"
export type DeliveryStatus =
  | "new"
  | "preparing"
  | "ready"
  | "out"
  | "completed"
  | "rejected"
  | "cancelled"

export interface DeliverySettings {
  slug: string
  published: boolean
  organizationName: string
  displayName: string | null
  tagline: string | null
  logoUrl: string | null
  accentColor: string
  phone: string | null
  whatsapp: string | null
  notice: string | null
  acceptingOrders: boolean
  deliveryEnabled: boolean
  pickupEnabled: boolean
  deliveryFee: number
  freeDeliveryFrom: number | null
  minOrder: number
  deliveryTimeNote: string | null
  showStock: boolean
  hideSoldOut: boolean
  workspaceIds: string[]
  hiddenProducts: string[]
  hiddenCategories: string[]
  invoicing: boolean
  branches: Array<{ id: string; name: string }>
}
export type DeliverySettingsPatch = Partial<
  Omit<DeliverySettings, "organizationName" | "invoicing" | "branches">
>

export interface ShopProduct {
  id: string
  name: string
  category: string | null
  description: string | null
  imageUrl: string | null
  // VAT included.
  price: number
  unit: string | null
  // Sold by weight: quantities go in quarters.
  weighted: boolean
  // What can still be ordered (null: no limit).
  available: number | null
}
export interface OwnShopProduct extends ShopProduct {
  hidden: boolean
}

export interface DeliveryLine {
  id: string
  productId: string | null
  name: string
  unit: string | null
  imageUrl: string | null
  unitPrice: number
  quantity: number
}

export interface DeliveryOrder {
  id: string
  number: number
  branchId: string
  branchName: string | null
  type: DeliveryOrderType
  status: DeliveryStatus
  customerName: string
  customerPhone: string
  customerId: string | null
  latitude: number | null
  longitude: number | null
  address: string | null
  note: string | null
  payWith: "cash" | "card"
  subtotal: number
  deliveryFee: number
  total: number
  itemsCount: number
  driverName: string | null
  rejectReason: string | null
  invoiceId: string | null
  invoiceNumber: string | null
  createdAt: string
  acceptedAt: string | null
  readyAt: string | null
  outAt: string | null
  closedAt: string | null
  items: DeliveryLine[]
}

export interface DeliveryLive {
  acceptingOrders: boolean
  published: boolean
  slug: string
  invoicing: boolean
  orders: DeliveryOrder[]
}

export interface DeliveryAlerts {
  orders: Array<{
    id: string
    number: number
    customer: string
    type: DeliveryOrderType
    total: number
  }>
}

export interface DeliveryOverview {
  views: number
  ordersToday: number
  orders: number
  completed: number
  rejected: number
  value: number
  deliveries: number
  pickups: number
}

// ---- the customer's side ----

export interface PublicShop {
  shop: {
    name: string
    tagline: string | null
    logoUrl: string | null
    accentColor: string
    phone: string | null
    whatsapp: string | null
    notice: string | null
    acceptingOrders: boolean
    deliveryEnabled: boolean
    pickupEnabled: boolean
    deliveryFee: number
    freeDeliveryFrom: number | null
    minOrder: number
    deliveryTimeNote: string | null
    showStock: boolean
  }
  branches: Array<{ id: string; name: string }>
  branchId: string
  categories: string[]
  products: ShopProduct[]
}

export interface PublicShopOrderInput {
  branchId: string | null
  type: DeliveryOrderType
  customerName: string
  customerPhone: string
  latitude: number | null
  longitude: number | null
  address: string | null
  note: string | null
  payWith: "cash" | "card"
  accountToken?: string | null
  items: Array<{ productId: string; quantity: number }>
}

export interface PublicShopOrder {
  token: string
  // Handed back with a new order: the secret of the customer's account in this browser.
  accountToken?: string | null
  shop: {
    name: string
    phone: string | null
    whatsapp: string | null
    accentColor: string
    deliveryTimeNote: string | null
  }
  order: {
    number: number
    type: DeliveryOrderType
    status: DeliveryStatus
    branchName: string | null
    customerName: string
    address: string | null
    payWith: "cash" | "card"
    subtotal: number
    deliveryFee: number
    total: number
    rejectReason: string | null
    driverName: string | null
    createdAt: string
    items: DeliveryLine[]
  }
}

// The customer's own account on a shop's page: who they are there, where their orders go, and
// their orders, newest first.
export interface PublicAccountOrder {
  token: string
  number: number
  type: DeliveryOrderType
  status: DeliveryStatus
  branchId: string
  total: number
  createdAt: string
  items: DeliveryLine[]
}
export interface PublicAccount {
  profile: {
    name: string
    phone: string
    // The mobile was proved with a code: every order made for it is listed, from any device.
    verified: boolean
    address: string | null
    latitude: number | null
    longitude: number | null
  }
  orders: PublicAccountOrder[]
  signInOffered: boolean
}
export interface PublicAccountPatch {
  accountToken: string
  name: string
  address: string | null
  latitude: number | null
  longitude: number | null
}
