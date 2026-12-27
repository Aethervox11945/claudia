// How the app looks on this phone. The page runs this on its own before it draws
// anything (start.ts), so it stays small.

export const THEMES = [['system', 'Auto'], ['light', 'Light'], ['dark', 'Dark'], ['plum', 'Aethervox Plum'], ['oled', 'OLED']] as const
export const FONTS = [['serif', 'Serif'], ['sans', 'Sans'], ['mono', 'Mono']] as const
export const SIZES = [['small', 'Small'], ['normal', 'Normal'], ['large', 'Large'], ['huge', 'Largest']] as const
export type Look = { theme: (typeof THEMES)[number][0]; font: (typeof FONTS)[number][0]; size: (typeof SIZES)[number][0] }

export const SAVED = 'look'
const FIRST: Look = { theme: 'system', font: 'serif', size: 'normal' }
const COLORS = { light: '#FAF9F5', dark: '#262624', plum: '#201623', oled: '#000000' }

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
  // While the first screen shows, the bar at the top keeps its color (index.html).
  if (document.documentElement.classList.contains('starting')) return
  // Then it follows, whatever the phone itself is set to.
  document.querySelectorAll<HTMLMetaElement>('meta[name=theme-color]').forEach((meta, i) => (meta.content = COLORS[theme === 'system' ? (i === 0 ? 'light' : 'dark') : theme]))
  // iOS only looks again when something new is there, see #edge in style.css.
  const edge = document.getElementById('edge')
  const next = edge?.cloneNode() as HTMLElement | undefined
  next?.classList.remove('first')
  if (next) edge!.replaceWith(next)
}
