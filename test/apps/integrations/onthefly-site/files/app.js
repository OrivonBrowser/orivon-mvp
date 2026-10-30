// The site's own script, which is the only kind of script that reaches `window.orivon`. A spec drives it by posting a message: it
// asks for the codes it names, and asks the price once it holds the handle. What came of each is left on `window` for the spec to read.
window.__state = { handles: null, price: null, error: null }

const seen = (handles) => handles.map((handle) => handle === null ? null : { code: handle.code, functions: Object.keys(handle).filter((name) => name !== 'code') })

window.addEventListener('message', (event) => {
  const data = event.data
  if (data === null || typeof data !== 'object') return
  if (data.op === 'use') {
    window.__state.error = null
    orivon.use(data.codes).then(
      (handles) => { window.__held = handles; window.__state.handles = seen(handles) },
      (error) => { window.__state.error = error.code || String(error) }
    )
  }
  if (data.op === 'price') {
    const handle = (window.__held || []).find((candidate) => candidate !== null && candidate.code === 'BTC_PRICE_0_1')
    window.__state.price = null
    if (handle === undefined) { window.__state.price = { error: 'no-handle' }; return }
    handle.price(data.fiat || 'USD').then(
      (value) => { window.__state.price = { value } },
      (error) => { window.__state.price = { error: error.code || String(error) } }
    )
  }
})
