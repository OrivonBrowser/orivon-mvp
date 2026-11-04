// The fixture Account's service worker: it does nothing, and exists so a spec can tell that a worker registered by one host is not found by another.
self.addEventListener('install', () => { self.skipWaiting() })
