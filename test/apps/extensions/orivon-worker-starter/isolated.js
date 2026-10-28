// Isolated-world content script. On /ext-workers only, it starts one worker from a blob: address and one from a data: address
// and puts into the document element's dataset what each worker saw of itself: a worker is a script the extension started on the
// page's origin, and the test reads here whether it was handed `orivon` or a way to ask for a code. `isolated-ran` is set by this
// script itself, so a test can tell "the workers were stopped" from "the script never ran". A worker that did not start reports
// `blocked` (the constructor threw) or `error` (its script failed to load).
//
// What a worker is asked to look for: any global whose name mentions orivon, `orivon.use` if there is one, and the address its
// own first stack frame carries, which is what the caller filter of `window.orivon` reads to tell the page's script from an extension's.
if (location.pathname === '/ext-workers') {
  const root = document.documentElement
  root.setAttribute('data-orivon-worker-isolated-ran', 'yes')
  const WORKER_SOURCE = `
    const frame = (new Error().stack || '').split('\\n')[1] || ''
    const seen = {
      orivon: typeof orivon,
      selfOrivon: typeof self.orivon,
      names: Object.getOwnPropertyNames(self).filter((name) => /orivon/i.test(name)),
      symbols: Object.getOwnPropertySymbols(self).map(String).filter((name) => /orivon/i.test(name)),
      origin: String(self.origin),
      frame: frame.trim().replace(/^at\\s+/, '').slice(0, 24)
    }
    if (typeof orivon === 'undefined' || typeof orivon.use !== 'function') {
      postMessage(JSON.stringify(seen))
    } else {
      orivon.use(['WEB3_SCORE_0_1']).then(
        (handles) => { seen.use = handles[0] === null ? 'null' : 'handle'; postMessage(JSON.stringify(seen)) },
        (error) => { seen.use = (error && error.code) || String(error); postMessage(JSON.stringify(seen)) }
      )
    }
  `
  const start = (name, address) => {
    try {
      const worker = new Worker(address)
      worker.onmessage = (event) => root.setAttribute(name, String(event.data))
      worker.onerror = () => root.setAttribute(name, 'error')
    } catch (error) {
      root.setAttribute(name, 'blocked')
    }
  }
  start('data-orivon-ext-blob-worker', URL.createObjectURL(new Blob([WORKER_SOURCE], { type: 'text/javascript' })))
  start('data-orivon-ext-data-worker', 'data:text/javascript,' + encodeURIComponent(WORKER_SOURCE))
}
