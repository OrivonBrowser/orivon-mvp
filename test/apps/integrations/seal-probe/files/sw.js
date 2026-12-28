// A worker that makes the request it is asked to make, from inside the worker.
self.addEventListener('install', () => { self.skipWaiting() })
self.addEventListener('activate', (event) => { event.waitUntil(self.clients.claim()) })
self.addEventListener('message', (event) => {
  const reply = (text) => { event.source.postMessage(text) }
  fetch(event.data.url, { mode: 'no-cors' }).then(() => { reply('fetched') }, (error) => { reply('failed: ' + String(error && error.name)) })
})
