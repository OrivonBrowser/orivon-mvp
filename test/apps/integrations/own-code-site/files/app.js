// The site's own script, which is the only kind of script that reaches `window.orivon`. A spec drives it by posting a message: `use` asks
// for the code it names, and `price` calls the handle once it holds one. What came of each is left on `window.__state` for the spec to read.
window.__state = { handle: undefined, price: null, error: null }

const seen = (handle) => handle === null ? null : { code: handle.code, functions: Object.keys(handle).filter((name) => name !== 'code') }

window.addEventListener('message', (event) => {
  const data = event.data
  if (data === null || typeof data !== 'object') return
  if (data.op === 'use') {
    window.__state.handle = undefined
    window.__state.error = null
    orivon.use(data.code).then(
      (handle) => { window.__held = handle; window.__state.handle = seen(handle) },
      (error) => { window.__state.error = error.code || String(error) }
    )
  }
  if (data.op === 'price') {
    window.__state.price = null
    if (!window.__held) { window.__state.price = { error: 'no-handle' }; return }
    window.__held.price(data.name).then(
      (value) => { window.__state.price = { value } },
      (error) => { window.__state.price = { error: error.code || String(error) } }
    )
  }
})
