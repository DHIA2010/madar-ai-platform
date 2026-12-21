import type {
  BusinessDealRow,
  BusinessInvoiceRow,
  BusinessLeadRow,
  BusinessSubscriptionRow,
} from "./schemas"
import type { LeadPlatform } from "./sources"

// Sample leads, deals and invoices (origin "sample"), so a new organization sees every page
// working before its own data is in. Always the same set, spread over the last 45 days. When
// the ad account already has campaigns, the sample leads are named after them, so the spend
// beside them is the real one.

interface Source {
  platform: LeadPlatform
  name: string | null
  utmSource: string | null
  utmMedium: string | null
  clickIdType: string | null
  // The campaign's ad groups and ads, for the leads' utm_term / utm_content.
  ads?: Array<{ group: string; ad: string }>
  leads: number
  // Of 100 leads: how many get a deal, and of 100 deals how many are won / lost.
  dealRate: number
  winRate: number
  lossRate: number
  amount: number
}

const UTM_SOURCE: Partial<Record<LeadPlatform, string>> = {
  google_ads: "google",
  meta_ads: "facebook",
  snapchat_ads: "snapchat",
  tiktok_ads: "tiktok",
  chatgpt_ads: "chatgpt",
}
const CLICK_TYPE: Partial<Record<LeadPlatform, string>> = {
  google_ads: "google",
  meta_ads: "meta",
  snapchat_ads: "snapchat",
  tiktok_ads: "tiktok",
}

const DEFAULT_CAMPAIGNS: Array<{ platform: LeadPlatform; name: string }> = [
  { platform: "google_ads", name: "Search - ERP Software KSA" },
  { platform: "google_ads", name: "Search - Brand" },
  { platform: "meta_ads", name: "Lead Gen - Decision Makers Riyadh" },
  { platform: "snapchat_ads", name: "Snap - Product Demo" },
  { platform: "tiktok_ads", name: "TikTok - Founder Story" },
  { platform: "meta_ads", name: "Retargeting - Website Visitors" },
]

// How each campaign slot behaves: the first earns well, the last spends for little.
const SHAPES = [
  { leads: 14, dealRate: 50, winRate: 45, lossRate: 20, amount: 42_000 },
  { leads: 9, dealRate: 55, winRate: 60, lossRate: 15, amount: 28_000 },
  { leads: 16, dealRate: 30, winRate: 30, lossRate: 35, amount: 24_000 },
  { leads: 11, dealRate: 18, winRate: 25, lossRate: 40, amount: 18_000 },
  { leads: 8, dealRate: 12, winRate: 0, lossRate: 60, amount: 15_000 },
  { leads: 6, dealRate: 34, winRate: 50, lossRate: 20, amount: 31_000 },
]

const COMPANIES = [
  "شركة الأفق للمقاولات",
  "مجموعة النخبة الطبية",
  "مصنع الدرعية للبلاستيك",
  "شركة سما للخدمات اللوجستية",
  "مؤسسة رواد التقنية",
  "شركة البنيان العقارية",
  "مجموعة الواحة للأغذية",
  "شركة مسار للاستشارات",
  "مصانع الخليج للحديد",
  "شركة نماء للتعليم",
  "مؤسسة الريادة للتجارة",
  "شركة أركان للتطوير",
  "عيادات الصفوة",
  "شركة إمداد للتوريدات",
  "مجموعة جود القابضة",
  "شركة وتد للهندسة",
  "مؤسسة قمم للتسويق",
  "شركة ثبات للتأمين",
  "مصنع الرواسي للأثاث",
  "شركة بوابة السفر",
  "شركة مدى للطاقة",
  "مجموعة الأصيل للضيافة",
  "شركة تمكين للموارد البشرية",
  "مؤسسة لمسة للديكور",
  "شركة سحاب للحلول الرقمية",
  "شركة الميزان للمحاماة",
  "مصنع نقاء للمياه",
  "شركة جسور للنقل",
]

const PEOPLE = [
  "عبدالله القحطاني",
  "سارة العتيبي",
  "محمد الحربي",
  "نورة الدوسري",
  "فهد الشمري",
  "ريم الزهراني",
  "خالد المطيري",
  "هند الغامدي",
  "سلطان العنزي",
  "لمى السبيعي",
  "تركي البقمي",
  "منى الشهري",
]

const SAMPLE_PLANS: Array<[string, number, string]> = [
  ["الباقة الأساسية", 499, "Monthly"],
  ["الباقة الاحترافية", 1499, "Monthly"],
  ["باقة الشركات", 14990, "Yearly"],
]

const OWNERS = ["أحمد", "ليان", "ماجد"]

const DEFAULT_ADS = [
  { group: "Decision Makers 30-50", ad: "Video - Customer Story" },
  { group: "Decision Makers 30-50", ad: "Carousel - Features" },
  { group: "Lookalike - Customers", ad: "Static - Offer" },
]

export function sampleBook(
  today: Date,
  realCampaigns: Array<{
    platform: LeadPlatform
    name: string
    ads?: Array<{ group: string; ad: string }>
  }>
) {
  const campaigns: typeof realCampaigns =
    realCampaigns.length > 0 ? realCampaigns : DEFAULT_CAMPAIGNS
  const sources: Source[] = campaigns.slice(0, SHAPES.length).map((campaign, index) => ({
    platform: campaign.platform,
    name: campaign.name,
    utmSource: UTM_SOURCE[campaign.platform] ?? null,
    utmMedium: "cpc",
    clickIdType: CLICK_TYPE[campaign.platform] ?? null,
    ads: campaign.ads?.length ? campaign.ads : DEFAULT_ADS,
    ...SHAPES[index],
  }))
  sources.push(
    {
      platform: "organic",
      name: null,
      utmSource: "google",
      utmMedium: "organic",
      clickIdType: null,
      leads: 9,
      dealRate: 45,
      winRate: 50,
      lossRate: 20,
      amount: 26_000,
    },
    {
      platform: "email",
      name: "newsletter",
      utmSource: "newsletter",
      utmMedium: "email",
      clickIdType: null,
      leads: 4,
      dealRate: 50,
      winRate: 50,
      lossRate: 0,
      amount: 22_000,
    },
    {
      platform: "unknown",
      name: null,
      utmSource: null,
      utmMedium: null,
      clickIdType: null,
      leads: 7,
      dealRate: 28,
      winRate: 50,
      lossRate: 50,
      amount: 20_000,
    }
  )

  // The same "random" numbers every time.
  let seed = 20261219
  const next = (below: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return seed % below
  }
  const dayMs = 24 * 60 * 60 * 1000
  const at = (daysAgo: number, hour: number) =>
    new Date(
      Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate(), hour) -
        daysAgo * dayMs
    )

  const leads: BusinessLeadRow[] = []
  const deals: BusinessDealRow[] = []
  const invoices: BusinessInvoiceRow[] = []
  const subscriptions: BusinessSubscriptionRow[] = []
  // A won deal becomes a subscriber on one of three plans.
  const subscribe = (
    id: number,
    company: string,
    email: string,
    startedDaysAgo: number,
    fate: "active" | "cancelled" | "late"
  ) => {
    const [plan, amount, interval] = SAMPLE_PLANS[next(SAMPLE_PLANS.length)]
    const cancelledDaysAgo = Math.max(startedDaysAgo - 20 - next(120), 1)
    subscriptions.push({
      externalId: `sample-sub-${id}`,
      customer: company,
      email,
      phone: null,
      plan,
      amount: String(amount),
      interval,
      status: fate === "cancelled" ? "Cancelled" : fate === "late" ? "Past Due" : "Active",
      startedAt: at(startedDaysAgo, 11).toISOString(),
      renewsAt: null,
      cancelledAt: fate === "cancelled" ? at(cancelledDaysAgo, 15).toISOString() : null,
      cancelReason:
        fate === "cancelled" ? ["السعر", "لم يعد يحتاج الخدمة", "انتقل إلى منافس"][next(3)] : null,
    })
  }
  let number = 0
  for (const source of sources) {
    for (let i = 0; i < source.leads; i += 1) {
      number += 1
      const daysAgo = 1 + next(44)
      const company = COMPANIES[(number * 7 + next(3)) % COMPANIES.length]
      const person = PEOPLE[next(PEOPLE.length)]
      const leadId = `sample-lead-${number}`
      const hasDeal = next(100) < source.dealRate && daysAgo > 3
      const roll = next(100)
      const stage = !hasDeal
        ? null
        : roll < source.winRate && daysAgo > 8
          ? "won"
          : roll < source.winRate + source.lossRate && daysAgo > 6
            ? "lost"
            : "open"
      const untouched = next(100)
      // Earlier ads of a campaign get more of its leads.
      const creative = source.ads
        ? source.ads[Math.min(next(source.ads.length + 1), source.ads.length - 1)]
        : null
      leads.push({
        externalId: leadId,
        fullName: person,
        company,
        email: `lead${number}@sample.madar.test`,
        phone: `05${String(50000000 + number * 7919).slice(0, 8)}`,
        status: hasDeal
          ? stage === "won"
            ? "Converted"
            : "SQL"
          : untouched < 30
            ? "New"
            : untouched < 55
              ? "Contacted"
              : untouched < 72
                ? "MQL"
                : untouched < 87
                  ? "Not Qualified"
                  : "SQL",
        owner: OWNERS[next(OWNERS.length)],
        utmSource: source.utmSource,
        utmMedium: source.utmMedium,
        utmCampaign: source.name,
        utmContent: creative?.ad || null,
        utmTerm: creative?.group || null,
        clickId: source.clickIdType ? `sample-click-${number}` : null,
        clickIdType: source.clickIdType,
        landingPage: source.platform === "unknown" ? null : "/demo",
        referrer: null,
        notes: null,
        createdAt: at(daysAgo, 7 + next(10)).toISOString(),
        contactedAt: null as string | null,
      })
      // Contacted leads carry when: one person answers within hours, another the next day.
      const made = leads[leads.length - 1]
      if (made.status !== "New" && made.createdAt) {
        const pace = [2, 7, 26][Math.max(OWNERS.indexOf(made.owner ?? ""), 0)]
        const answered = new Date(made.createdAt).getTime() + (pace + next(pace)) * 60 * 60 * 1000
        made.contactedAt = new Date(Math.min(answered, Date.now())).toISOString()
      }
      if (!stage) continue
      const amount = Math.round((source.amount * (60 + next(90))) / 100 / 500) * 500
      const opened = Math.max(daysAgo - 1 - next(3), 1)
      const closed = Math.max(opened - 3 - next(6), 0)
      const dealId = `sample-deal-${number}`
      deals.push({
        externalId: dealId,
        title: `اشتراك سنوي - ${company}`,
        company,
        email: null,
        phone: null,
        leadExternalId: leadId,
        stage: stage === "won" ? "Closed Won" : stage === "lost" ? "Closed Lost" : "Proposal",
        amount: String(amount),
        owner: leads[leads.length - 1].owner,
        lostReason: stage === "lost" ? ["السعر", "اختار منافسًا", "تأجيل القرار"][next(3)] : null,
        openedAt: at(opened, 9).toISOString(),
        closedAt: stage === "open" ? null : at(closed, 12).toISOString(),
        customerExternalId: null,
      })
      if (stage !== "won") continue
      subscribe(number, company, `lead${number}@sample.madar.test`, closed, "active")
      const paid = next(100) < 65
      invoices.push({
        externalId: `sample-invoice-${number}`,
        number: `INV-${String(1000 + number)}`,
        customer: company,
        email: null,
        dealExternalId: dealId,
        amount: String(amount),
        status: paid ? "Paid" : closed > 14 ? "Overdue" : "Sent",
        issuedAt: at(closed, 13).toISOString(),
        paidAt: paid ? at(Math.max(closed - 2, 0), 10).toISOString() : null,
      })
    }
  }
  // Subscribers from the months before: each came as a lead from one of the same sources, so
  // the subscriptions page has a year behind it.
  for (let i = 0; i < 30; i += 1) {
    number += 1
    const source = sources[next(sources.length)]
    const daysAgo = 55 + next(290)
    const company = COMPANIES[(number * 5 + next(4)) % COMPANIES.length]
    const email = `lead${number}@sample.madar.test`
    leads.push({
      externalId: `sample-lead-${number}`,
      fullName: PEOPLE[next(PEOPLE.length)],
      company,
      email,
      phone: `05${String(50000000 + number * 7919).slice(0, 8)}`,
      status: "Converted",
      contactedAt: null,
      owner: OWNERS[next(OWNERS.length)],
      utmSource: source.utmSource,
      utmMedium: source.utmMedium,
      utmCampaign: source.name,
      utmContent: null,
      utmTerm: null,
      clickId: source.clickIdType ? `sample-click-${number}` : null,
      clickIdType: source.clickIdType,
      landingPage: source.platform === "unknown" ? null : "/demo",
      referrer: null,
      notes: null,
      createdAt: at(daysAgo, 9).toISOString(),
    })
    const roll = next(100)
    subscribe(
      number,
      company,
      email,
      daysAgo - 5,
      roll < 24 ? "cancelled" : roll < 32 ? "late" : "active"
    )
  }
  return { leads, deals, invoices, subscriptions }
}
