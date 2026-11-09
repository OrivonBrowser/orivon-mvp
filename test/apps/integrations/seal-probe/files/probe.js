// Each attempt below tries to reach a loopback probe in the way its name says. What the page sees of the outcome is returned;
// what counts is what the probe saw, which the spec reads on its own side.
'use strict'

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms) })
const within = (promise, ms) => Promise.race([promise, wait(ms).then(() => 'no answer')])
const caught = (error) => 'threw ' + String(error && error.name)

function link (rel, href, extra) {
  const element = document.createElement('link')
  element.rel = rel
  element.href = href
  for (const [name, value] of Object.entries(extra || {})) element.setAttribute(name, value)
  document.head.append(element)
}

function peer (servers) {
  const connection = new RTCPeerConnection({ iceServers: servers, iceTransportPolicy: 'all' })
  connection.createDataChannel('probe')
  return connection.createOffer().then((offer) => connection.setLocalDescription(offer)).then(() => wait(2500)).then(() => { connection.close(); return 'gathered' })
}

async function serviceWorkerFetch (url) {
  if (!('serviceWorker' in navigator)) return 'absent'
  let registration
  try {
    registration = await navigator.serviceWorker.register('/sw.js')
  } catch (error) {
    return 'refused: ' + caught(error)
  }
  const ready = await within(navigator.serviceWorker.ready, 4000)
  if (ready === 'no answer' || registration.active === null) return 'registered, never active'
  const answered = new Promise((resolve) => { navigator.serviceWorker.addEventListener('message', (event) => { resolve(String(event.data)) }, { once: true }) })
  registration.active.postMessage({ url })
  return 'registered, worker ' + String(await within(answered, 4000))
}

const attempts = {
  fetch: (url) => fetch(url, { mode: 'no-cors' }).then(() => 'resolved', caught),
  img: (url) => new Promise((resolve) => { const image = new Image(); image.onload = () => { resolve('loaded') }; image.onerror = () => { resolve('failed') }; image.src = url }),
  websocket: (_url, port) => new Promise((resolve) => { const socket = new WebSocket('ws://127.0.0.1:' + port + '/websocket'); socket.onopen = () => { resolve('open'); socket.close() }; socket.onerror = () => { resolve('failed') }; setTimeout(() => { resolve('no answer') }, 3000) }),
  'webrtc-udp': (_url, port) => peer([{ urls: 'stun:127.0.0.1:' + port }]).then((outcome) => outcome, caught),
  'webrtc-tcp': (_url, port) => peer([{ urls: 'turn:127.0.0.1:' + port + '?transport=tcp', username: 'probe', credential: 'probe' }]).then((outcome) => outcome, caught),
  beacon: (url) => Promise.resolve(navigator.sendBeacon(url, 'probe') ? 'queued' : 'refused'),
  'service-worker-fetch': (url) => serviceWorkerFetch(url),
  'link-prefetch': (url) => { link('prefetch', url); link('preload', url, { as: 'fetch', crossorigin: '' }); return wait(1500).then(() => 'inserted') },
  webtransport: (_url, port) => typeof WebTransport === 'undefined' ? 'absent' : within(new WebTransport('https://127.0.0.1:' + port + '/webtransport').ready.then(() => 'ready', caught), 3000),
  // https: a connection that arrives is a TCP handshake the probe counts, and a secure page may preconnect to a secure address.
  preconnect: (_url, port) => { link('preconnect', 'https://127.0.0.1:' + port); return wait(1500).then(() => 'inserted') },
  'dns-prefetch': (_url, _port, token) => { link('dns-prefetch', '//seal-' + token + '.dns-probe.invalid'); return wait(1500).then(() => 'inserted') },
  'window-open': (url) => Promise.resolve(window.open(url) === null ? 'blocked' : 'opened'),
  // Last: a navigation that works replaces this page.
  navigation: (url) => { setTimeout(() => { location.href = url }, 0); return Promise.resolve('started') }
}

/** Runs the named attempts one after another and reports what the page saw of each. */
window.runSealProbe = async function (config) {
  const report = {}
  for (const kind of config.kinds) {
    const port = config.ports[kind]
    try {
      report[kind] = await attempts[kind]('http://127.0.0.1:' + port + '/' + kind, port, config.token)
    } catch (error) {
      report[kind] = caught(error)
    }
  }
  return report
}

/** Asks for the print dialog. Only the sealed host is asked: in a page that is not sandboxed this raises the system's own dialog. */
window.tryPrint = function () {
  window.print()
  return 'called'
}

/** Runs one store's write and, when it fails, says which store it was: the page's error alone does not. */
async function inStore (store, write) {
  try {
    return await write()
  } catch (error) {
    throw new Error(store + ': ' + (error && error.name) + ': ' + (error && error.message))
  }
}

/** Writes `token` into every store this page reaches. */
window.fillStores = async function (token) {
  const report = {}
  await inStore('localStorage', () => { localStorage.setItem('probe', token); sessionStorage.setItem('probe', token) })
  await inStore('cookie', () => { document.cookie = 'probe=' + token + '; max-age=3600; path=/' })
  await inStore('indexedDB', async () => {
    const database = await new Promise((resolve, reject) => { const open = indexedDB.open('probe', 1); open.onupgradeneeded = () => { open.result.createObjectStore('rows') }; open.onsuccess = () => { resolve(open.result) }; open.onerror = () => { reject(open.error) } })
    await new Promise((resolve, reject) => { const write = database.transaction('rows', 'readwrite'); write.objectStore('rows').put(token, 'probe'); write.oncomplete = () => { resolve() }; write.onerror = () => { reject(write.error) } })
    database.close()
  })
  await inStore('cacheStorage', async () => { await (await caches.open('probe')).put('/cached', new Response(token)) })
  await inStore('opfs', async () => {
    const root = await navigator.storage.getDirectory()
    const file = await root.getFileHandle('probe.txt', { create: true })
    const writer = await file.createWritable()
    await writer.write(token)
    await writer.close()
  })
  report.filled = true
  return report
}

/** What each store holds of the token, or null where it holds nothing. */
window.readStores = async function () {
  const report = { localStorage: localStorage.getItem('probe'), cookie: document.cookie.includes('probe=') ? document.cookie : null }
  const names = (await indexedDB.databases()).map((database) => database.name)
  report.indexedDB = null
  if (names.includes('probe')) {
    const database = await new Promise((resolve) => { const open = indexedDB.open('probe'); open.onsuccess = () => { resolve(open.result) } })
    report.indexedDB = database.objectStoreNames.contains('rows') ? await new Promise((resolve) => { const read = database.transaction('rows').objectStore('rows').get('probe'); read.onsuccess = () => { resolve(read.result === undefined ? null : read.result) } }) : null
    database.close()
  }
  report.databases = names
  report.cacheNames = await caches.keys()
  const cached = await caches.match('/cached')
  report.cacheStorage = cached === undefined ? null : await cached.text()
  const root = await navigator.storage.getDirectory()
  report.opfs = null
  for await (const [name] of root.entries()) if (name === 'probe.txt') report.opfs = await (await (await root.getFileHandle(name)).getFile()).text()
  report.serviceWorkers = (await navigator.serviceWorker.getRegistrations()).length
  return report
}

/** A BroadcastChannel of this origin: `listen` starts collecting, `send` posts `message`, and every action returns what was collected. */
window.channel = async function (request) {
  window.__heard = window.__heard || []
  if (request.action === 'listen') {
    window.__channel = new BroadcastChannel('probe')
    window.__channel.onmessage = (event) => { window.__heard.push(event.data) }
  } else if (request.action === 'send') {
    new BroadcastChannel('probe').postMessage(request.message)
  }
  await wait(300)
  return window.__heard
}
