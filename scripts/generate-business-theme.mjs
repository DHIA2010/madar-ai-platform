// Madar Business shows many of Madar One's own pages (linked accounts, the connect steps,
// campaigns, settings) under its own look. Those pages paint Madar One's blue with fixed colour
// classes (bg-[#2563eb], text-[#1d4ed8]...), which the edition's colour tokens cannot reach. This
// script finds every such class in the source and writes one rule per class that repaints it in
// Madar Business's green while the edition is on (html.madar-business) -- same lightness, same
// strength, so each page keeps its own contrast and hierarchy.
//
//   node scripts/generate-business-theme.mjs      (rewrites src/app/madar-business-theme.css)
//
// Run it again after adding pages with new fixed blues.
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const ROOT = new URL("../src", import.meta.url).pathname

// One file per look. Madar Business's green; Madar Booking's violet (the Booking portal, see
// identity-platform/portals.ts).
const THEMES = [
  {
    name: "Madar Business's green while that edition is on",
    className: "madar-business",
    out: new URL("../src/app/madar-business-theme.css", import.meta.url).pathname,
    hue: 160,
    // Green reads far lighter than blue at the same lightness. The strong blues (buttons, links,
    // active text) come down to emerald's own depth so white on them, and they on white, still
    // read; the pale tints keep their lightness.
    light: (l) => (l > 0.72 ? l : Math.max(l * 0.6, 0.2)),
    strength: (s, l) => (l > 0.85 ? Math.min(s, 0.6) : Math.min(s, 0.86)),
  },
  {
    name: "Madar Booking's violet while that portal is on",
    className: "madar-booking",
    out: new URL("../src/app/madar-booking-theme.css", import.meta.url).pathname,
    hue: 262,
    // Violet sits as deep as blue: lightness and strength are kept.
    light: (l) => l,
    strength: (s) => Math.min(s, 0.9),
  },
]

function files(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      return name === "identity-platform" || name === "node_modules" ? [] : files(path)
    }
    return /\.(tsx|ts)$/.test(name) && !/\.test\./.test(name) ? [path] : []
  })
}

function toHsl(hex) {
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex.slice(0, 6)
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255)
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) return { h: 0, s: 0, l }
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  const h =
    max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return { h: h * 60, s, l }
}

// A blue of Madar One (blue or indigo; not a navy ink, not a grey, not a violet): repainted. Everything else
// stays.
function repaint(hex, theme) {
  const { h, s, l } = toHsl(hex)
  if (h < 205 || h > 250 || s < 0.35) return null
  // Dark navy text reads the same in both editions; so do the near-white slate greys.
  if (l < 0.22 && s < 0.75) return null
  if (l > 0.9 && s < 0.5) return null
  const light = theme.light(l)
  const strength = theme.strength(s, l)
  return `hsl(${theme.hue} ${Math.round(strength * 100)}% ${Math.round(light * 100)}%)`
}

const PROPERTY = {
  bg: ["background-color"],
  text: ["color"],
  border: ["border-color"],
  "border-s": ["border-inline-start-color"],
  "border-e": ["border-inline-end-color"],
  "border-t": ["border-top-color"],
  "border-b": ["border-bottom-color"],
  "border-l": ["border-left-color"],
  "border-r": ["border-right-color"],
  ring: ["--tw-ring-color"],
  outline: ["outline-color"],
  fill: ["fill"],
  stroke: ["stroke"],
  from: ["--tw-gradient-from"],
  to: ["--tw-gradient-to"],
  via: ["--tw-gradient-via"],
  accent: ["accent-color"],
  caret: ["caret-color"],
  decoration: ["text-decoration-color"],
  divide: ["border-color"],
}

// How a variant changes the selector of the element that carries the class.
const VARIANT = {
  hover: (s) => `${s}:hover`,
  focus: (s) => `${s}:focus`,
  "focus-visible": (s) => `${s}:focus-visible`,
  "focus-within": (s) => `${s}:focus-within`,
  active: (s) => `${s}:active`,
  disabled: (s) => `${s}:disabled`,
  "group-hover": (s) => `.group:hover ${s}`,
  "data-[state=checked]": (s) => `${s}[data-state="checked"]`,
  "data-[state=active]": (s) => `${s}[data-state="active"]`,
  "data-[state=on]": (s) => `${s}[data-state="on"]`,
  "data-[state=open]": (s) => `${s}[data-state="open"]`,
  "data-active": (s) => `${s}[data-active]`,
  "aria-selected": (s) => `${s}[aria-selected="true"]`,
  "aria-[current=page]": (s) => `${s}[aria-current="page"]`,
  placeholder: (s) => `${s}::placeholder`,
}

const TOKEN =
  /(?<![\w-])((?:[a-z-]+(?:\[[^\]\s"'`]+\])?:)*)([a-z]+(?:-[setblr])?)-\[#([0-9a-fA-F]{3,8})\](?:\/(\d{1,3}))?(?![\w-])/g

const sources = files(ROOT).map((file) => readFileSync(file, "utf8"))
for (const theme of THEMES) {
  const rules = new Map()
  for (const text of sources) {
    for (const match of text.matchAll(TOKEN)) {
      const [token, variants, utility, hex, alpha] = match
      const properties = PROPERTY[utility]
      const colour = repaint(hex, theme)
      if (!properties || !colour || rules.has(token)) continue
      const chain = variants ? variants.slice(0, -1).split(":") : []
      // A colour for dark mode only, or behind a variant this script does not know: left alone.
      if (chain.some((variant) => !(variant in VARIANT))) continue
      const escaped = token.replace(/"/g, '\\"')
      let selector = `[class~="${escaped}"]`
      for (const variant of chain) selector = VARIANT[variant](selector)
      const value = alpha ? `color-mix(in srgb, ${colour} ${alpha}%, transparent)` : colour
      rules.set(
        token,
        `.${theme.className} ${selector} {\n${properties.map((p) => `  ${p}: ${value};`).join("\n")}\n}`
      )
    }
  }

  const header = `/* Generated by scripts/generate-business-theme.mjs -- do not edit by hand.
   Madar One's fixed blues, repainted in ${theme.name}.
   ${rules.size} classes. */\n`
  writeFileSync(theme.out, `${header}\n${[...rules.values()].join("\n\n")}\n`)
  console.log(`${rules.size} classes -> ${theme.out}`)
}
