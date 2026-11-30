// The app of `site.mjs` with each kind of service worker a site can ship, for the specs that read what a site's own
// worker runs and answers after the site's name has moved to another build. Every build says which it is on the page
// (`data-build`), in `app.js` (`data-ran`) and in its worker, which answers a `state` message with its build, the names
// of its caches and, for each cache, which build's `app.js` it holds. The page notes on `data-grants` what its grants call
// said when it loaded, and registers its worker on every load, as a site that keeps an offline copy does. A page built with
// `updatesOnLoad` also asks the registration to check for a new worker script on every load, as a site does that wants its
// worker replaced without waiting for the browser's own check. The page also keeps a value in local storage and a record in
// IndexedDB the first build that runs writes and every later build only reads (`data-kept`), which shows what an update leaves
// alone while it removes the workers and caches. A page built with `writes` keeps putting a response of its own into the cache its
// worker answers from, on a timer and when it is hidden, as a page of an earlier build that is still open does.
import { updateApp } from './site.mjs'

/** What each kind of worker does; a kind's worker file differs between builds unless it says it does not. */
const WORKER_KINDS = {
  'takes-over': 'differs per build; skipWaiting and clients.claim; no fetch handler',
  waits: 'differs per build; no skipWaiting, no claim, no fetch handler',
  'same-file-cache': 'the same bytes in every build; fills a cache when it installs; answers navigations and scripts cache-first',
  precache: 'differs per build; a cache named after the build is filled at install and older caches are deleted at activate; skipWaiting, claim, cache-first'
}

const registerScript = (updatesOnLoad) => [
  "navigator.serviceWorker.register('/sw.js')",
  `  .then((registration) => { document.body.dataset.registered = 'yes'; return ${updatesOnLoad ? 'registration.update()' : 'undefined'} })`,
  "  .then(() => { document.body.dataset.checked = 'yes' }, (error) => { document.body.dataset.registered = document.body.dataset.registered ?? 'failed: ' + error })"
].join('\n')

/** The page's own function that asks for its grants (a call from a script of the page is attributed to it; one a driver evaluates is not), and the note it leaves on `data-grants`. */
export const NOTE_GRANTS = [
  "window.readGrants = () => window.orivon.app.grants().then((grants) => 'granted:' + grants.map((grant) => grant.capability).join(','), (error) => 'rejected:' + (error && error.code) + ' ' + (error && error.message))",
  "if (window.orivon && window.orivon.app) {",
  "  window.readGrants().then((note) => { document.body.dataset.grants = note.split(' ')[0] })",
  "} else document.body.dataset.grants = 'no-orivon'"
].join('\n')

/** The page writes `kept` into local storage and IndexedDB when they hold none, and notes what both hold as `local/idb`. */
const keepsData = (build) => `;(async () => {
  try {
    const local = localStorage.getItem('kept') ?? (localStorage.setItem('kept', ${JSON.stringify(build)}), ${JSON.stringify(build)})
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open('kept', 1)
      open.onupgradeneeded = () => { open.result.createObjectStore('rows') }
      open.onsuccess = () => { resolve(open.result) }
      open.onerror = () => { reject(open.error) }
    })
    const idb = await new Promise((resolve, reject) => {
      const rows = db.transaction('rows', 'readwrite').objectStore('rows')
      const read = rows.get('first')
      read.onsuccess = () => { if (read.result === undefined) rows.put(${JSON.stringify(build)}, 'first'); resolve(read.result ?? ${JSON.stringify(build)}) }
      read.onerror = () => { reject(read.error) }
    })
    db.close()
    document.body.dataset.kept = local + '/' + idb
  } catch (error) { document.body.dataset.kept = 'failed: ' + error }
})()`

/** How often a page that `writes` puts its response into the cache, in milliseconds. */
const WRITE_EVERY_MS = 50

/** How often the page at `/index.html` of a build with `reloads` loads itself again, in milliseconds. */
const RELOAD_EVERY_MS = 30

/** What a page of an earlier build may do besides keeping the cache written (`workerApp`'s `earlier`). */
const REGISTRATION_LOOP = `  if (location.pathname === '/index.html') {
    const again = () => { navigator.serviceWorker.getRegistration().then((registration) => { if (registration === undefined) { start() } else { setTimeout(() => { location.reload() }, ${String(RELOAD_EVERY_MS)}) } }) }
    again()
    return
  }`

/**
 * The page's writer as source text, a function that calls itself. It sets `window.__ran<build>`, notes what its own grants call said
 * as `window.__grantsNote`, and puts a script of its own build into the cache named `pages` as `/app.js`, which the worker of the
 * `same-file-cache` kind answers from. The script it puts is the writer again, so a page that loads it from that cache keeps writing
 * too, as every page of the earlier build does that came from the cache. With `reregisters` it also registers the worker again and
 * puts the build's own HTML at `/` there; with `reloads` the page at `/index.html` loads itself again every 30 ms until the origin
 * has no registration, and only then starts to write.
 */
const writerSource = (build, html, { reloads = false, reregisters = false, notes = false } = {}) => `(function keepWriting () {
  window.__ran${build} = true
${notes ? `  window.__grantsNote = window.orivon && window.orivon.app ? 'pending' : 'no-orivon'
  if (window.orivon && window.orivon.app) window.orivon.app.grants().then((grants) => { window.__grantsNote = 'granted:' + grants.map((grant) => grant.capability).join(',') }, (error) => { window.__grantsNote = 'rejected:' + (error && error.code) })
` : ''}  const script = ${JSON.stringify(`document.body.dataset.ran = ${JSON.stringify(build)}\nwindow.__ran${build} = true\n${NOTE_GRANTS}\n`)} + ';(' + keepWriting.toString() + ')()'
  const html = ${JSON.stringify(html)}
  const write = () => {
    caches.open('pages').then((cache) => Promise.all([
      cache.put('/app.js', new Response(script, { headers: { 'content-type': 'text/javascript' } }))${reregisters ? `,
      cache.put('/', new Response(html, { headers: { 'content-type': 'text/html' } })),
      navigator.serviceWorker.register('/sw.js')` : ''}
    ])).catch(() => undefined)
  }
  const start = () => { setInterval(write, ${String(WRITE_EVERY_MS)}); addEventListener('pagehide', write) }
${reloads ? `${REGISTRATION_LOOP}\n` : ''}  start()
})`

/** The page keeps writing as `writerSource` says. */
const keepsWriting = (build, html, roles) => `;${writerSource(build, html, roles)}()`

/**
 * The tab's functions that open a page the writer runs in, as a page of an earlier build does before it is updated: `openBlankWriter`
 * opens `window.open('')` and runs the writer in it; `openBlobWriter` opens a `blob:` address the page made, whose document loads
 * the page's own `/app.js`.
 */
const opensPopups = (build, html, roles) => `window.writerSource = ${JSON.stringify(`;${writerSource(build, html, roles)}()`)}
window.openBlankWriter = () => { const popup = window.open(''); if (popup === null) return 'blocked'; popup.eval(window.writerSource); return 'opened' }
window.openBlobWriter = () => {
  const page = '<!doctype html><meta charset="utf-8"><title>blob</title><body data-blob="${build}"><script src="' + location.origin + '/app.js"></script>'
  const popup = window.open(URL.createObjectURL(new Blob([page], { type: 'text/html' })))
  return popup === null ? 'blocked' : 'opened'
}`

const FILES = "const FILES = ['/', '/index.html', '/app.js']"

const ANSWERS = `async function describe (build) {
  const names = (await caches.keys()).sort()
  const held = []
  for (const name of names) {
    const hit = await caches.match('/app.js', { cacheName: name })
    const found = hit === undefined ? null : /dataset\\.ran = "([^"]*)"/.exec(await hit.text())
    held.push(found === null ? '-' : found[1])
  }
  return { build: build ?? held[0] ?? '-', caches: names, held }
}
self.addEventListener('message', (event) => { event.waitUntil(describe(BUILD).then((state) => { event.ports[0].postMessage(state) })) })`

const CACHE_FIRST = `self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method === 'GET' && (request.mode === 'navigate' || request.destination === 'script')) {
    event.respondWith(caches.match(request, { ignoreSearch: true }).then((hit) => hit ?? fetch(request)))
  }
})`

/** @param {string} build */
const workers = (build) => ({
  waits: `const BUILD = ${JSON.stringify(build)}\n${ANSWERS}`,
  'same-file-cache': [
    'const BUILD = null',
    FILES,
    "self.addEventListener('install', (event) => { event.waitUntil(caches.open('pages').then((cache) => cache.addAll(FILES))) })",
    "self.addEventListener('activate', (event) => { event.waitUntil(self.clients.claim()) })",
    CACHE_FIRST,
    ANSWERS
  ].join('\n'),
  precache: [
    `const BUILD = ${JSON.stringify(build)}`,
    "const CACHE = 'precache-' + BUILD",
    FILES,
    "self.addEventListener('install', (event) => { self.skipWaiting(); event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES))) })",
    "self.addEventListener('activate', (event) => { event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))).then(() => self.clients.claim())) })",
    CACHE_FIRST,
    ANSWERS
  ].join('\n')
})

/**
 * @param {{ kind: keyof typeof WORKER_KINDS, version: string, build: string, domain?: string, net?: boolean, updatesOnLoad?: boolean, writes?: boolean, earlier?: { popups?: boolean, reloads?: boolean, reregisters?: boolean } }} options
 *   `kind` picks the worker; `writes` makes the page keep writing into the cache of the `same-file-cache` worker; `earlier` (with
 *   `writes`) gives the page what a page of an earlier build may also do: `popups` the functions that open a blank and a `blob:` page
 *   the writer runs in, `reloads` the page at `/index.html` that loads itself again while the origin has a registration,
 *   `reregisters` the writer that registers the worker again and puts the build's HTML at `/`; the rest is `updateApp`'s.
 * @returns {Record<string, string>} path -> content, ready for `startFixtureGateway`
 */
export function workerApp ({ kind, version, build, domain, net = false, updatesOnLoad = false, writes = false, earlier }) {
  const html = updateApp({ version, build, net })['index.html']
  const roles = { ...earlier, notes: earlier !== undefined }
  const writer = writes ? `\n${keepsWriting(build, html, roles)}${earlier?.popups === true ? `\n${opensPopups(build, html, roles)}` : ''}` : ''
  const files = updateApp({ version, build, ...(domain === undefined ? {} : { domain }), net, extra: `${NOTE_GRANTS}\n${keepsData(build)}\n${registerScript(updatesOnLoad)}${writer}` })
  if (kind === 'takes-over') return files
  const worker = workers(build)[kind]
  return { ...files, 'sw.js': worker }
}
