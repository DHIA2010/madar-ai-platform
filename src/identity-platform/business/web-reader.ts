import { lookup } from "node:dns/promises"
import { isIP } from "node:net"

// Reads a company's website for the chat assistant: a page's words without its markup, and a
// short walk through the site's own pages (the policies, the questions, who they are) from the
// address the company gave. Nothing here runs a page's scripts, so a site drawn entirely in the
// browser gives little; a store's pages on Salla, Zid and Shopify are written on the server.

export interface FetchedPage {
  status: number
  contentType: string
  body: string
  // Where the page ended up after its redirects.
  url: string
}
export type PageFetcher = (url: string) => Promise<FetchedPage>

export interface ReadPage {
  url: string
  title: string
  text: string
}

const MAX_PAGE_BYTES = 1_500_000
const PAGE_TIMEOUT_MS = 12_000
const MAX_REDIRECTS = 4
// A page's words kept (a very long page is cut here).
const MAX_PAGE_CHARS = 30_000

export class WebReadError extends Error {
  constructor(
    readonly code: "BAD_ADDRESS" | "NOT_PUBLIC" | "UNREACHABLE" | "NOT_A_PAGE" | "EMPTY",
    message: string
  ) {
    super(message)
  }
}

// An address inside a private network, or the machine itself: never fetched, whatever name
// points at it.
function isPrivateAddress(ip: string): boolean {
  if (ip.includes(":")) {
    const plain = ip.toLowerCase()
    if (plain === "::1" || plain === "::") return true
    if (plain.startsWith("fc") || plain.startsWith("fd") || plain.startsWith("fe80")) return true
    const mapped = plain.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)
    return mapped ? isPrivateAddress(mapped[1]) : false
  }
  const parts = ip.split(".").map(Number)
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part))) return true
  const [a, b] = parts
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a >= 224
  )
}

// The address as a public web address, or a refusal. A name is resolved here and every address
// it points at must be public.
export async function publicUrl(raw: string): Promise<URL> {
  let url: URL
  try {
    url = new URL(/^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`)
  } catch {
    throw new WebReadError("BAD_ADDRESS", "Not a web address.")
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new WebReadError("BAD_ADDRESS", "Not a web address.")
  }
  if (url.port && url.port !== "80" && url.port !== "443") {
    throw new WebReadError("NOT_PUBLIC", "Only a site on the usual web ports is read.")
  }
  const host = url.hostname.replace(/^\[|\]$/g, "")
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new WebReadError("NOT_PUBLIC", "Not a public site.")
  }
  if (isIP(host)) {
    if (isPrivateAddress(host)) throw new WebReadError("NOT_PUBLIC", "Not a public site.")
    return url
  }
  let addresses: Array<{ address: string }>
  try {
    addresses = await lookup(host, { all: true })
  } catch {
    throw new WebReadError("UNREACHABLE", "The site's name was not found.")
  }
  if (addresses.length === 0 || addresses.some((entry) => isPrivateAddress(entry.address))) {
    throw new WebReadError("NOT_PUBLIC", "Not a public site.")
  }
  return url
}

// Fetches one page, following its redirects by hand so each hop is checked to be public.
export const fetchPage: PageFetcher = async (raw) => {
  let url = await publicUrl(raw)
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), PAGE_TIMEOUT_MS)
    let response: Response
    try {
      response = await fetch(url.toString(), {
        redirect: "manual",
        signal: controller.signal,
        headers: {
          "user-agent": "Mozilla/5.0 (compatible; StoreAssistantReader/1.0)",
          accept: "text/html,application/xhtml+xml,text/plain;q=0.8",
          "accept-language": "ar,en;q=0.8",
        },
      })
    } catch {
      clearTimeout(timer)
      throw new WebReadError("UNREACHABLE", "The site did not answer.")
    }
    if (response.status >= 300 && response.status < 400) {
      clearTimeout(timer)
      const next = response.headers.get("location")
      if (!next) throw new WebReadError("UNREACHABLE", "The site sent nowhere.")
      url = await publicUrl(new URL(next, url).toString())
      continue
    }
    const contentType = (response.headers.get("content-type") ?? "").toLowerCase()
    let body = ""
    try {
      const reader = response.body?.getReader()
      const chunks: Uint8Array[] = []
      let size = 0
      while (reader) {
        const { done, value } = await reader.read()
        if (done || !value) break
        chunks.push(value)
        size += value.byteLength
        if (size >= MAX_PAGE_BYTES) {
          await reader.cancel().catch(() => undefined)
          break
        }
      }
      body = Buffer.concat(chunks).toString("utf8")
    } catch {
      throw new WebReadError("UNREACHABLE", "The page could not be read.")
    } finally {
      clearTimeout(timer)
    }
    return { status: response.status, contentType, body, url: url.toString() }
  }
  throw new WebReadError("UNREACHABLE", "The site redirects too many times.")
}

const ENTITIES: Record<string, string> = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  laquo: "«",
  raquo: "»",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  copy: "©",
}
function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name.startsWith("#x") || name.startsWith("#X")) {
      const code = Number.parseInt(name.slice(2), 16)
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : ""
    }
    if (name.startsWith("#")) {
      const code = Number.parseInt(name.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : ""
    }
    return ENTITIES[name.toLowerCase()] ?? whole
  })
}

// A page's title, its words (headings kept as lines starting with "## "), and the addresses it
// links to.
export function htmlToText(
  html: string,
  base: string
): { title: string; text: string; links: string[] } {
  const title = decodeEntities(
    (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "").replace(/\s+/g, " ")
  ).trim()

  const links: string[] = []
  for (const match of html.matchAll(/<a\b[^>]*\bhref\s*=\s*("([^"]*)"|'([^']*)')/gi)) {
    const href = decodeEntities(match[2] ?? match[3] ?? "").trim()
    if (!href || href.startsWith("#") || /^(mailto|tel|javascript|whatsapp|sms):/i.test(href)) {
      continue
    }
    try {
      const url = new URL(href, base)
      url.hash = ""
      links.push(url.toString())
    } catch {
      // Not an address.
    }
  }

  const text = decodeEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(
        /<(script|style|noscript|svg|iframe|template|head|select|button)\b[\s\S]*?<\/\1>/gi,
        " "
      )
      .replace(/<h[1-4]\b[^>]*>/gi, "\n## ")
      .replace(/<\/h[1-4]>/gi, "\n")
      .replace(/<(td|th)\b[^>]*>/gi, " | ")
      .replace(
        /<(br|\/p|\/div|\/li|\/tr|\/section|\/article|\/header|\/footer|\/ul|\/ol|\/table|\/dd|\/dt)\b[^>]*>/gi,
        "\n"
      )
      .replace(/<li\b[^>]*>/gi, "\n- ")
      .replace(/<[^>]+>/g, " ")
  )
    .split("\n")
    .map((line) =>
      line
        .replace(/[ \t ‏‎]+/g, " ")
        .replace(/^\s*\|\s*/, "")
        .trim()
    )
    .filter((line) => line.replace(/^(##|-)\s*/, "").length > 1)
    .join("\n")
    .slice(0, MAX_PAGE_CHARS)

  return { title, text, links }
}

// Pages worth reading first: where a store writes what customers ask about.
const WANTED = [
  "polic",
  "faq",
  "about",
  "shipping",
  "delivery",
  "return",
  "refund",
  "exchange",
  "contact",
  "terms",
  "privacy",
  "warranty",
  "payment",
  "help",
  "support",
  "branch",
  "سياس",
  "شحن",
  "توصيل",
  "استرجاع",
  "استبدال",
  "ارجاع",
  "إرجاع",
  "ضمان",
  "من-نحن",
  "من_نحن",
  "عن",
  "تواصل",
  "اتصل",
  "الاسئل",
  "الأسئل",
  "شروط",
  "خصوص",
  "دفع",
  "فروع",
  "/pages/",
  "/page/",
]
// Pages never read: they hold nothing to answer from, or belong to one visitor.
const SKIPPED =
  /(\/cart|\/checkout|\/login|\/logout|\/register|\/signin|\/signup|\/account|\/wishlist|\/compare|\/search|\/auth|\/customer|\/orders?\/|[?&](page|sort|filter|q|variant|ref|utm_[a-z]+)=|\.(jpe?g|png|gif|webp|svg|ico|css|js|json|xml|pdf|zip|mp4|woff2?)(\?|$))/i

function linkRank(url: string): number {
  let decoded = url
  try {
    decoded = decodeURIComponent(url)
  } catch {
    // Kept as written.
  }
  const lower = decoded.toLowerCase()
  return WANTED.some((word) => lower.includes(word)) ? 0 : 1
}

const sameSite = (a: string, b: string) => a.replace(/^www\./, "") === b.replace(/^www\./, "")

// Reads the address given and then the site's own pages it links to, the policy and question
// pages first, up to `maxPages`. Lines that repeat on most pages (the menu, the footer) are kept
// once, in a section of their own: a footer often holds the phone and the address.
export async function readWebsite(
  address: string,
  options: { maxPages: number; fetcher?: PageFetcher }
): Promise<ReadPage[]> {
  const fetcher = options.fetcher ?? fetchPage
  // The address is checked to be a public one by whatever fetches it (fetchPage, every hop).
  let start: URL
  try {
    start = new URL(
      /^https?:\/\//i.test(address.trim()) ? address.trim() : `https://${address.trim()}`
    )
  } catch {
    throw new WebReadError("BAD_ADDRESS", "Not a web address.")
  }
  const first = await fetcher(start.toString())
  if (first.status >= 400) {
    throw new WebReadError("UNREACHABLE", `The site answered ${first.status}.`)
  }
  if (!/html|text\/plain/.test(first.contentType)) {
    throw new WebReadError("NOT_A_PAGE", "The address is not a web page.")
  }
  const host = new URL(first.url).hostname
  const seen = new Set<string>()
  const key = (url: string) => {
    const parsed = new URL(url)
    return `${parsed.hostname.replace(/^www\./, "")}${parsed.pathname.replace(/\/+$/, "")}${parsed.search}`
  }
  seen.add(key(first.url))
  seen.add(key(start.toString()))

  const pages: ReadPage[] = []
  const queue: string[] = []
  const take = (page: FetchedPage) => {
    const read = htmlToText(page.body, page.url)
    if (read.text.length > 40) {
      pages.push({ url: page.url, title: read.title || page.url, text: read.text })
    }
    for (const link of read.links) {
      let parsed: URL
      try {
        parsed = new URL(link)
      } catch {
        continue
      }
      if (!sameSite(parsed.hostname, host) || SKIPPED.test(link)) continue
      const id = key(link)
      if (seen.has(id)) continue
      seen.add(id)
      queue.push(link)
    }
    queue.sort((a, b) => linkRank(a) - linkRank(b))
  }
  take(first)

  while (pages.length < options.maxPages && queue.length > 0) {
    const next = queue.shift() as string
    try {
      const page = await fetcher(next)
      if (page.status >= 400 || !/html|text\/plain/.test(page.contentType)) continue
      if (!sameSite(new URL(page.url).hostname, host)) continue
      take(page)
    } catch {
      // One page that will not open does not stop the rest.
    }
  }
  if (pages.length === 0) throw new WebReadError("EMPTY", "Nothing readable was found on the site.")

  if (pages.length >= 4) {
    const counts = new Map<string, number>()
    for (const page of pages) {
      for (const line of new Set(page.text.split("\n"))) {
        counts.set(line, (counts.get(line) ?? 0) + 1)
      }
    }
    const repeated = new Set(
      [...counts.entries()]
        .filter(([, count]) => count >= Math.ceil(pages.length * 0.6))
        .map(([line]) => line)
    )
    if (repeated.size > 0) {
      const shared = pages[0].text.split("\n").filter((line) => repeated.has(line))
      for (const page of pages) {
        page.text = page.text
          .split("\n")
          .filter((line) => !repeated.has(line))
          .join("\n")
      }
      // A page that was mostly menu still keeps the line or two of its own.
      const kept = pages.filter((page) => page.text.trim().length > 15)
      pages.length = 0
      pages.push(...kept)
      if (shared.join("\n").trim().length > 20) {
        pages.push({
          url: first.url,
          title: "ما يتكرر في صفحات الموقع (القائمة والتذييل)",
          text: shared.join("\n"),
        })
      }
    }
  }
  return pages
}
