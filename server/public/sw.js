// AgentNexus Service Worker
const CACHE_NAME = 'agentnexus-v1';

self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

// Handle notification clicks
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const urlToOpen = event.notification.data?.url || '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      // If a window is already open, focus it
      for (const client of windowClients) {
        if ('focus' in client) {
          return client.focus();
        }
      }
      // Otherwise open a new window
      if (self.clients.openWindow) {
        return self.clients.openWindow(urlToOpen);
      }
    })
  );
});

// Handle Web Push event if delivered via push service
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: 'AgentNexus', body: event.data ? event.data.text() : 'Новое уведомление' };
  }

  const title = data.title || 'AgentNexus';
  const options = {
    body: data.body || 'Агент завершил задачу',
    icon: data.icon || '/favicon.ico',
    badge: data.badge || '/favicon.ico',
    data: { url: data.url || '/' },
    vibrate: [100, 50, 100],
    tag: data.tag || 'agentnexus-notification',
    renotify: true
  };

  event.waitUntil(self.registration.showNotification(title, options));
});
