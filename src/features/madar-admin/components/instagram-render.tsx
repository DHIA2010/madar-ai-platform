"use client"

import { toJpeg, toPng } from "html-to-image"
import { createRoot } from "react-dom/client"

import type { AdminInstagramPost } from "../services/instagram-admin.service"
import {
  InstagramPostArt,
  InstagramReelLayer,
  POST_SIZE,
  REEL_HEIGHT,
  REEL_WIDTH,
  type ReelLayer,
} from "./instagram-templates"

// Turns a post's design into the 1080×1080 JPEG Instagram gets (Instagram only takes JPEG). It
// runs in the reviewer's browser, which draws the Arabic text and the design exactly as shown.

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve(null)))

async function imagesReady(root: HTMLElement) {
  await Promise.all(
    [...root.querySelectorAll("img")].map((image) =>
      image.complete
        ? Promise.resolve()
        : new Promise((resolve) => {
            image.onload = resolve
            image.onerror = resolve
          })
    )
  )
}

// Base64 of the JPEG (no "data:" prefix).
export async function renderPostJpeg(
  post: Pick<AdminInstagramPost, "template" | "design">
): Promise<string> {
  const host = document.createElement("div")
  host.style.cssText = `position:fixed;left:-20000px;top:0;width:${POST_SIZE}px;height:${POST_SIZE}px;pointer-events:none;`
  document.body.appendChild(host)
  const root = createRoot(host)
  try {
    root.render(<InstagramPostArt template={post.template} design={post.design} />)
    await nextFrame()
    await nextFrame()
    await document.fonts.ready
    await imagesReady(host)
    const node = host.firstElementChild as HTMLElement
    const options = {
      width: POST_SIZE,
      height: POST_SIZE,
      pixelRatio: 1,
      quality: 0.93,
      backgroundColor: "#ffffff",
      cacheBust: true,
    }
    // The first pass warms html-to-image's font and image cache; the second is the real one.
    await toJpeg(node, options)
    const dataUrl = await toJpeg(node, options)
    return dataUrl.slice(dataUrl.indexOf(",") + 1)
  } finally {
    root.unmount()
    host.remove()
  }
}

// One reel layer at full size (1080×1920): a JPEG for the opaque ones, a transparent PNG for the
// hook and the lines (they're laid over the zooming scene). Base64, no "data:" prefix.
async function renderReelLayer(
  design: AdminInstagramPost["design"],
  layer: ReelLayer,
  type: "jpeg" | "png"
): Promise<string> {
  const host = document.createElement("div")
  host.style.cssText = `position:fixed;left:-20000px;top:0;width:${REEL_WIDTH}px;height:${REEL_HEIGHT}px;pointer-events:none;`
  document.body.appendChild(host)
  const root = createRoot(host)
  try {
    root.render(<InstagramReelLayer design={design} layer={layer} />)
    await nextFrame()
    await nextFrame()
    await document.fonts.ready
    await imagesReady(host)
    const node = host.firstElementChild as HTMLElement
    const options = {
      width: REEL_WIDTH,
      height: REEL_HEIGHT,
      pixelRatio: 1,
      cacheBust: true,
      ...(type === "jpeg" ? { quality: 0.92, backgroundColor: "#0b1738" } : {}),
    }
    const draw = type === "jpeg" ? toJpeg : toPng
    await draw(node, options)
    const dataUrl = await draw(node, options)
    return dataUrl.slice(dataUrl.indexOf(",") + 1)
  } finally {
    root.unmount()
    host.remove()
  }
}

// Everything the server needs to make a reel's video, plus its cover.
export async function renderReelLayers(post: Pick<AdminInstagramPost, "design">) {
  return {
    background: await renderReelLayer(post.design, "background", "jpeg"),
    hook: await renderReelLayer(post.design, "hook", "png"),
    lines: await renderReelLayer(post.design, "lines", "png"),
    end: await renderReelLayer(post.design, "end", "png"),
    cover: await renderReelLayer(post.design, "cover", "jpeg"),
  }
}
