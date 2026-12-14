import { spawn } from "node:child_process"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

// Makes a reel's video: a 10-second upright MP4 (1080×1920) from the layers Madar Admin drew in
// the browser (where the Arabic text is laid out correctly):
//   - background: the scene photo in its navy frame (JPEG), slowly zooming in the whole time
//   - hook: the headline (transparent PNG), fading in at the start
//   - lines: the two benefit lines (transparent PNG), fading in after 3 seconds
//   - end: the end card (opaque PNG), fading in over everything at 7 seconds
// Silent sound is added because some phones treat a video without a sound track oddly. The
// format follows Instagram's reels requirements: H.264, yuv420p, 30 fps, AAC 48 kHz, faststart.

export const REEL_WIDTH = 1080
export const REEL_HEIGHT = 1920
export const REEL_SECONDS = 10
const FPS = 30

export interface ReelLayers {
  background: Buffer
  hook: Buffer
  lines: Buffer
  end: Buffer
}

export type ReelRenderer = (layers: ReelLayers) => Promise<Buffer>

// The ffmpeg arguments for the layers saved in `dir` (background.jpg, hook.png, lines.png,
// end.png), writing `dir`/reel.mp4.
export function reelFfmpegArgs(dir: string): string[] {
  const frames = REEL_SECONDS * FPS
  const still = (name: string) => [
    "-loop",
    "1",
    "-framerate",
    String(FPS),
    "-t",
    String(REEL_SECONDS),
    "-i",
    join(dir, name),
  ]
  const filter = [
    // The background a little larger than the frame, then a slow zoom towards the centre.
    `[0:v]scale=${Math.round(REEL_WIDTH * 1.25)}:${Math.round(REEL_HEIGHT * 1.25)},` +
      `zoompan=z='min(zoom+0.0005,1.12)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'` +
      `:d=${frames}:s=${REEL_WIDTH}x${REEL_HEIGHT}:fps=${FPS},setsar=1[bg]`,
    `[1:v]format=rgba,fade=t=in:st=0.3:d=0.6:alpha=1[hook]`,
    `[2:v]format=rgba,fade=t=in:st=3:d=0.6:alpha=1[lines]`,
    `[3:v]format=rgba,fade=t=in:st=7:d=0.6:alpha=1[end]`,
    `[bg][hook]overlay=0:0:format=auto[v1]`,
    `[v1][lines]overlay=0:0:format=auto[v2]`,
    `[v2][end]overlay=0:0:format=auto,format=yuv420p[v]`,
  ].join(";")
  return [
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    // The background is one picture that zoompan turns into the whole clip's frames.
    "-i",
    join(dir, "background.jpg"),
    ...still("hook.png"),
    ...still("lines.png"),
    ...still("end.png"),
    "-f",
    "lavfi",
    "-t",
    String(REEL_SECONDS),
    "-i",
    "anullsrc=channel_layout=stereo:sample_rate=48000",
    "-filter_complex",
    filter,
    "-map",
    "[v]",
    "-map",
    "4:a",
    "-t",
    String(REEL_SECONDS),
    "-r",
    String(FPS),
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-profile:v",
    "high",
    "-pix_fmt",
    "yuv420p",
    "-g",
    String(FPS * 2),
    "-b:v",
    "6M",
    "-maxrate",
    "8M",
    "-bufsize",
    "16M",
    "-c:a",
    "aac",
    "-b:a",
    "128k",
    "-ar",
    "48000",
    "-movflags",
    "+faststart",
    join(dir, "reel.mp4"),
  ]
}

// Runs ffmpeg (on the server's PATH unless given) and returns the MP4. Refuses after `timeoutMs`.
export function ffmpegReelRenderer(
  options: { ffmpegPath?: string; timeoutMs?: number } = {}
): ReelRenderer {
  const binary = options.ffmpegPath ?? process.env.FFMPEG_PATH ?? "ffmpeg"
  const timeoutMs = options.timeoutMs ?? 4 * 60_000
  return async (layers) => {
    const dir = await mkdtemp(join(tmpdir(), "madar-reel-"))
    try {
      await Promise.all([
        writeFile(join(dir, "background.jpg"), layers.background),
        writeFile(join(dir, "hook.png"), layers.hook),
        writeFile(join(dir, "lines.png"), layers.lines),
        writeFile(join(dir, "end.png"), layers.end),
      ])
      await new Promise<void>((resolve, reject) => {
        const child = spawn(binary, reelFfmpegArgs(dir), { stdio: ["ignore", "ignore", "pipe"] })
        let stderr = ""
        child.stderr.on("data", (chunk: Buffer) => {
          stderr = (stderr + chunk.toString()).slice(-2000)
        })
        const timer = setTimeout(() => {
          child.kill("SIGKILL")
          reject(new Error("Making the video took too long."))
        }, timeoutMs)
        child.on("error", (error) => {
          clearTimeout(timer)
          reject(new Error(`ffmpeg could not start: ${error.message}`))
        })
        child.on("close", (code) => {
          clearTimeout(timer)
          if (code === 0) resolve()
          else reject(new Error(`ffmpeg failed (${code}): ${stderr.trim().slice(-400)}`))
        })
      })
      return await readFile(join(dir, "reel.mp4"))
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
}
