"use client"

import { useCallback, useEffect, useRef, useState } from "react"

// Loads something from the server and keeps the last answer on screen while a newer one is on
// its way (a changed filter does not blank the page).
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const latest = useRef(0)
  const loader = useRef(load)
  loader.current = load

  const reload = useCallback(async () => {
    const turn = ++latest.current
    setLoading(true)
    try {
      const result = await loader.current()
      if (turn !== latest.current) return
      setData(result)
      setError(false)
    } catch {
      if (turn !== latest.current) return
      setError(true)
    } finally {
      if (turn === latest.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    void reload()
    // The caller names what the load depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)

  return { data, loading, error, reload, setData }
}
