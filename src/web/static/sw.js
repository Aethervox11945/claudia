// Only shows notifications. Chats are never kept on the phone.
addEventListener('install', () => skipWaiting())
addEventListener('activate', e => e.waitUntil(clients.claim()))

addEventListener('push', e => {
  let news = {}
  try {
    news = e.data.json()
  } catch {
    // Shown without details: every push must show something.
  }
  const show = registration.showNotification(news.title || 'Claude Phone', {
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
