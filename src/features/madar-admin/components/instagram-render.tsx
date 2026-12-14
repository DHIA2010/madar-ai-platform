"use client"

import { toJpeg, toPng } from "html-to-image"
import {
  AudioSample,
  AudioSampleSource,
  BufferTarget,
  canEncodeAudio,
  canEncodeVideo,
  CanvasSource,
  Mp4OutputFormat,
  Output,
} from "mediabunny"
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

const REEL_SECONDS = 10
const REEL_FPS = 30

function base64ToBitmap(base64: string, type: string) {
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))
  return createImageBitmap(new Blob([bytes], { type }))
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const url = String(reader.result)
      resolve(url.slice(url.indexOf(",") + 1))
    }
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

// Makes a reel's 10-second upright MP4 (1080×1920, H.264, 30 fps) right here in the browser, with
// Chrome's own video encoder, so the server does no video work:
//   - the scene slowly zooms in the whole time
//   - the headline fades in at 0.3 s, the two lines at 3 s, the end card over everything at 7 s
// A silent AAC sound track is added where the browser can make one (some phones treat a video
// without sound oddly). Returns the MP4 and the cover JPEG, base64 without a "data:" prefix.
export async function renderReelVideo(post: Pick<AdminInstagramPost, "design">) {
  if (!(await canEncodeVideo("avc", { width: REEL_WIDTH, height: REEL_HEIGHT }))) {
    throw new Error("This browser can't make H.264 videos. Use a recent Chrome.")
  }
  const background = await renderReelLayer(post.design, "background", "jpeg")
  const [scene, hook, lines, end] = await Promise.all([
    base64ToBitmap(background, "image/jpeg"),
    base64ToBitmap(await renderReelLayer(post.design, "hook", "png"), "image/png"),
    base64ToBitmap(await renderReelLayer(post.design, "lines", "png"), "image/png"),
    base64ToBitmap(await renderReelLayer(post.design, "end", "png"), "image/png"),
  ])
  const cover = await renderReelLayer(post.design, "cover", "jpeg")

  const canvas = document.createElement("canvas")
  canvas.width = REEL_WIDTH
  canvas.height = REEL_HEIGHT
  const context = canvas.getContext("2d")
  if (!context) throw new Error("No canvas.")

  const output = new Output({
    format: new Mp4OutputFormat({ fastStart: "in-memory" }),
    target: new BufferTarget(),
  })
  const video = new CanvasSource(canvas, { codec: "avc", bitrate: 6_000_000, keyFrameInterval: 2 })
  output.addVideoTrack(video, { frameRate: REEL_FPS })
  const withSound = await canEncodeAudio("aac", { numberOfChannels: 2, sampleRate: 48_000 })
  const sound = withSound ? new AudioSampleSource({ codec: "aac", bitrate: 128_000 }) : null
  if (sound) output.addAudioTrack(sound)
  await output.start()

  const fadeIn = (time: number, start: number) => Math.min(1, Math.max(0, (time - start) / 0.6))
  for (let frame = 0; frame < REEL_SECONDS * REEL_FPS; frame += 1) {
    const time = frame / REEL_FPS
    // The scene from full size towards 112%, around the centre.
    const zoom = Math.min(1 + 0.0005 * frame, 1.12)
    const width = scene.width / zoom
    const height = scene.height / zoom
    context.globalAlpha = 1
    context.drawImage(
      scene,
      (scene.width - width) / 2,
      (scene.height - height) / 2,
      width,
      height,
      0,
      0,
      REEL_WIDTH,
      REEL_HEIGHT
    )
    for (const [layer, start] of [
      [hook, 0.3],
      [lines, 3],
      [end, 7],
    ] as const) {
      const alpha = fadeIn(time, start)
      if (alpha <= 0) continue
      context.globalAlpha = alpha
      context.drawImage(layer, 0, 0, REEL_WIDTH, REEL_HEIGHT)
    }
    await video.add(time, 1 / REEL_FPS)
  }
  if (sound) {
    for (let second = 0; second < REEL_SECONDS; second += 1) {
      const sample = new AudioSample({
        data: new Float32Array(48_000 * 2),
        format: "f32",
        numberOfChannels: 2,
        sampleRate: 48_000,
        timestamp: second,
      })
      await sound.add(sample)
      sample.close()
    }
  }
  await output.finalize()
  for (const bitmap of [scene, hook, lines, end]) bitmap.close()
  const buffer = (output.target as BufferTarget).buffer
  if (!buffer) throw new Error("The video came out empty.")
  return { video: await blobToBase64(new Blob([buffer], { type: "video/mp4" })), cover }
}
