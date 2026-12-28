// A page that answers SCRIBE_0_1@notes.eth and uses NOTES_0_1@notes.eth on its own behalf, as the browser lets it: `window.scribeCall(fn)`
// asks for the code afresh and calls `fn`, `window.scribeHold()` keeps the handle it is given and `window.scribeHeld(fn)` calls `fn` on that
// handle, as a session that began before the person changed a group does. Each answers `{ ok: true, value }`, or `{ ok: false, code }` with
// the code of the refusal, `not-offered` for a function the handle does not have and `no-handle` when the browser gives the page none.
const NOTES = 'NOTES_0_1@notes.eth'
let held = null

async function attempt (handle, fn) {
  if (handle === null) return { ok: false, code: 'no-handle' }
  if (typeof handle[fn] !== 'function') return { ok: false, code: 'not-offered' }
  try {
    return { ok: true, value: fn === 'add' ? await handle.add('a note') : await handle[fn]() }
  } catch (error) {
    return { ok: false, code: error?.code ?? 'error' }
  }
}

window.orivonIntegration.provide('SCRIBE_0_1@notes.eth', { ping: () => 1 })
window.scribeCall = async (fn) => await attempt(await window.orivonIntegration.use(NOTES), fn)
window.scribeHold = async () => {
  held = await window.orivonIntegration.use(NOTES)
  return held === null ? [] : Object.keys(held).filter((name) => typeof held[name] === 'function').sort()
}
window.scribeHeld = async (fn) => await attempt(held, fn)
