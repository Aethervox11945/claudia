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
  e.waitUntil(registration.showNotification(news.title || 'Claude Phone', {
    body: news.body || 'Open the app to see what is new',
    tag: news.chat || 'test',
    renotify: true,
    icon: '/icon-192.png',
    badge: '/icon-badge.png',
    data: { chat: news.chat },
  }))
})

addEventListener('notificationclick', e => {
  e.notification.close()
  const chat = e.notification.data?.chat
  const hash = chat ? `#/chat/${chat}` : '#/'
  e.waitUntil((async () => {
    const [open] = await clients.matchAll({ type: 'window', includeUncontrolled: true })
    if (!open) return clients.openWindow(`/${hash}`)
    open.postMessage({ hash })
    await open.focus()
  })())
})
