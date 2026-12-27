import { applyLook } from './theme'

// Before the first thing is drawn, or the wrong colors would flash up.
applyLook()
// The first screen has Android's color, and so do the bars around it until it is gone.
document.querySelectorAll<HTMLMetaElement>('meta[name=theme-color]').forEach(meta => (meta.content = '#d06c48'))
// Android centers its own start screen between the edges of the glass, not
// between its bars. The first screen has to be in the very same place.
const measure = () => document.documentElement.style.setProperty('--bars', `${Math.min(80, Math.max(0, screen.height - innerHeight))}px`)
if (matchMedia('(display-mode: standalone)').matches) {
  measure()
  // A moment later the page may reach behind the bar at the bottom.
  addEventListener('resize', measure)
}
