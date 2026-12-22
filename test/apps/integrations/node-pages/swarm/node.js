// A Swarm node that is a page: it answers the reads of SWARM_0_4 from a table of files, keeps nothing and publishes nothing. A read of a file it holds answers its text, a
// reference that is none is `invalid` as the standard's tests ask, and one it does not hold is `unavailable`. `window.nodeState()` tells what it was
// asked, in order and whether or not it could answer, for a spec to read with the host seam's `call`.
const REFERENCE = /^(?:[0-9a-f]{64}|[0-9a-f]{128})$/
const state = { asked: [] }
window.nodeState = () => state
window.resetNodeState = () => { state.asked.length = 0; return true }

const refuse = (code, message) => Object.assign(new Error(message), { code })
const keyOf = (reference, path) => `${reference}/${typeof path === 'string' ? path.replace(/^\/+|\/+$/g, '') : ''}`

const read = (fn, reference, path) => {
  state.asked.push({ fn, reference, path: path ?? '' })
  if (typeof reference !== 'string' || !REFERENCE.test(reference)) throw refuse('invalid', 'not a reference')
  const text = window.fileTable.files[keyOf(reference, path)]
  if (typeof text !== 'string') throw refuse('unavailable', 'this node does not hold that')
  return new TextEncoder().encode(text)
}
// The code's conformance tests ask every function, so the ones this node has no use for answer what those tests expect and do nothing.
const notHere = () => { throw refuse('invalid', 'this node publishes nothing') }

window.orivonIntegration.provide('SWARM_0_4', {
  get: (_context, reference, path) => read('get', reference, path),
  feedGet: (_context, reference, path) => read('feedGet', reference, path),
  uploadBegin: notHere,
  uploadChunk: notHere,
  upload: notHere,
  uploadStatus: notHere,
  feedCreate: notHere,
  feedUpdate: notHere,
  batches: () => [],
  pin: notHere,
  unpin: notHere,
  pins: notHere
})
