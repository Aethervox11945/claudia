// Shows notifications, and keeps the app's own files on the phone so that it
// opens without waiting for the PC. Chats are never kept.
// The build puts a new name here whenever anything has changed.
const KEPT = 'app-<!--version-->'
// The chats of notifications, for the page to mark. See unread.ts.
const INBOX = 'unread'
const FILES = ['/', '/start.js', '/style.css', '/app.js']

// All of one version or none: a file that is missing leaves the older one in place.
addEventListener('install', e => e.waitUntil(caches.open(KEPT).then(kept => kept.addAll(FILES.map(file => new Request(file, { cache: 'reload' })))).then(() => skipWaiting())))
addEventListener('activate', e => e.waitUntil(caches.keys().then(names => Promise.all(names.filter(name => name !== KEPT && name !== INBOX).map(name => caches.delete(name)))).then(() => clients.claim())))

addEventListener('fetch', e => {
  const { origin, pathname } = new URL(e.request.url)
  if (e.request.method !== 'GET' || origin !== location.origin || !FILES.includes(pathname)) return
  e.respondWith(caches.open(KEPT).then(kept => kept.match(pathname)).then(found => found ?? fetch(e.request)))
})

addEventListener('push', e => {
  let news = {}
  try {
    news = e.data.json()
  } catch {
    // Shown without details: every push must show something.
  }
  const show = registration.showNotification(news.title || 'Claudia', {
    body: news.body || 'Open the app to see what is new',
    tag: news.chat || 'test',
    renotify: true,
    timestamp: news.at || Date.now(),
    // The same rhythm as in the app.
    vibrate: news.kind === 'done' ? [10, 65, 16] : [18, 90, 24],
    icon: '/icon-192.png?v=2',
    badge: '/icon-badge.png?v=2',
    data: { chat: news.chat },
  })
  const mark = async () => {
    await (await caches.open(INBOX)).put(`/unread/${news.chat}`, new Response(''))
    for (const open of await clients.matchAll({ type: 'window', includeUncontrolled: true })) open.postMessage({ unread: true })
  }
  if (news.chat) e.waitUntil(mark().catch(() => undefined))
  e.waitUntil(show.then(() => registration.getNotifications()).then(all => navigator.setAppBadge?.(all.length)).catch(() => undefined))
})

addEventListener('notificationclick', e => {
  e.notification.close()
  registration.getNotifications().then(all => all.length || navigator.clearAppBadge?.()).catch(() => undefined)
  const chat = e.notification.data?.chat
  const hash = chat ? `#/chat/${chat}` : '#/'
  e.waitUntil((async () => {
    const [open] = await clients.matchAll({ type: 'window', includeUncontrolled: true })
    if (!open) return clients.openWindow(`/${hash}`)
    open.postMessage({ hash })
    await open.focus()
  })())
})
