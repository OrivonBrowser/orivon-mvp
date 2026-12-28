// The site's own script, which is the only kind of script that reaches `window.orivon`. A spec drives it by posting a message: it asks for the
// token code, and calls a function of it once it holds the handle. What came of each is left on `window` for the spec to read.
window.__state = { handles: null, result: null, error: null }

window.addEventListener('message', (event) => {
  const data = event.data
  if (data === null || typeof data !== 'object') return
  if (data.op === 'use') {
    window.__state.error = null
    orivon.use(data.codes).then(
      (handles) => { window.__held = handles; window.__state.handles = handles.map((handle) => handle === null ? null : { code: handle.code, functions: Object.keys(handle).filter((name) => name !== 'code') }) },
      (error) => { window.__state.error = error.code || String(error) }
    )
  }
  if (data.op === 'call') {
    const handle = (window.__held || []).find((candidate) => candidate !== null && candidate.code === data.code)
    window.__state.result = null
    if (handle === undefined) { window.__state.result = { error: 'no-handle' }; return }
    handle[data.fn](...(data.args || [])).then(
      (value) => { window.__state.result = { value } },
      (error) => { window.__state.result = { error: error.code || String(error) } }
    )
  }
})
