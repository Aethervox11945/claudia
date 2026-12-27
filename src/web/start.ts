import { applyLook } from './theme'

// Before the first thing is drawn, or the wrong colors would flash up.
applyLook()
// Only iOS knows this. There the page reaches behind the clock, see style.css.
if ((navigator as { standalone?: boolean }).standalone) document.documentElement.classList.add('ios')
// Android centers its own start screen between the edges of the glass, not
// between its bars. The first screen has to be in the very same place.
const measure = () => document.documentElement.style.setProperty('--bars', `${Math.min(80, Math.max(0, screen.height - innerHeight))}px`)
if (matchMedia('(display-mode: standalone)').matches) {
  measure()
  // A moment later the page may reach behind the bar at the bottom.
  addEventListener('resize', measure)
}
