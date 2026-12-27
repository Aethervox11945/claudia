import { buzz, isCalm, TIME } from './native'
import { applyLook } from './theme'

// The page starts with it, see index.html. The app loads behind it meanwhile.
const ENOUGH = 1600

export function endSplash() {
  const splash = document.getElementById('splash')
  if (!splash) return
  const leave = () => {
    applyLook()
    splash.classList.add('leaving')
    setTimeout(() => splash.remove(), isCalm() ? 0 : TIME)
  }
  // Nobody who tapped a notification wants to wait for it.
  if (location.hash.startsWith('#/chat/')) return leave()
  const began = performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? performance.now()
  const timer = setTimeout(leave, Math.max(0, began + (isCalm() ? 700 : ENOUGH) - performance.now()))
  // Phones let a page vibrate only once it has been touched, so this is the first chance.
  splash.addEventListener('click', () => (clearTimeout(timer), buzz('on'), leave()), { once: true })
}
