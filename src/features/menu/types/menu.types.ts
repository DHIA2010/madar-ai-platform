// The Electronic Menu app's shapes, as the server sends them (identity-platform/menu/service.ts).

export type OrderingMode = "view" | "madar" | "whatsapp"
export type OrderType = "dine_in" | "pickup"
export type OrderStatus =
  | "new"
  | "preparing"
  | "ready"
  // Handed to the customer, not yet paid.
  | "served"
  | "completed"
  | "rejected"
  | "cancelled"
export type MenuLanguage = "ar" | "en"

export interface MenuHours {
  // 0 = Sunday.
  day: number
  closed: boolean
  open: string
  close: string
}

export interface MenuSettings {
  slug: string | null
  published: boolean
  organizationName: string
  displayName: string | null
  displayNameEn: string | null
  tagline: string | null
  taglineEn: string | null
  logoUrl: string | null
  coverUrl: string | null
  accentColor: string
  theme: "light" | "dark"
  layout: "list" | "grid"
  defaultLanguage: MenuLanguage
  englishEnabled: boolean
  phone: string | null
  whatsapp: string | null
  address: string | null
  mapUrl: string | null
  instagram: string | null
  wifiName: string | null
  wifiPassword: string | null
  notice: string | null
  noticeEn: string | null
  hours: MenuHours[] | null
  orderingMode: OrderingMode
  dineInEnabled: boolean
  pickupEnabled: boolean
  acceptingOrders: boolean
  autoAccept: boolean
  callWaiterEnabled: boolean
  askTableCustomer: boolean
  showCalories: boolean
  prepMinutes: number | null
  // Whether an order can become a tax invoice (the business has the cashier).
  invoicing: boolean
}
export type MenuSettingsPatch = Partial<Omit<MenuSettings, "organizationName" | "invoicing">>

export interface OptionChoice {
  id: string
  name: string
  nameEn: string | null
  price: number
}
export interface OptionGroup {
  id: string
  name: string
  nameEn: string | null
  // single: a choice of one (a size). multi: any number of extras.
  type: "single" | "multi"
  required: boolean
  max: number | null
  choices: OptionChoice[]
}

export interface MenuItem {
  id: string
  sectionId: string
  productId: string | null
  name: string
  nameEn: string | null
  description: string | null
  descriptionEn: string | null
  price: number
  comparePrice: number | null
  imageUrl: string | null
  calories: number | null
  allergens: string[]
  tags: string[]
  optionGroups: OptionGroup[]
  isVisible: boolean
  isAvailable: boolean
  viewCount: number
}
export type MenuItemInput = Omit<MenuItem, "id" | "productId" | "viewCount">

export interface MenuSection {
  id: string
  name: string
  nameEn: string | null
  availableFrom: string | null
  availableTo: string | null
  isVisible: boolean
  items: MenuItem[]
}
export type MenuSectionInput = Omit<MenuSection, "id" | "items">

export interface MenuTable {
  id: string
  name: string
  area: string | null
  code: string
  isActive: boolean
}

export interface LinkableProduct {
  id: string
  name: string
  category: string | null
  price: number
  imageUrl: string | null
  onMenu: boolean
}

export interface OrderLineOption {
  group: string
  groupEn: string | null
  choice: string
  choiceEn: string | null
  price: number
}
export interface OrderLine {
  id: string
  name: string
  nameEn: string | null
  unitPrice: number
  quantity: number
  options: OrderLineOption[]
  note: string | null
}
export interface MenuOrder {
  id: string
  number: number
  day: string
  type: OrderType
  tableName: string | null
  customerName: string | null
  customerPhone: string | null
  customerId: string | null
  note: string | null
  language: MenuLanguage
  status: OrderStatus
  rejectReason: string | null
  total: number
  itemsCount: number
  invoiceId: string | null
  invoiceNumber: string | null
  rating: number | null
  feedback: string | null
  ratedAt: string | null
  createdAt: string
  acceptedAt: string | null
  readyAt: string | null
  servedAt: string | null
  closedAt: string | null
  items: OrderLine[]
}

export interface MenuRatings {
  count: number
  average: number | null
  // How many gave one star, two, ... five.
  stars: number[]
  withWords: number
  items: MenuOrder[]
}

export interface MenuCall {
  id: string
  tableName: string
  kind: "waiter" | "bill"
  createdAt: string
}

export interface MenuLive {
  acceptingOrders: boolean
  orderingMode: OrderingMode
  invoicing: boolean
  orders: MenuOrder[]
  calls: MenuCall[]
}

export interface MenuOverview {
  days: number
  today: string
  views: number
  viewsToday: number
  orders: number
  ordersToday: number
  revenue: number
  rating: number | null
  ratingsCount: number
  series: Array<{ day: string; views: number; orders: number }>
  topSold: Array<{ name: string; quantity: number; revenue: number }>
  topViewed: Array<{ name: string; views: number }>
  setup: {
    sections: number
    items: number
    itemsWithPictures: number
    tables: number
    hasLook: boolean
    slug: string | null
    published: boolean
    orderingMode: OrderingMode
  }
}

// ---- The customer's side ----

export type PublicItem = Omit<MenuItem, "productId" | "viewCount" | "isVisible">
export interface PublicSection {
  id: string
  name: string
  nameEn: string | null
  availableFrom: string | null
  availableTo: string | null
  availableNow: boolean
  items: PublicItem[]
}
export interface PublicMenu {
  slug: string | null
  name: string
  nameEn: string | null
  tagline: string | null
  taglineEn: string | null
  logoUrl: string | null
  coverUrl: string | null
  accentColor: string
  theme: "light" | "dark"
  layout: "list" | "grid"
  defaultLanguage: MenuLanguage
  englishEnabled: boolean
  phone: string | null
  whatsapp: string | null
  address: string | null
  mapUrl: string | null
  instagram: string | null
  wifiName: string | null
  wifiPassword: string | null
  notice: string | null
  noticeEn: string | null
  hours: MenuHours[] | null
  openNow: boolean | null
  showCalories: boolean
  ordering: {
    mode: OrderingMode
    dineIn: boolean
    pickup: boolean
    // Table orders are on, but this visit came without a table's code.
    scanToOrder: boolean
    accepting: boolean
    paused: boolean
    prepMinutes: number | null
    // A table order may offer the customer's name and mobile (never required).
    askCustomer: boolean
  }
  callWaiter: boolean
  table: { name: string; code: string } | null
  sections: PublicSection[]
}

export interface PublicOrder {
  token: string
  number: number
  type: OrderType
  tableName: string | null
  status: OrderStatus
  rejectReason: string | null
  total: number
  note: string | null
  rating: number | null
  createdAt: string
  prepMinutes: number | null
  items: OrderLine[]
}

export interface PublicOrderInput {
  type: OrderType
  tableCode: string | null
  customerName: string | null
  customerPhone: string | null
  note: string | null
  language: MenuLanguage
  items: Array<{
    itemId: string
    quantity: number
    note: string | null
    options: Array<{ groupId: string; choiceIds: string[] }>
  }>
}
