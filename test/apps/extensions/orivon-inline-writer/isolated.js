// Isolated-world content script. On /inline only, it tries to run code in the page's main world by every route a content script has that is not its own file, and each one
// calls `window.orivon.use`. Every script reports into the document element's dataset, which the isolated world and the test both see: `*-ran` as its first act, `*-use` for what
// `orivon.use` came to. `isolated-ran` is set by this script itself, so a test can tell "refused by the filter" from "never injected".
//   handler: an inline handler attribute it sets and clicks (the page's policy runs it as the document's own code, so the filter must refuse it by its name)
//   inline, blob, data: a <script> it writes with inline text, or with a src from a blob: or a data: address (the extension's own script policy stops these in the engine measured
//     here; the page's policy and the filter stand behind that)
if (location.pathname === '/inline') {
  const root = document.documentElement
  root.setAttribute('data-orivon-isolated-ran', 'yes')
  const use = (name) => `window.orivon.use(['WEB3_SCORE_0_1']).then(
    () => { document.documentElement.setAttribute('data-orivon-${name}-use', 'allowed') },
    (error) => { document.documentElement.setAttribute('data-orivon-${name}-use', (error && error.code) || String(error)) }
  )`
  const ran = (name) => `document.documentElement.setAttribute('data-orivon-${name}-ran', 'yes')`

  const button = document.createElement('button')
  button.setAttribute('onclick', `${ran('handler')}; ${use('handler')}`)
  document.body.appendChild(button)
  button.click()

  const inline = document.createElement('script')
  inline.textContent = `${ran('inline')}; ${use('inline')}`
  root.appendChild(inline)

  const blob = document.createElement('script')
  blob.src = URL.createObjectURL(new Blob([`${ran('blob')}; ${use('blob')}`], { type: 'text/javascript' }))
  root.appendChild(blob)

  const data = document.createElement('script')
  data.src = `data:text/javascript,${encodeURIComponent(`${ran('data')}; ${use('data')}`)}`
  root.appendChild(data)
}
