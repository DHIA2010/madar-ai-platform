// The menu's sounds, made on the spot (no sound file to load): the staff board's ring for a new
// order, and the customer's phone telling them their order moved on.

export type Chime = "order" | "preparing" | "ready" | "sorry"

// [seconds from the start, frequency] for each tone.
const TONES: Record<Chime, Array<[number, number]>> = {
  order: [
    [0, 880],
    [0.18, 1174],
  ],
  preparing: [
    [0, 660],
    [0.16, 880],
  ],
  ready: [
    [0, 784],
    [0.16, 988],
    [0.32, 1318],
    [0.62, 784],
    [0.78, 988],
    [0.94, 1318],
  ],
  sorry: [
    [0, 520],
    [0.22, 392],
  ],
}

export function chime(context: AudioContext, kind: Chime = "order") {
  const now = context.currentTime
  for (const [offset, frequency] of TONES[kind]) {
    const oscillator = context.createOscillator()
    const gain = context.createGain()
    oscillator.type = "sine"
    oscillator.frequency.value = frequency
    gain.gain.setValueAtTime(0.0001, now + offset)
    gain.gain.exponentialRampToValueAtTime(0.35, now + offset + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.32)
    oscillator.connect(gain).connect(context.destination)
    oscillator.start(now + offset)
    oscillator.stop(now + offset + 0.34)
  }
}

// A browser lets a page make sound only after the person has touched it. This keeps one sound
// channel and wakes it on every touch, so a sound asked for later can play.
export function soundChannel() {
  let context: AudioContext | null = null
  const wake = () => {
    try {
      context ??= new AudioContext()
      if (context.state !== "running") void context.resume().catch(() => undefined)
    } catch {
      // No sound on this device.
    }
  }
  return {
    wake,
    // Whether a sound would be heard right now.
    awake: () => context?.state === "running",
    play: (kind: Chime) => {
      wake()
      if (context) chime(context, kind)
    },
    close: () => {
      void context?.close().catch(() => undefined)
      context = null
    },
  }
}
