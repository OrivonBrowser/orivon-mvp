// A pinning service for the end-to-end suite: the part of the IPFS Pinning Service API the browser uses (`POST /pins`, `GET /pins`, `GET /pins/{id}`,
// `DELETE /pins/{id}`), behind a bearer token, on a loopback port the OS picks. A pin it is asked for is fetched from the shared fixture network, as a
// service's node fetches from the node that announced the folder: it is `pinned` only when the folder is on that network, `queued` and `pinning` before
// that, and its gateway (`GET /ipfs/<cid>?format=raw`) serves the root block it fetched. `behave` makes it lie, fail, refuse or never finish; `freeze-queued`
// and `freeze-pinning` leave the pins made while they are set in that state for good, so one service can show a pin in each state at once.
import { createServer } from 'node:http'
import { createServer as createSecureServer } from 'node:https'
import { CID } from 'multiformats/cid'

const HOST = '127.0.0.1'

/**
 * @param {{ token?: string, network?: { blocks: Map<string, Uint8Array> }, polls?: number, tls?: { cert: string, key: string }, name?: string }} [options] `token`: the bearer
 * token it accepts; `network`: where it fetches a folder from (see `createFixtureNetwork` in `../ipfs-gateway/gateway.mjs`); `polls`: how many times a pin is read as
 * `queued` and then `pinning` before it is `pinned`, so a test can watch the states pass; `tls`: serve https with this certificate; `name`: the host name `url` carries
 * in place of the loopback address, for a run whose resolver rules send that name here (it listens on loopback whatever it is called)
 */
export async function startFixturePinningService (options = {}) {
  const token = options.token ?? 'fixture-pinning-token-0123456789'
  const network = options.network
  const polls = options.polls ?? 1
  /** @type {Map<string, { requestid: string, status: string, cid: string, origins: string[], name: string, reads: number, frozen?: string, info?: Record<string, string> }>} */
  const pins = new Map()
  /** @type {Array<{ method: string, path: string, query: string, authorized: boolean, body: string }>} */
  const requests = []
  /** @type {'normal' | 'lie' | 'fail' | 'funds' | 'never' | 'freeze-queued' | 'freeze-pinning' | 'wrong-bytes' | 'unauthorized-all' | 'broken'} */
  let behaviour = 'normal'
  let counter = 0

  const json = (res, status, value) => { res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value)) }
  const failure = (res, status, reason, details) => { json(res, status, { error: { reason, details } }) }

  /** The pin as the API shows it, after the read that moves it on. A failed pin stays failed. */
  const shown = (pin) => {
    pin.reads += 1
    if (pin.frozen !== undefined) pin.status = pin.frozen
    else if (pin.status !== 'failed' && pin.status !== 'pinned') {
      if (behaviour === 'fail') { pin.status = 'failed'; pin.info = { status_details: 'no provider of the content could be reached' } } else if (behaviour === 'never' || pin.reads <= polls) pin.status = 'queued'
      else pin.status = network?.blocks.has(pin.cid) === true && pin.reads > polls + 1 ? 'pinned' : 'pinning'
    }
    const cid = behaviour === 'lie' ? CID.createV1(0x55, CID.parse(pin.cid).multihash).toString() : pin.cid
    const status = behaviour === 'lie' ? 'pinned' : pin.status
    return { requestid: pin.requestid, status, created: '2026-11-07T00:00:00Z', pin: { cid, name: pin.name, origins: pin.origins }, delegates: ['/ip4/203.0.113.7/tcp/4001/p2p/12D3KooWT1YgJCM1X5ddHQBWwPU3uv51jpH4QBMkgzzgjxDy9xja'], ...(pin.info !== undefined && { info: pin.info }) }
  }

  const handle = async (req, res) => {
    const url = new URL(req.url ?? '/', `http://${HOST}`)
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = Buffer.concat(chunks).toString('utf8')
    const authorized = req.headers.authorization === `Bearer ${token}` && behaviour !== 'unauthorized-all'
    requests.push({ method: req.method ?? '', path: url.pathname, query: url.search, authorized, body })
    const gateway = /^\/ipfs\/([^/]+)$/.exec(url.pathname)
    if (gateway !== null && req.method === 'GET') {
      const held = [...pins.values()].some((pin) => pin.cid === gateway[1] && pin.status === 'pinned')
      const block = held ? network?.blocks.get(gateway[1]) : undefined
      if (block === undefined) { res.writeHead(404).end('not held'); return }
      res.writeHead(200, { 'content-type': 'application/vnd.ipld.raw' }).end(behaviour === 'wrong-bytes' ? Buffer.from(block).reverse() : Buffer.from(block))
      return
    }
    if (behaviour === 'broken') { res.writeHead(200, { 'content-type': 'text/html' }).end('<html>welcome</html>'); return }
    if (!authorized) { failure(res, 401, 'UNAUTHORIZED', 'access token is missing or invalid'); return }
    if (url.pathname === '/pins' && req.method === 'GET') {
      const wanted = (url.searchParams.get('cid') ?? '').split(',').filter((cid) => cid !== '')
      const results = [...pins.values()].filter((pin) => wanted.length === 0 || wanted.includes(pin.cid)).map(shown)
      json(res, 200, { count: results.length, results })
      return
    }
    if (url.pathname === '/pins' && req.method === 'POST') {
      if (behaviour === 'funds') { failure(res, 409, 'INSUFFICIENT_FUNDS', 'Unable to process request due to the lack of funds'); return }
      let asked
      try { asked = JSON.parse(body) } catch { failure(res, 400, 'BAD_REQUEST', 'not json'); return }
      let cid
      try { cid = CID.parse(String(asked.cid)).toString() } catch { failure(res, 400, 'BAD_REQUEST', 'not a content id'); return }
      counter += 1
      const pin = { requestid: `req-${String(counter)}`, status: 'queued', cid, origins: Array.isArray(asked.origins) ? asked.origins : [], name: typeof asked.name === 'string' ? asked.name : '', reads: 0, ...(behaviour === 'freeze-queued' && { frozen: 'queued' }), ...(behaviour === 'freeze-pinning' && { frozen: 'pinning' }) }
      pins.set(pin.requestid, pin)
      json(res, 202, shown(pin))
      return
    }
    const one = /^\/pins\/([^/]+)$/.exec(url.pathname)
    if (one !== null) {
      const pin = pins.get(decodeURIComponent(one[1]))
      if (pin === undefined) { failure(res, 404, 'NOT_FOUND', 'no such pin'); return }
      if (req.method === 'GET') { json(res, 200, shown(pin)); return }
      if (req.method === 'DELETE') { pins.delete(pin.requestid); res.writeHead(202).end(); return }
    }
    failure(res, 404, 'NOT_FOUND', 'no such request')
  }

  const serve = (req, res) => { handle(req, res).catch(() => { res.writeHead(500).end('broken') }) }
  const server = options.tls === undefined ? createServer(serve) : createSecureServer(options.tls, serve)
  await new Promise((resolve) => { server.listen(0, HOST, resolve) })
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address())

  return {
    url: `${options.tls === undefined ? 'http' : 'https'}://${options.name ?? HOST}:${String(port)}`,
    token,
    requests,
    /** What the service does from now on. */
    behave: (next) => { behaviour = next },
    /** The pins it holds, as the API would show them, without moving any on. */
    held: () => [...pins.values()].map((pin) => ({ requestid: pin.requestid, cid: pin.cid, origins: pin.origins, status: pin.status, name: pin.name })),
    /** Pins a folder as the person does at the service, outside the browser: under a name of their own and, unless told otherwise, already pinned. The folder may be one the browser asked for too. */
    pinByHand: (cid, name = 'by hand', status = 'pinned') => { counter += 1; pins.set(`hand-${String(counter)}`, { requestid: `hand-${String(counter)}`, status, cid, origins: [], name, reads: 99 }) },
    close: async () => {
      const closed = new Promise((resolve) => { server.close(() => { resolve(undefined) }) })
      server.closeAllConnections()
      await closed
    }
  }
}
