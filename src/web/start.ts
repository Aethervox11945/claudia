import { applyLook } from './theme'

// Before the first thing is drawn, or the wrong colors would flash up.
applyLook()
// The first screen begins in Android's color and turns into the theme's. The bars
// around it take the color it has right then, or they would change at another time.
const bars = document.querySelectorAll<HTMLMetaElement>('meta[name=theme-color]')
bars.forEach(meta => (meta.content = '#d06c48'))
const follow = setInterval(() => {
  const splash = document.getElementById('splash')
  if (!splash && document.readyState === 'loading') return
  const isOver = !splash || splash.classList.contains('leaving') || splash.getAnimations().every(a => a.playState === 'finished')
  if (!isOver) return bars.forEach(meta => (meta.content = getComputedStyle(splash).backgroundColor))
  clearInterval(follow)
  applyLook()
}, 32)
// Android centers its own start screen between the edges of the glass, not
// between its bars. The first screen has to be in the very same place.
const measure = () => document.documentElement.style.setProperty('--bars', `${Math.min(80, Math.max(0, screen.height - innerHeight))}px`)
if (matchMedia('(display-mode: standalone)').matches) {
  measure()
  // A moment later the page may reach behind the bar at the bottom.
  addEventListener('resize', measure)
}
