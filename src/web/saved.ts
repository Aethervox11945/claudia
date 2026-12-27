import { useEffect, useState } from 'preact/hooks'

// A choice kept on this phone. Every part of the screen that uses it follows.
export function saved<T>(name: string, read: (raw: unknown) => T, write: (value: T) => unknown = value => value) {
  const watchers = new Set<(value: T) => void>()
  let value: T | undefined
  const get = (): T => {
    if (value !== undefined) return value
    let raw: unknown
    try {
      raw = JSON.parse(localStorage.getItem(name) ?? 'null')
    } catch {
      // Blocked or damaged: as if nothing was chosen.
    }
    return (value = read(raw))
  }
  const set = (next: T) => {
    value = next
    try {
      localStorage.setItem(name, JSON.stringify(write(next)))
    } catch {
      // Full or blocked: it holds until the app closes.
    }
    for (const watcher of watchers) watcher(next)
  }
  const use = () => {
    const [now, setNow] = useState(get)
    useEffect(() => {
      const watcher = (next: T) => setNow(() => next)
      watchers.add(watcher)
      return () => void watchers.delete(watcher)
    }, [])
    return now
  }

  return { get, set, use }
}

export const ids = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter(id => typeof id === 'string') : [])
