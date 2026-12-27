import { isCalm } from './native'

// The page starts with it, see index.html. The app loads behind it meanwhile.
const ENOUGH = 1500

export function endSplash() {
  const splash = document.getElementById('splash')
  if (!splash) return
  const leave = () => {
    splash.classList.add('leaving')
    setTimeout(() => splash.remove(), isCalm() ? 0 : 320)
  }
  // Nobody who tapped a notification wants to wait for it.
  if (location.hash.startsWith('#/chat/')) return leave()
  const began = performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? performance.now()
  const timer = setTimeout(leave, Math.max(0, began + (isCalm() ? 700 : ENOUGH) - performance.now()))
  splash.addEventListener('click', () => (clearTimeout(timer), leave()), { once: true })
}
