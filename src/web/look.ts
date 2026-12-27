import { useState } from 'preact/hooks'
import { applyLook, readLook, SAVED } from './theme'
import type { Look } from './theme'

export function useLook() {
  const [look, setLook] = useState(readLook)
  const change = (part: Partial<Look>) => {
    const next = { ...look, ...part }
    setLook(next)
    applyLook(next)
    try {
      localStorage.setItem(SAVED, JSON.stringify(next))
    } catch {
      // It holds until the app closes.
    }
  }

  return [look, change] as const
}
