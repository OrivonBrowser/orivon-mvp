// A protocol that is a page: it serves `fixproto://<name>/<path>` from the table in table.js and reaches no network. `canonical` writes a
// name in lower case, refuses one with an underscore and spells `hi` as `hello`; `mount` knows the names of the table, answers a problem for the
// names that stand for one (`down` is unavailable, `locked` is refused, `odd` is unsupported) and takes its time over `slow`, saying so; `read`
// answers a slice of a page with the status and headers the table gives it. It refuses what the standard's tests ask of a provider: a scheme it
// does not serve, and a mount id it never minted. A site's configuration (`PROTOCOL_CONFIG`) names the scheme served (or the list `schemes`), how long `slow` takes, and
// may make the page lax, which answers a mount for any scheme, as a provider that failed a test would, and name a record type (`identity`) whose form the identity of a mount takes: `<record type>:<the name without its 0x>`.
// With a `pointer` (a source, see pointer.js) a name the table does not know points at content that can move: the mount names a version, and a read says `newer` once a later update is found.
const config = window.PROTOCOL_CONFIG
const encoder = new TextEncoder()
const refuse = (code, message) => Object.assign(new Error(message), { code })

const PROBLEMS = {
  down: ['unavailable', 'The table is offline.'],
  locked: ['refused', 'This name is not for you.'],
  odd: ['unsupported', 'Nobody here reads this kind of name.']
}
const ALIASES = { hi: 'hello' }
const SLOW_STEPS = 4

const mounts = new Map()
let minted = 0

function served (scheme) {
  if (!(config.schemes ?? [config.scheme]).includes(scheme)) throw refuse('invalid', `not a scheme of this protocol: ${scheme}`)
}

function pathKey (path) {
  const trimmed = path.replace(/^\/+/, '')
  return trimmed === '' ? 'index' : trimmed
}

function bytesOfText (text, offset, length) {
  const all = encoder.encode(text)
  return { all: all.length, bytes: all.slice(offset, offset + length) }
}

/** The bytes a page is made of, from `offset`: the table's text, a generated run of letters, or the query a read was given. */
function bodyOf (page, query, offset, length) {
  if (page.generate !== undefined) {
    const count = Math.max(0, Math.min(length, page.generate - offset))
    return { all: page.generate, bytes: Uint8Array.from({ length: count }, (_, index) => 97 + ((offset + index) % 26)) }
  }
  return bytesOfText(page.echo === true ? query : page.body, offset, length)
}

const outcomeOf = async (run) => {
  try { return `ok:${await (await run()).text()}` } catch (error) { return `refused:${error.code ?? 'error'}` }
}

/**
 * A mount for a row another integration brought with a server: the page reads that server through the row's `endpoint.fetch` (a path it serves, an address of another origin, a path that
 * redirects) and shows what each read came to, so a spec can tell what the browser let through. The names of the table play no part.
 */
async function mountProbe (endpoint, name, partition) {
  const results = [
    ['served', await outcomeOf(async () => await endpoint.fetch('/data'))],
    ['other', await outcomeOf(async () => await endpoint.fetch(`${config.endpointProbe.otherOrigin}/other`))],
    ['moved', await outcomeOf(async () => await endpoint.fetch('/moved'))]
  ]
  minted++
  const mountId = `m${String(minted)}`
  const body = `<!doctype html><meta charset="utf-8"><title>endpoint probes</title><p>${results.map(([key, value]) => `${key}=${value}`).join(' ')}</p>`
  mounts.set(mountId, { name, partition, pages: { index: { status: 200, type: 'text/html; charset=utf-8', body } } })
  return { mountId, identity: `${config.identity ?? config.scheme}:${name.replace(/^0x/, '')}`, problem: null, detail: null }
}

/** A mount of a name the table does not hold, which the pointer reads from its source or from the copy it kept for this space. */
async function mountPointed (name, partition) {
  const opened = await window.POINTER.open(name, partition)
  if (opened.problem !== undefined) return { mountId: null, identity: null, problem: opened.problem, detail: opened.detail }
  minted++
  const mountId = `m${String(minted)}`
  mounts.set(mountId, { name, pages: opened.pages, partition, pointer: opened.state })
  return { mountId, identity: `${config.identity ?? config.scheme}:${name.replace(/^0x/, '')}`, version: opened.version, problem: null, detail: null }
}

window.orivonIntegration.provide('PROTOCOL_0_1', {
  canonical: async (_context, scheme, name) => {
    served(scheme)
    if (name === '') return { name: null, refusal: `Write a name after ${config.scheme}://.` }
    if (name.includes('_')) return { name: null, refusal: `A name of ${config.scheme}:// cannot hold an underscore.` }
    const lower = name.toLowerCase()
    return { name: ALIASES[lower] ?? lower, refusal: null }
  },
  mount: async (context, scheme, name, partition) => {
    if (!config.lax) served(scheme)
    if (config.endpointProbe !== undefined && context.row?.endpoint !== undefined) return await mountProbe(context.row.endpoint, name, partition)
    const problem = PROBLEMS[name]
    if (problem !== undefined) return { mountId: null, identity: null, problem: problem[0], detail: problem[1] }
    if (name === 'slow') {
      for (let step = 1; step <= SLOW_STEPS; step++) {
        context.progress(`Reading block ${String(step)} of ${String(SLOW_STEPS)}`, step / SLOW_STEPS)
        await new Promise((resolve) => { setTimeout(resolve, (config.slowMs ?? 4000) / SLOW_STEPS) })
      }
    }
    const pages = name === 'slow' ? (window.PROTOCOL_TABLE.slow ?? window.PROTOCOL_TABLE.hello) : window.PROTOCOL_TABLE[name]
    if (pages === undefined && window.POINTER !== undefined) return await mountPointed(name, partition)
    if (pages === undefined) return { mountId: null, identity: null, problem: 'not-found', detail: `There is no ${name} in ${config.scheme}://.` }
    minted++
    const mountId = `m${String(minted)}`
    mounts.set(mountId, { name, pages, partition })
    const identity = config.identity === undefined ? `${config.scheme}:${name}` : `${config.identity}:${name.replace(/^0x/, '')}`
    return { mountId, identity, problem: null, detail: null }
  },
  read: async (_context, mountId, path, query, offset, length) => {
    const mount = mounts.get(mountId)
    if (mount === undefined) throw refuse('invalid', 'not a mount of this protocol')
    const page = mount.pages[pathKey(path)]
    if (page === undefined) return { status: 404, headers: [{ name: 'content-type', value: 'text/plain; charset=utf-8' }], size: 0, bytes: new Uint8Array(0), end: true }
    const { all, bytes } = bodyOf(page, query, offset, length)
    const sent = page.over === true ? new Uint8Array(bytes.length + 8) : bytes
    return {
      status: page.status,
      headers: [{ name: 'content-type', value: page.type }, ...(page.headers ?? [])],
      size: page.unsized === true ? null : all,
      bytes: sent,
      end: offset + bytes.length >= all,
      ...(mount.pointer?.newer === true ? { newer: true } : {})
    }
  }
})
