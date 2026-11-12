// A protocol that is a page: it serves `fixproto://<name>/<path>` from the table in table.js and reaches no network. `canonical` writes a
// name in lower case and refuses one with an underscore; `mount` knows the names of the table; `read` answers a slice of a page. It
// refuses what the standard's tests ask of a provider: a scheme it does not serve, and a mount id it never minted. A site's
// configuration (`PROTOCOL_CONFIG`) names the scheme served and may make the page lax, which answers a mount for any scheme, as a
// provider that failed a test would.
const config = window.PROTOCOL_CONFIG
const encoder = new TextEncoder()
const refuse = (code, message) => Object.assign(new Error(message), { code })

const mounts = new Map()
let minted = 0

function served (scheme) {
  if (scheme !== config.scheme) throw refuse('invalid', `not a scheme of this protocol: ${scheme}`)
}

function pathKey (path) {
  const trimmed = path.replace(/^\/+/, '')
  return trimmed === '' ? 'index' : trimmed
}

window.orivonIntegration.provide('PROTOCOL_0_1', {
  canonical: async (_context, scheme, name) => {
    served(scheme)
    if (name === '') return { name: null, refusal: `Write a name after ${config.scheme}://.` }
    if (name.includes('_')) return { name: null, refusal: `A name of ${config.scheme}:// cannot hold an underscore.` }
    return { name: name.toLowerCase(), refusal: null }
  },
  mount: async (_context, scheme, name, partition) => {
    if (!config.lax) served(scheme)
    if (window.PROTOCOL_TABLE[name] === undefined) return { mountId: null, identity: null, problem: 'not-found', detail: `There is no ${name} in ${config.scheme}://.` }
    minted++
    const mountId = `m${String(minted)}`
    mounts.set(mountId, { name, partition })
    return { mountId, identity: `${config.scheme}:${name}`, problem: null, detail: null }
  },
  read: async (_context, mountId, path, _query, offset, length) => {
    const mount = mounts.get(mountId)
    if (mount === undefined) throw refuse('invalid', 'not a mount of this protocol')
    const page = window.PROTOCOL_TABLE[mount.name][pathKey(path)]
    if (page === undefined) return { status: 404, headers: [{ name: 'content-type', value: 'text/plain; charset=utf-8' }], size: 0, bytes: new Uint8Array(0), end: true }
    const all = encoder.encode(page.body)
    const bytes = all.slice(offset, offset + length)
    return { status: page.status, headers: [{ name: 'content-type', value: page.type }], size: all.length, bytes, end: offset + bytes.length >= all.length }
  }
})
