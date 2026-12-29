// A data source for Arweave records that is a page and says what it is doing: its mount sends a line a person must never be shown as it
// is (direction override, markup, two thousand characters), then counts chunks, then waits for `SOURCE_CONFIG.gate` to answer before it
// answers. The gate is how a spec keeps the load open for as long as it needs to look at the screen. Reads come from a store's HTTP routes.
const ID = /^[A-Za-z0-9_-]{43}$/
const HOSTILE_LINE = `\u202e<img src=x onerror=alert(1)> ${'x'.repeat(2000)}`
const HOSTILE_HOLD_MS = 2500
const CHUNKS = 5

const refuse = (code, message) => Object.assign(new Error(message), { code })
const mounts = new Map()
let minted = 0

async function read (mount, path, offset, length, signal) {
  const query = new URLSearchParams({ k: mount.partition, offset: String(offset), length: String(length) })
  const response = await fetch(`${window.SOURCE_CONFIG.store}/${mount.value}${path}?${query}`, { signal })
  if (response.status === 404) return { found: false, bytes: new Uint8Array(0) }
  if (!response.ok) throw refuse('unavailable', `the store answered ${String(response.status)}`)
  const typed = response.headers.get('x-content-type')
  return {
    found: true,
    servedPath: response.headers.get('x-served-path'),
    size: Number(response.headers.get('x-size')),
    ...(typed === null ? {} : { contentType: typed }),
    bytes: new Uint8Array(await response.arrayBuffer())
  }
}

const held = (mountId) => {
  const mount = mounts.get(mountId)
  if (mount === undefined) throw refuse('invalid', 'not a mount of this source')
  return mount
}

window.orivonIntegration.provide('DATA_GATHERING_0_1', {
  mount: async (context, recordType, value, partition) => {
    if (recordType !== 'arw' || !ID.test(value)) throw refuse('invalid', 'not an Arweave transaction id')
    context.progress(HOSTILE_LINE)
    await new Promise((resolve) => { setTimeout(resolve, HOSTILE_HOLD_MS) })
    for (let chunk = 1; chunk <= CHUNKS - 2; chunk++) context.progress(`${String(chunk)} of ${String(CHUNKS)} chunks`, chunk / CHUNKS)
    // A source configured to read an address from the person's Ethereum nodes asks inside this call, so the node that answers is the one saying what it does.
    if (window.SOURCE_CONFIG.nested !== undefined) {
      const eth = await context.use('ETH_NET_0_1')
      if (eth === null) throw refuse('unavailable', 'no Ethereum node is granted to this source')
      await eth.getBalance(window.SOURCE_CONFIG.nested)
    }
    await fetch(window.SOURCE_CONFIG.gate, { signal: context.signal })
    context.progress(`${String(CHUNKS)} of ${String(CHUNKS)} chunks`, 1)
    minted++
    const mountId = `m${String(minted)}`
    mounts.set(mountId, { value, partition })
    return { mountId, identity: `arw:${value}`, pointers: [], ddoc: { status: 'met', refusals: [] } }
  },
  read: async (context, mountId, path, offset, length) => await read(held(mountId), path, offset, length, context.signal),
  report: async (_context, mountId) => {
    held(mountId)
    return { status: 'met', refusals: [] }
  }
})
