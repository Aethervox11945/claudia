import { applyLook } from './theme'

// Before the first thing is drawn, or the wrong colors would flash up.
applyLook()
// The bars around the first screen have its color. endSplash gives them theirs.
document.querySelectorAll<HTMLMetaElement>('meta[name=theme-color]').forEach(meta => (meta.content = '#d06c48'))
// Android centers its own start screen between the edges of the glass, not
// between its bars. The first screen has to be in the very same place.
if (matchMedia('(display-mode: standalone)').matches) document.documentElement.style.setProperty('--bars', `${Math.min(80, Math.max(0, screen.height - innerHeight))}px`)
