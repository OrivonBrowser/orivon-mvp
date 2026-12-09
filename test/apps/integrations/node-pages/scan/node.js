// A page that answers SCAN_0_1@scans.eth from two uploads it holds and records every function it was asked, so a spec can tell the reads the browser made for the check
// from the call it sent after it: `window.scanState()` lists them, each with the id and path it was given. `clean` holds one page; `leaky` holds a page and a file with a secret in it;
// any other id is not held. `window.holdOpen(id, path)` makes the read of that path fail, as a node that lost the file does.
const CODE = 'SCAN_0_1@scans.eth'
const SECRET = ['gh', 'p_', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'].join('')
const UPLOADS = {
  clean: { 'index.html': '<h1>hello</h1>' },
  leaky: { 'index.html': '<h1>hello</h1>', 'src/config.js': `const key = "${SECRET}"` }
}
const state = { asked: [], lost: [] }
window.scanState = () => state
window.resetScanState = () => { state.asked.length = 0; state.lost.length = 0; return true }
window.loseFile = (id, path) => { state.lost.push(`${id}/${path}`); return true }

const held = (id) => Object.hasOwn(UPLOADS, id) ? UPLOADS[id] : undefined

window.orivonIntegration.provide(CODE, {
  publish: (context, uploadId) => {
    state.asked.push(`publish ${uploadId}`)
    return true
  },
  listing: (context, uploadId, path) => {
    state.asked.push(`listing ${uploadId} ${path}`)
    const files = held(uploadId)
    if (files === undefined) throw Object.assign(new Error('no such upload'), { code: 'unavailable' })
    const prefix = path === '' ? '' : `${path}/`
    const entries = new Map()
    for (const [name, text] of Object.entries(files)) {
      if (!name.startsWith(prefix)) continue
      const rest = name.slice(prefix.length)
      const child = rest.split('/')[0]
      entries.set(child, { name: child, kind: rest.includes('/') ? 'folder' : 'file', size: rest.includes('/') ? 0 : text.length })
    }
    return { kind: 'folder', entries: [...entries.values()], more: false }
  },
  reading: (context, uploadId, path) => {
    state.asked.push(`reading ${uploadId} ${path}`)
    const text = held(uploadId)?.[path]
    if (text === undefined || state.lost.includes(`${uploadId}/${path}`)) throw Object.assign(new Error('no such file'), { code: 'unavailable' })
    return new TextEncoder().encode(text)
  }
})
