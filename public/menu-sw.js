// The service worker behind a business's menu page (/m/<slug>/). Its one job is
// notifications: it shows what Madar sends about the customer's order (being prepared, ready)
// and opens the menu when the notification is tapped. It caches nothing.

self.addEventListener("install", () => self.skipWaiting())
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()))

self.addEventListener("push", (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = {}
  }
  // A phone expects every push to show something, so there is always a title.
  event.waitUntil(
    self.registration.showNotification(data.title || "طلبك", {
      body: data.body || "",
      dir: "auto",
      // One order's steps replace each other instead of piling up.
      tag: "menu-order",
      renotify: true,
      vibrate: [220, 120, 220, 120, 420],
      data: { url: data.url || self.registration.scope },
    })
  )
})

self.addEventListener("notificationclick", (event) => {
  event.notification.close()
  const url = (event.notification.data && event.notification.data.url) || self.registration.scope
  event.waitUntil(
    (async () => {
      const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true })
      for (const client of open) {
        if (client.url.startsWith(url) && "focus" in client) return client.focus()
      }
      return self.clients.openWindow(url)
    })()
  )
})
