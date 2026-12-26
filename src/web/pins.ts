import { useEffect, useState } from 'preact/hooks'

// Chats kept at the top, on this phone.
const SAVED = 'pins'
const watchers = new Set<(pins: string[]) => void>()

function read(): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(SAVED) ?? '')
    return Array.isArray(saved) ? saved.filter(id => typeof id === 'string') : []
  } catch {
    return []
  }
}

export function togglePin(id: string) {
  const pins = read()
  const next = pins.includes(id) ? pins.filter(p => p !== id) : [id, ...pins]
  try {
    localStorage.setItem(SAVED, JSON.stringify(next))
  } catch {
    // Full or blocked: it holds until the app closes.
  }
  for (const watcher of watchers) watcher(next)
}

export function usePins() {
  const [pins, setPins] = useState(read)
  useEffect(() => {
    watchers.add(setPins)
    return () => void watchers.delete(setPins)
  }, [])

  return pins
}
