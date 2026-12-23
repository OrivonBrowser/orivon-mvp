// MAIN-world content script (manifest.json's own "world": "MAIN" entry),
// run_at document_start -- before the page's own scripts, matching the
// probe's own case2-start.M timing. Reports every outcome into
// document.documentElement's dataset, which the test reads back from the
// isolated world (dataset survives the world boundary; window.orivon does
// not).
//
// Which scenario runs is selected by the fixture page's own path
// (test/extensions/e2e-extensions-orivon-filter.test.ts's own server): every scenario
// below except /orivon-fixture/use calls the SAME harmless, already-
// registered method, orivon.app.manifest().
(function () {
  function report (name, outcome) {
    document.documentElement.setAttribute('data-orivon-' + name, outcome)
  }

  function outcomeOf (error) {
    return (error && typeof error === 'object' && typeof error.code === 'string') ? error.code : String(error)
  }

  async function call (name) {
    try {
      await window.orivon.app.manifest()
      report(name, 'allowed')
    } catch (error) {
      report(name, outcomeOf(error))
    }
  }

  if (location.pathname === '/orivon-fixture/deferred') {
    // A deferred bound call: `.bind()` produces a plain function, called
    // later from inside setTimeout's own callback with no caller frame of
    // its own -- the brief's own worked case. The `.then`/`.catch` here is
    // reporting plumbing only, not what is under test: the STACK at the
    // moment the bound call actually runs is what main-world-socket.ts's
    // check sees, fixed by where `.bind()`'s target was defined, never by
    // this wrapper.
    const bound = window.orivon.app.manifest.bind(window.orivon.app)
    setTimeout(() => { bound().then(() => { report('deferred', 'allowed') }, (error) => { report('deferred', outcomeOf(error)) }) }, 20)
    return
  }

  if (location.pathname === '/orivon-fixture/sourceurl') {
    // A `//# sourceURL=...` comment on a STRING passed to setTimeout claims
    // a page URL for code that is really the extension's own: the plain
    // form sets the script name, the `x(<url>:1:1)` form also forges a page
    // eval origin. main-world-socket.ts's isPage reads neither (README.md's
    // Design notes), so both must refuse. String-eval'd code runs in the
    // global scope, not this IIFE's closure -- everything it needs is
    // inlined rather than reaching for report()/outcomeOf() above.
    //
    // On an app's page the Node shim's setTimeout takes only a function, as
    // Node's does: a string throws ERR_INVALID_ARG_TYPE and nothing is
    // compiled. The platform's own setTimeout, which still compiles a
    // string, is a same-origin frame's, so that is where extension code
    // gets one: the string calls the page's window.orivon through `parent`.
    try {
      setTimeout('void 0', 20)
      report('sourceurl-shim-timer', 'compiled')
    } catch (error) {
      report('sourceurl-shim-timer', outcomeOf(error))
    }
    const frame = document.createElement('iframe')
    document.documentElement.appendChild(frame)
    const spoof = (attribute, sourceURL) => frame.contentWindow.setTimeout(
      "parent.orivon.app.manifest().then(function () { parent.document.documentElement.setAttribute('" + attribute + "', 'allowed') }, " +
      "function (e) { parent.document.documentElement.setAttribute('" + attribute + "', (e && typeof e === 'object' && typeof e.code === 'string') ? e.code : String(e)) })\n" +
      '//# sourceURL=' + sourceURL,
      20
    )
    spoof('data-orivon-sourceurl', location.origin + '/spoofed-page.js')
    spoof('data-orivon-sourceurl-eval-origin', 'x(' + location.origin + '/spoofed-page.js:1:1)')
    return
  }

  if (location.pathname === '/orivon-fixture/fetch') {
    // The routed network path's own worked case (src/preload/routed/
    // README.md's Design notes): a MAIN-world extension script's fetch()
    // must reach only what the page's own native fetch would -- never the
    // app's granted dial. The probe host below is granted to this origin's
    // app only; an ordinary cross-origin fetch to it has no CORS headers
    // and fails natively.
    fetch('http://127.0.0.1:8895/probe').then(
      (response) => { response.text().then((text) => { report('fetch-extension', 'ok:' + text) }) },
      (error) => { report('fetch-extension', outcomeOf(error)) }
    )
    return
  }

  if (location.pathname === '/orivon-fixture/tamper') {
    // Freezes the stack-capture machinery before ANY script on this page
    // runs, document_start's own guarantee -- main-world-socket.ts's own
    // check must refuse every call on this page from here on, the page's
    // own included, not just this extension's.
    try {
      Object.defineProperty(Error, 'stackTraceLimit', { value: 0, writable: false, configurable: false })
    } catch (error) { /* already unconfigurable; the effect is the same */ }
    void call('tamper-extension')
    return
  }

  if (location.pathname === '/orivon-fixture/callsite') {
    // Tries to replace CallSite.prototype.getFileName at document_start so
    // every frame would claim the page's own script. V8 defines those
    // methods non-writable and non-configurable, so the strict-mode
    // assignment throws and the extension's own frame still names it.
    const previous = Error.prepareStackTrace
    Error.prepareStackTrace = (_error, callSites) => callSites
    const callSite = new Error().stack[0]
    Error.prepareStackTrace = previous
    const patched = (function () {
      'use strict'
      try {
        Object.getPrototypeOf(callSite).getFileName = function () { return location.origin + '/page.js' }
        return 'replaced'
      } catch (error) {
        return 'refused'
      }
    })()
    report('callsite-patch', patched)
    void call('callsite-extension')
    return
  }

  if (location.pathname === '/orivon-fixture/stream-slot') {
    // Reads the slot the page's stream builders pass through (src/preload/surface/README.md's Design notes) at
    // document_start and again once the document is parsed and loaded. Both must find nothing: the slot lives only
    // inside the preload's one synchronous turn. 'orivon' says whether window.orivon was installed by then, so an
    // answer of 'undefined' for the slot cannot mean that nothing ran.
    // The UDP builder's slot, which the stream builders empty, is read with it: the first of the two that is there is told.
    const slots = [Symbol.for('orivon.stream-builders'), Symbol.for('orivon.internal-udp')]
    const seen = () => slots.map((slot) => typeof globalThis[slot]).find((type) => type !== 'undefined') ?? 'undefined'
    report('stream-slot', seen())
    report('stream-slot-orivon', typeof window.orivon)
    document.addEventListener('DOMContentLoaded', () => { report('stream-slot-parsed', seen()) })
    window.addEventListener('load', () => { report('stream-slot-loaded', seen()) })
    return
  }

  if (location.pathname === '/orivon-fixture/use') {
    // orivon.use asks the person for a standard; a MAIN-world extension script must be refused before anything is sent, and
    // so before any question could open.
    window.orivon.use(['WEB3_SCORE_0_1']).then(() => { report('use-extension', 'allowed') }, (error) => { report('use-extension', outcomeOf(error)) })
    return
  }

  void call('main-world')
})()
