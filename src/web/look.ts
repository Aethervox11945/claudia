import { useState } from 'preact/hooks'

// How the app looks on this phone.

export const THEMES = [['system', 'Like the phone'], ['light', 'Light'], ['dark', 'Dark']] as const
export const FONTS = [['serif', 'Serif'], ['sans', 'Sans'], ['mono', 'Mono']] as const
export const SIZES = [['small', 'Small'], ['normal', 'Normal'], ['large', 'Large'], ['huge', 'Largest']] as const
export type Look = { theme: (typeof THEMES)[number][0]; font: (typeof FONTS)[number][0]; size: (typeof SIZES)[number][0] }

const SAVED = 'look'
const FIRST: Look = { theme: 'system', font: 'serif', size: 'normal' }
const COLORS = { light: '#FAF9F5', dark: '#262624' }

export function readLook(): Look {
  try {
    const saved = JSON.parse(localStorage.getItem(SAVED) ?? '{}')
    const pick = <T extends string>(all: readonly (readonly [T, string])[], value: unknown, or: T) => all.find(([v]) => v === value)?.[0] ?? or
    return { theme: pick(THEMES, saved.theme, FIRST.theme), font: pick(FONTS, saved.font, FIRST.font), size: pick(SIZES, saved.size, FIRST.size) }
  } catch {
    return FIRST
  }
}

export function applyLook({ theme, font, size } = readLook()) {
  const { dataset } = document.documentElement
  if (theme === 'system') delete dataset.theme
  else dataset.theme = theme
  Object.assign(dataset, { font, size })
  // The bar at the top follows, whatever the phone itself is set to.
  document.querySelectorAll<HTMLMetaElement>('meta[name=theme-color]').forEach((meta, i) => (meta.content = COLORS[theme === 'system' ? (i === 0 ? 'light' : 'dark') : theme]))
}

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
