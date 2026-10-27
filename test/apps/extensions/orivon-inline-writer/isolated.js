// Isolated-world content script. On /inline only, it writes an inline <script> into the page: the page's main world runs it
// unless the page's policy forbids inline scripts, and the caller filter counts what it runs as the page's own code. The
// script reports into the document element's dataset, which the isolated world and the test both see: `inline-ran` as its
// first act, and what `orivon.use` came to after it. `isolated-ran` is set by this script itself, so a test can tell "stopped by
// the policy" from "never injected".
if (location.pathname === '/inline') {
  document.documentElement.setAttribute('data-orivon-isolated-ran', 'yes')
  const script = document.createElement('script')
  script.textContent = `
    document.documentElement.setAttribute('data-orivon-inline-ran', 'yes')
    window.orivon.use(['WEB3_SCORE_0_1']).then(
      () => { document.documentElement.setAttribute('data-orivon-inline-use', 'allowed') },
      (error) => { document.documentElement.setAttribute('data-orivon-inline-use', (error && error.code) || String(error)) }
    )
  `
  document.documentElement.appendChild(script)
}
