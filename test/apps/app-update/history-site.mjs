// The app of `site.mjs` with a second page, for the specs that read what the browser does when a tab goes from one page of an
// installed site to another and back. Every page notes each `pageshow` it receives in session storage (which survives a
// same-origin navigation of the tab): the page, the document's own id, whether the browser says the document was restored, and
// the type of the navigation the document came from. The document's id lets a spec tell a restored document from a new one
// whatever the event says. A build with `worker` registers the service worker of `worker-site.mjs`'s `same-file-cache` kind, so
// its pages are answered by a worker; one without registers none.
import { workerApp } from './worker-site.mjs'
import { updateApp } from './site.mjs'

/** Every page of the site runs this: a fresh id for the document, and a line in session storage for each `pageshow`. */
const NOTES_PAGESHOW = `;(() => {
  const doc = Math.random().toString(36).slice(2)
  window.__doc = doc
  const type = (performance.getEntriesByType('navigation')[0] || {}).type || 'none'
  addEventListener('pageshow', (event) => {
    const shows = JSON.parse(sessionStorage.getItem('shows') || '[]')
    shows.push({ page: location.pathname, doc, persisted: event.persisted, type })
    sessionStorage.setItem('shows', JSON.stringify(shows))
  })
})()`

/**
 * @param {{ version: string, build: string, worker: boolean, net?: boolean }} options
 *   `worker`: whether the pages register the service worker that answers them from a cache it filled.
 * @returns {Record<string, string>} path -> content, ready for `startFixtureGateway`: `/` and `/second.html`, which share `app.js`
 */
export function historyApp ({ version, build, worker, net = false }) {
  const files = worker
    ? workerApp({ kind: 'same-file-cache', version, build, net })
    : updateApp({ version, build, net, extra: '' })
  const manifest = JSON.parse(files['.well-known/orivon.json'])
  manifest.assets = [...manifest.assets, 'second.html']
  return {
    ...files,
    'app.js': `${files['app.js']}\n${NOTES_PAGESHOW}`,
    'second.html': `<!doctype html><meta charset="utf-8"><title>update fixture ${build} second</title><body data-build="${build}">update fixture ${build} second<script src="app.js"></script></body>`,
    '.well-known/orivon.json': JSON.stringify(manifest)
  }
}
