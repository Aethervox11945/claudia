import { applyLook } from './theme'

// Before the first thing is drawn, or the wrong colors would flash up.
applyLook()
// Only Safari knows this. See #edge in style.css.
if ('standalone' in navigator) document.documentElement.classList.add('ios')
// The phone went from light to dark, or back.
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyLook())
// Android centers its own start screen between the edges of the glass, not
// between its bars. The first screen has to be in the very same place.
const measure = () => document.documentElement.style.setProperty('--bars', `${Math.min(80, Math.max(0, screen.height - innerHeight))}px`)
if (matchMedia('(display-mode: standalone)').matches) {
  measure()
  // A moment later the page may reach behind the bar at the bottom.
  addEventListener('resize', measure)
}
