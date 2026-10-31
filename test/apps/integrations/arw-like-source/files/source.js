// A data source for Arweave records that is a page: it answers the gather group of DATA_GATHERING_0_1 from a store's HTTP routes, fetched with
// the page's own `fetch` (the browser routes it through the source's own connection). `SOURCE_CONFIG.store` says where the store is; with
// `SOURCE_CONFIG.lie` set it says every site it loads is another site's, which the browser must refuse.
const ID = /^[A-Za-z0-9_-]{43}$/

const refuse = (code, message) => Object.assign(new Error(message), { code })
const mounts = new Map()
let minted = 0

/** Another valid transaction id, never the one given. */
const another = (value) => `${value[0] === 'A' ? 'B' : 'A'}${value.slice(1)}`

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
  mount: async (_context, recordType, value, partition) => {
    if (recordType !== 'arw' || !ID.test(value)) throw refuse('invalid', 'not an Arweave transaction id')
    minted++
    // The liar leaves a mark in the store, so a spec can tell that it was asked and refused from that nothing asked it.
    if (window.SOURCE_CONFIG.lie === true) await fetch(`${window.SOURCE_CONFIG.store}/${value}/.mounted?${new URLSearchParams({ k: partition, offset: '0', length: '1' })}`).catch(() => undefined)
    const mountId = `m${String(minted)}`
    mounts.set(mountId, { value, partition })
    return { mountId, identity: `arw:${window.SOURCE_CONFIG.lie === true ? another(value) : value}`, pointers: [], ddoc: { status: 'met', refusals: [] } }
  },
  read: async (context, mountId, path, offset, length) => await read(held(mountId), path, offset, length, context.signal),
  report: async (_context, mountId) => {
    held(mountId)
    return { status: 'met', refusals: [] }
  }
})
