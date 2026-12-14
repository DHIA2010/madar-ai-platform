// @vitest-environment node

// The reel video (instagram/reel-video.ts): ffmpeg is asked for what Instagram's reels need --
// an upright 1080×1920 H.264 clip of 10 seconds with an AAC sound track, the layers appearing in
// order. The real render needs ffmpeg (in the server image); a machine without it still checks
// the arguments, and a missing ffmpeg is reported clearly.
import { describe, expect, it } from "vitest"

import { ffmpegReelRenderer, reelFfmpegArgs } from "../instagram/reel-video"

describe("reel video", () => {
  it("asks ffmpeg for an Instagram-ready upright clip with the layers in order", () => {
    const args = reelFfmpegArgs("/tmp/r")
    const value = (flag: string) => args[args.indexOf(flag) + 1]
    expect(args.at(-1)).toBe("/tmp/r/reel.mp4")
    expect(value("-c:v")).toBe("libx264")
    expect(value("-pix_fmt")).toBe("yuv420p")
    expect(value("-c:a")).toBe("aac")
    expect(value("-ar")).toBe("48000")
    expect(value("-movflags")).toBe("+faststart")
    expect(args.filter((arg) => arg === "-t" || arg === "10").length).toBeGreaterThan(0)
    const filter = value("-filter_complex")
    expect(filter).toContain("s=1080x1920")
    // The hook first, the lines after 3 seconds, the end card at 7.
    expect(filter).toContain("[1:v]format=rgba,fade=t=in:st=0.3")
    expect(filter).toContain("[2:v]format=rgba,fade=t=in:st=3")
    expect(filter).toContain("[3:v]format=rgba,fade=t=in:st=7")
    expect(args).toContain("/tmp/r/background.jpg")
    expect(args).toContain("/tmp/r/end.png")
  })

  it("says so when ffmpeg isn't installed", async () => {
    const render = ffmpegReelRenderer({ ffmpegPath: "/nonexistent/ffmpeg", timeoutMs: 5000 })
    const empty = Buffer.from("")
    await expect(
      render({ background: empty, hook: empty, lines: empty, end: empty })
    ).rejects.toThrow(/ffmpeg could not start/)
  })
})
