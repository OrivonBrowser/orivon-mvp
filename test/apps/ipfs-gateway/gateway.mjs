// A trustless IPFS gateway for the end-to-end suite, serving sites whose
// DAGs are built when it starts. It speaks `?format=raw` for blocks,
// `?format=ipns-record` for the signed IPNS records it publishes (and a name service's `/name/<key>` for the same records), and the
// JSON form of DNS-over-HTTPS for DNSLink TXT records, logs every request,
// and can flip a byte in any file's block so a test can watch the verifier
// refuse it. Plain HTTP on loopback, on a port the OS picks, or HTTPS with a certificate the test names.
import { createServer } from 'node:http'
import { createServer as createTlsServer } from 'node:https'
import { generateKeyPair } from '@libp2p/crypto/keys'
import { importer } from 'ipfs-unixfs-importer'
import * as dagPb from '@ipld/dag-pb'
import { createIPNSRecord, marshalIPNSRecord } from 'ipns'
import { base36 } from 'multiformats/bases/base36'
import { CID } from 'multiformats/cid'
import { createNameRoutes } from './name-routes.mjs'
import { pinnedBlocks } from './pinned-blocks.mjs'
import { readCar } from './car-reader.mjs'
import { createProviderRoutes } from './provider-routes.mjs'

const HOST = '127.0.0.1'
/** The address a provided root says it can be fetched from, as the node names one (a circuit through the relay the person set). */
export const FIXTURE_ORIGIN = '/ip4/203.0.113.7/tcp/4001/p2p/12D3KooWT1YgJCM1X5ddHQBWwPU3uv51jpH4QBMkgzzgjxDy9xja/p2p-circuit/p2p/12D3KooWRBhwfeP2Y4TCx1SvPqJGdfPpDGPZy1BnrrHKYCbPAYuR'

/**
 * What Orivon's IPFS node advertises in `x-orivon-node-features` on a start without `--publish` and with a key argument, which is every start of its pinned build: it
 * adds, pins and imports, keeps keys sealed and names with them, keeps a record somebody else signed, says who provides a content id and that a name has no record
 * only when it looked, makes a record valid for a lifetime, and answers the publish of a name its key signs before the walk has finished. It has no announce routes and cannot be dialled, so it names neither `provide` nor `addresses`.
 */
export const PLAIN_START_FEATURES = 'add,pin,car,ipns,sealed-keys,providers,ipns-put,ipns-not-found-checked,ipns-put-once,ipns-put-background,ipns-lifetime,ipns-publish-background'

/** What the same node advertises once it is started with `--publish` (and, to punch a hole, `--punch-port`): the words above and the announce routes, the address it can be dialled at and `punch`. */
export const PUBLISHING_START_FEATURES = `${PLAIN_START_FEATURES},provide,addresses,punch`

/**
 * The part of the network a published site reaches, as one object that several fixture nodes share: the blocks of every root a node announces
 * and the IPNS records it publishes. A node given `network` serves what another announced, as a peer that found it through the relay would;
 * a node with none has no peer to announce to, as a node with no relay has none.
 * @returns {{ blocks: Map<string, Uint8Array>, records: Map<string, Uint8Array>, announced: Map<string, string[]> }}
 */
export function createFixtureNetwork () {
  return { blocks: new Map(), records: new Map(), announced: new Map() }
}

/**
 * @param {Record<string, Record<string, string | Uint8Array> | string | Uint8Array>} sites site name -> path -> content (text, or bytes for a binary file); a string or bytes is a site whose root is that one file
 * @param {{ network?: ReturnType<typeof createFixtureNetwork>, importCapBytes?: number, pinCapBytes?: number, dnslinks?: Record<string, string>, ipnsKeys?: string[], blockDelayMs?: number, linkBytesPerSecond?: number, hang?: boolean, features?: string, keysLocked?: boolean, reachable?: boolean, punch?: string, tls?: { cert: string, key: string }, named?: { cert: string, key: string }, port?: number, spaceReads?: boolean }} [options] `features`: what `GET /health` advertises in `x-orivon-node-features` (`add,pin` for a node that can add and keep content; unset, for a node without those features, none), and with `add`, `pin` or `car` the node's `/orivon/*` requests are answered (`car` imports a CAR, which may leave out blocks the partition already keeps pinned, and over `importCapBytes` bytes of its own blocks, or `pinCapBytes` bytes in all, it answers 507); `provide`/`ipns` in `features` answer the node's announce and name routes (with both, `/health` also says `sealed-keys`, as a node that publishes does; the key routes need `x-orivon-keys`, the scope the keys are kept under, which is not the cache partition; `GET /orivon/publishing` counts what it holds; `ipns-lifetime` makes a published record valid for the `lifetimeSeconds` the request names, and `ipns-put` answers the routes that keep a record somebody else signed, see `name-routes.mjs`), and `network` is where an announce, a name and a put go (see `createFixtureNetwork`); `keysLocked`: every key route answers `503 {"error":"keys-locked"}` and `/orivon/publishing` says `locked`, as a node whose key file was sealed by another secret does; `dnslinks`: DNS name -> the site whose root its DNSLink names; `ipnsKeys`: sites to publish under a fresh signed IPNS key each (`keys` names them); `blockDelayMs`: how long each block answer waits, as a slow gateway's do; `linkBytesPerSecond`: a link of that speed shared by every block answer, so each is sent only after the ones before it, as one slow connection would; `reachable`: what `GET /orivon/provided` says of being dialled (a node on a shared network is reached); `punch`: the word a node started with `--punch-port` gives there (`checking`, `ready`, `symmetric-nat` or `no-public-relay`), and with it `GET /orivon/publishing` carries the counts of hole punching, none for a node that does not punch; `hang`: answer nothing at all, as a dead gateway behind a proxy does; `spaceReads`: a block read that names a space (`x-orivon-partition`) is answered only for a block under a root that space pins, as a node that keeps each site's blocks apart does; `tls`: serve over HTTPS with this certificate and key (`url` then starts with `https://`), as a gateway an installed integration names must be
 */
export async function startFixtureGateway (sites, options = {}) {
  /** @type {Map<string, Uint8Array>} */
  const blocks = new Map()
  /** @type {Record<string, string>} */
  const roots = {}
  /** @type {Map<string, string>} site/path -> the CID of that file's root block */
  const files = new Map()
  const store = { put: async (cid, bytes) => { blocks.set(cid.toString(), bytes); return cid } }

  for (const [site, contents] of Object.entries(sites)) {
    if (typeof contents === 'string' || contents instanceof Uint8Array) {
      for await (const entry of importer([{ content: typeof contents === 'string' ? new TextEncoder().encode(contents) : contents }], store, { cidVersion: 1, rawLeaves: true })) roots[site] = entry.cid.toString()
      continue
    }
    const candidates = Object.entries(contents).map(([path, content]) => ({ path, content: typeof content === 'string' ? new TextEncoder().encode(content) : content }))
    for await (const entry of importer(candidates, store, { wrapWithDirectory: true, cidVersion: 1, rawLeaves: true })) {
      if (entry.path === '') roots[site] = entry.cid.toString()
      else files.set(`${site}/${entry.path}`, entry.cid.toString())
    }
  }

  /** @type {Record<string, string>} site -> the IPNS key naming it */
  const keys = {}
  /** @type {Map<string, Uint8Array>} */
  const ipnsRecords = new Map()
  /** @type {Map<string, { key: Awaited<ReturnType<typeof generateKeyPair>>, name: string, sequence: bigint }>} site -> the key that names it, and the newest record's sequence */
  const ipnsState = new Map()
  for (const site of options.ipnsKeys ?? []) {
    const key = await generateKeyPair('Ed25519')
    const name = CID.createV1(0x72, key.publicKey.toMultihash()).toString(base36)
    ipnsRecords.set(name, marshalIPNSRecord(await createIPNSRecord(key, `/ipfs/${roots[site]}`, 1n, 60 * 60 * 1000)))
    ipnsState.set(site, { key, name, sequence: 1n })
    keys[site] = name
  }

  const requests = []
  const tampered = new Set()
  /** @type {Map<string, Set<string>>} partition key -> the CIDs it has pinned */
  const pinned = new Map()
  /** @type {Map<string, Map<string, number | null>>} partition key -> the CIDs it announces, and when a peer took the record */
  const provided = new Map()
  /** @type {Map<string, Map<string, { key: Awaited<ReturnType<typeof generateKeyPair>>, name: string, cid: string | null, sequence: number | null, published: number | null }>>} key scope (`x-orivon-keys`) -> its IPNS keys by label */
  const scopeKeys = new Map()
  let keysLocked = options.keysLocked === true
  /** The head of every request, in order: what a test reads to see which headers a kind of request carries. */
  const calls = []
  const { network } = options
  const names = createNameRoutes({ network, features: () => features })
  const publishes = []
  const providers = createProviderRoutes()
  /** What `GET /orivon/provided` says of being dialled: a node on a shared network is reached, unless a suite says otherwise. */
  let reachable = options.reachable ?? network !== undefined
  /** What a node started with `--punch-port` says of punching: `off` for one that was not. */
  let punch = options.punch ?? 'off'
  const punchCounts = { relaysKnown: 0, relaysHeld: 0, punched: 0, failed: 0 }
  /** The root and every block the root reaches, in the order a walk finds them. */
  const dagOf = (root) => {
    const order = [root]
    const seen = new Set(order)
    for (const cid of order) {
      const data = blocks.get(cid)
      if (data !== undefined && CID.parse(cid).code === dagPb.code) for (const link of dagPb.decode(data).Links) if (!seen.has(link.Hash.toString())) { seen.add(link.Hash.toString()); order.push(link.Hash.toString()) }
    }
    return order
  }
  /** The CID the next add answers instead of the one its bytes have, as a node that names content wrongly would. */
  let nextAddLie
  let nextImportLie
  let features = options.features ?? ''
  /** @type {Map<string, { status: number, times: number }>} block -> the next answers it fails with */
  const failures = new Map()
  /** @type {Map<string, { ms: number, times: number }>} block -> the next answers it holds back, and for how long */
  const delays = new Map()
  /** @type {Map<string, Promise<void>>} block -> what every answer of it waits for */
  const holds = new Map()
  const { linkBytesPerSecond } = options
  /** When the shared link, if there is one, is next free. */
  let linkFreeAt = 0

  const sizeOf = (cid) => {
    const bytes = blocks.get(cid)
    return bytes === undefined ? 0 : bytes.length
  }

  /** What `GET /health` advertises: a node that can announce and name also keeps its keys sealed. */
  const advertised = () => features.includes('provide') && features.includes('ipns') && !features.includes('sealed-keys') ? `${features},sealed-keys` : features

  /** The requests of a node that adds and keeps content, kept per partition (the `x-orivon-partition` key every one carries), and of the keys, kept per scope (`x-orivon-keys`). */
  const keep = async (req, res, url) => {
    const partition = req.headers['x-orivon-partition']
    const scope = req.headers['x-orivon-keys']
    const json = (status, value) => { res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value)) }
    if (url.pathname === '/orivon/publishing' && req.method === 'GET' && features.includes('ipns')) {
      let roots = 0
      for (const own of provided.values()) roots += own.size
      let names = 0
      for (const own of scopeKeys.values()) for (const row of own.values()) if (row.cid !== null) names += 1
      json(200, { keys: keysLocked ? 'locked' : 'memory', plainLeft: false, roots, names, republishes: { ok: 0, 'no-peer': 0, failed: 0, skipped: 0 }, ...(punch === 'off' ? {} : { punch: { state: punch, ...punchCounts } }) })
      return
    }
    if (features.includes('providers') && await providers.answer(req.method, url, json)) return
    // The key routes work on the scope and need no partition to list or make a key; naming one points it at a root pinned in the partition.
    // `ipns-put` keeps records somebody else signed: no key scope and no partition, as the node's own route takes none.
    if ((features.includes('ipns-put') && /^\/orivon\/ipns\/(put|kept)(\/|$)/.test(url.pathname)) || (features.includes('addresses') && url.pathname === '/orivon/addresses')) {
      const sent = []
      for await (const chunk of req) sent.push(chunk)
      if (await names.answer(req, url, Buffer.concat(sent), json)) return
    }
    const keyRoute = url.pathname.startsWith('/orivon/ipns/')
    if (!keyRoute || url.pathname === '/orivon/ipns/publish') {
      if (typeof partition !== 'string' || partition === '') { res.writeHead(400).end('no partition'); return }
    }
    if (keyRoute && features.includes('ipns')) {
      if (typeof scope !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(scope)) { res.writeHead(400).end('no key scope'); return }
      if (keysLocked) { json(503, { error: 'keys-locked' }); return }
    }
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = Buffer.concat(chunks)
    const kept = pinned.get(partition) ?? new Set()
    if (typeof partition === 'string') pinned.set(partition, kept)
    if (url.pathname === '/orivon/add' && req.method === 'POST' && features.includes('add')) {
      if (body.length > 1024 * 1024) { res.writeHead(413).end('too large'); return }
      let cid
      for await (const entry of importer([{ content: body }], store, { cidVersion: 1, rawLeaves: true })) cid = entry.cid.toString()
      const answered = nextAddLie ?? cid
      nextAddLie = undefined
      json(200, { cid: answered })
      return
    }
    if (url.pathname === '/orivon/import' && req.method === 'POST' && features.includes('car')) {
      let car
      // The blocks this partition already keeps pinned: a CAR may leave them out, so a folder past one CAR comes in parts.
      const have = pinnedBlocks(kept, blocks)
      try {
        car = await readCar(new Uint8Array(body))
        const order = [car.root]
        const seen = new Set(order)
        for (const cid of order) {
          const data = car.sections.get(cid) ?? (have.has(cid) ? blocks.get(cid) : undefined)
          if (data === undefined) throw new Error('the CAR lacks a block the root reaches')
          if (CID.parse(cid).code === dagPb.code) for (const link of dagPb.decode(data).Links) if (!seen.has(link.Hash.toString())) { seen.add(link.Hash.toString()); order.push(link.Hash.toString()) }
        }
        car.order = order.filter((cid) => car.sections.has(cid))
        if (car.order.length !== car.sections.size) throw new Error('the CAR carries blocks the root does not reach')
        car.reached = order
      } catch (error) {
        res.writeHead(400).end(String(error))
        return
      }
      const total = car.order.reduce((sum, cid) => sum + car.sections.get(cid).length, 0)
      if (total > (options.importCapBytes ?? 32 * 1024 * 1024)) { res.writeHead(507).end('over the cap'); return }
      // What a partition keeps in all is bounded too: its pins before, and the blocks of this CAR the pins do not already hold.
      let held = 0
      for (const cid of have) held += sizeOf(cid)
      if (held + car.order.filter((cid) => !have.has(cid)).reduce((sum, cid) => sum + car.sections.get(cid).length, 0) > (options.pinCapBytes ?? 512 * 1024 * 1024)) { res.writeHead(507).end('over what one site keeps'); return }
      for (const cid of car.order) blocks.set(cid, car.sections.get(cid))
      kept.add(car.root)
      const answered = nextImportLie ?? car.root
      nextImportLie = undefined
      json(200, { cid: answered, blocks: car.order.length, bytes: total })
      return
    }
    const pin = /^\/orivon\/pin\/([^/]+)$/.exec(url.pathname)
    if (pin !== null && features.includes('pin')) {
      const cid = CID.parse(pin[1]).toString()
      if (req.method === 'DELETE') { kept.delete(cid); res.writeHead(204).end(); return }
      if (req.method === 'POST') {
        if (!blocks.has(cid)) { res.writeHead(404).end('not found'); return }
        kept.add(cid)
        json(200, { cid, blocks: 1, bytes: sizeOf(cid) })
        return
      }
    }
    if (url.pathname === '/orivon/pins' && req.method === 'GET' && features.includes('pin')) {
      json(200, { pins: [...kept].map((cid) => ({ cid, blocks: 1, bytes: sizeOf(cid) })) })
      return
    }
    const provide = /^\/orivon\/provide\/([^/]+)$/.exec(url.pathname)
    if (provide !== null && features.includes('provide')) {
      const cid = CID.parse(provide[1]).toString()
      const own = provided.get(partition) ?? new Map()
      provided.set(partition, own)
      if (req.method === 'DELETE') {
        if (!own.delete(cid)) { res.writeHead(404).end('not provided'); return }
        if (network !== undefined) {
          for (const block of network.announced.get(cid) ?? []) network.blocks.delete(block)
          network.announced.delete(cid)
        }
        json(200, { cid, provided: false })
        return
      }
      if (req.method === 'POST') {
        if (!kept.has(cid)) { res.writeHead(404).end('not pinned'); return }
        if (network === undefined) { res.writeHead(503).end('this node has no DHT to announce on'); return }
        const reached = dagOf(cid)
        for (const block of reached) network.blocks.set(block, blocks.get(block))
        network.announced.set(cid, reached)
        own.set(cid, Date.now())
        json(202, { cid, blocks: reached.length, bytes: reached.reduce((sum, block) => sum + sizeOf(block), 0) })
        return
      }
    }
    if (url.pathname === '/orivon/provided' && req.method === 'GET' && features.includes('provide')) {
      json(200, { provided: [...(provided.get(partition) ?? new Map())].map(([cid, announced]) => ({ cid, announced, origins: [FIXTURE_ORIGIN] })), reachable, punch, capRoots: 1024 })
      return
    }
    if (url.pathname === '/orivon/ipns/keys' && features.includes('ipns')) {
      const own = scopeKeys.get(scope) ?? new Map()
      scopeKeys.set(scope, own)
      if (req.method === 'GET') {
        json(200, { keys: [...own].map(([label, row]) => ({ label, name: row.name, cid: row.cid, sequence: row.sequence, published: row.published })) })
        return
      }
      if (req.method === 'POST') {
        const { label } = JSON.parse(body.toString('utf8'))
        if (typeof label !== 'string' || !/^[A-Za-z0-9_.-]{1,64}$/.test(label)) { res.writeHead(400).end('bad label'); return }
        if (!own.has(label)) {
          const key = await generateKeyPair('Ed25519')
          own.set(label, { key, name: CID.createV1(0x72, key.publicKey.toMultihash()).toString(base36), cid: null, sequence: null, published: null })
        }
        json(200, { label, name: own.get(label).name })
        return
      }
    }
    const removal = /^\/orivon\/ipns\/keys\/([^/]+)$/.exec(url.pathname)
    if (removal !== null && req.method === 'DELETE' && features.includes('ipns')) {
      const label = decodeURIComponent(removal[1])
      if (scopeKeys.get(scope)?.delete(label) !== true) { res.writeHead(404).end('no such key'); return }
      json(200, { label, deleted: true })
      return
    }
    if (url.pathname === '/orivon/ipns/publish' && req.method === 'POST' && features.includes('ipns')) {
      const { label, cid: asked, lifetimeSeconds, background } = JSON.parse(body.toString('utf8'))
      const row = scopeKeys.get(scope)?.get(label)
      const cid = CID.parse(asked).toString()
      if (row === undefined) { res.writeHead(404).end('no such key'); return }
      if (!kept.has(cid)) { res.writeHead(404).end('not pinned'); return }
      // A node with `ipns-publish-background` asked for it answers once the record is signed and kept, `pending` while no peer has taken it, as the put route does; without it, no peer is a 504.
      const early = background === true && features.includes('ipns-publish-background')
      if (network === undefined && !early) { res.writeHead(504).end('no peer took the record'); return }
      const waiting = early && (network === undefined || names.pending())
      const sequence = (row.sequence ?? 0) + 1
      // A node with `ipns-lifetime` makes the record valid as long as it was asked; one without ignores the field, as a node of an older build does.
      const lifetimeMs = features.includes('ipns-lifetime') && Number.isSafeInteger(lifetimeSeconds) ? lifetimeSeconds * 1000 : 60 * 60 * 1000
      const record = marshalIPNSRecord(await createIPNSRecord(row.key, `/ipfs/${cid}`, BigInt(sequence), lifetimeMs))
      ipnsRecords.set(row.name, record)
      publishes.push({ name: row.name, background: early })
      if (!waiting) network.records.set(row.name, record)
      else if (network !== undefined) names.later(() => { network.records.set(row.name, record) })
      Object.assign(row, { cid, sequence, published: Date.now() })
      json(200, { name: row.name, cid, sequence, validUntil: Math.floor((Date.now() + lifetimeMs) / 1000), peers: waiting ? 0 : 1, ...(early && { put: waiting ? 'pending' : 'done' }) })
      return
    }
    res.writeHead(404).end('no such request')
  }

  /** Block requests being answered now, and the most there have been at once. */
  let blocksOpen = 0
  let blocksPeak = 0

  const handle = (req, res) => {
    const url = new URL(req.url ?? '/', `http://${HOST}`)
    requests.push(`${url.pathname}${url.search}`)
    calls.push({ method: req.method, path: url.pathname, partition: req.headers['x-orivon-partition'], keys: req.headers['x-orivon-keys'] })
    if (options.hang === true) return
    if (url.pathname === '/health') {
      res.writeHead(200, advertised() === '' ? {} : { 'x-orivon-node-features': advertised() }).end('ok')
      return
    }
    if (url.pathname.startsWith('/orivon/')) {
      keep(req, res, url).catch(() => { res.writeHead(500).end('broken') })
      return
    }
    const ipns = /^\/ipns\/([^/]+)$/.exec(url.pathname)
    if (ipns !== null && url.searchParams.get('format') === 'ipns-record') {
      const record = ipnsRecords.get(ipns[1]) ?? network?.records.get(ipns[1])
      if (record === undefined) { res.writeHead(404).end('not found'); return }
      res.writeHead(200, { 'content-type': 'application/vnd.ipfs.ipns-record' }).end(Buffer.from(record))
      return
    }
    // A name service's form of the same record (`/name/<key>`, a JSON body holding the record in base64), which the reader asks beside the gateways while the person allows it.
    const named = /^\/name\/([^/]+)$/.exec(url.pathname)
    if (named !== null) {
      const record = ipnsRecords.get(named[1]) ?? network?.records.get(named[1])
      if (record === undefined) { res.writeHead(404).end('not found'); return }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ record: Buffer.from(record).toString('base64') }))
      return
    }
    const raw = /^\/ipfs\/([^/]+)$/.exec(url.pathname)
    if (raw !== null && url.searchParams.get('format') === 'raw') {
      blocksOpen += 1
      blocksPeak = Math.max(blocksPeak, blocksOpen)
      res.once('close', () => { blocksOpen -= 1 })
      const key = CID.parse(raw[1]).toString()
      const block = blocks.get(key) ?? network?.blocks.get(key)
      if (block === undefined) { res.writeHead(404).end('not found'); return }
      // A node whose blocks belong to the space that kept them: a request that names a space is answered only a block of what that space pins.
      const space = req.headers['x-orivon-partition']
      if (options.spaceReads === true && typeof space === 'string' && !pinnedBlocks(pinned.get(space) ?? new Set(), blocks).has(key)) { res.writeHead(404).end('not in this space'); return }
      const scheduled = failures.get(key)
      if (scheduled !== undefined && scheduled.times > 0) {
        scheduled.times -= 1
        res.writeHead(scheduled.status).end('unwell')
        return
      }
      const body = Buffer.from(block)
      if (tampered.has(key)) body[body.length - 1] ^= 0x01
      const send = () => { res.writeHead(200, { 'content-type': 'application/vnd.ipld.raw' }).end(body) }
      const answer = linkBytesPerSecond === undefined
        ? send
        : () => {
            const start = Math.max(Date.now(), linkFreeAt)
            linkFreeAt = start + (body.length / linkBytesPerSecond) * 1000
            setTimeout(send, linkFreeAt - Date.now())
          }
      const gate = holds.get(key)
      const held = delays.get(key)
      if (gate !== undefined) {
        void gate.then(answer)
      } else if (held !== undefined && held.times > 0) {
        held.times -= 1
        setTimeout(answer, held.ms)
      } else if (options.blockDelayMs === undefined) answer()
      else setTimeout(answer, options.blockDelayMs)
      return
    }
    if (url.pathname === '/dns-query') {
      const name = url.searchParams.get('name') ?? ''
      const site = options.dnslinks?.[name.replace(/^_dnslink\./, '')]
      const answer = site === undefined ? [] : [{ type: 16, data: `"dnslink=/ipfs/${roots[site]}"` }]
      res.writeHead(200, { 'content-type': 'application/dns-json' }).end(JSON.stringify({ Status: 0, Answer: answer }))
      return
    }
    res.writeHead(400).end('not a trustless request')
  }
  const server = options.tls === undefined ? createServer(handle) : createTlsServer(options.tls, handle)
  await new Promise((resolve) => { server.listen(options.port ?? 0, HOST, resolve) })
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address())
  // The same answers over HTTPS on a second port, for the names an integration declares (`named`): the shell dials the real name and a remap (`ORIVON_TEST_INTEGRATION_SERVERS`) lands here.
  const named = options.named === undefined ? undefined : createTlsServer(options.named, handle)
  if (named !== undefined) await new Promise((resolve) => { named.listen(0, HOST, resolve) })
  const tlsPort = named === undefined ? undefined : /** @type {import('node:net').AddressInfo} */ (named.address()).port

  return {
    url: `${options.tls === undefined ? 'http' : 'https'}://${HOST}:${String(port)}`,
    /** The loopback port `url` is on, and the port of the HTTPS listener `named` adds (undefined without it). */
    port,
    tlsPort,
    roots,
    keys,
    requests,
    /** The most block requests that were open at once since the start. */
    blockPeak: () => blocksPeak,
    /** For each request, its method, path and the `x-orivon-partition` and `x-orivon-keys` headers it carried (undefined when absent). */
    calls,
    /** How many requests the node has been sent for `path` since it started (of `method` alone when given): what a test reads to see that the browser asked, or did not. */
    countOf: (path, method) => calls.filter((call) => call.path === path && (method === undefined || call.method === method)).length,
    /** Publishes a newer record for the key that names `site`, pointing at `target`'s root: the name is republished, as every update of a published app is. */
    republish: async (site, target, lifetimeMs = 60 * 60 * 1000) => {
      const state = ipnsState.get(site)
      if (state === undefined) throw new Error(`${site} has no IPNS key`)
      state.sequence += 1n
      ipnsRecords.set(state.name, marshalIPNSRecord(await createIPNSRecord(state.key, `/ipfs/${roots[target]}`, state.sequence, lifetimeMs)))
    },
    /** The records another party signed that the node keeps (`ipns-put`), by name, and every put it took in order: what a test reads to see a record was kept and put again. */
    kept: names.kept,
    puts: names.puts,
    /** Every publish of a name by a key the node holds, in order, and whether it asked to be answered early. */
    publishes,
    /** From now on a put with `background` answers `pending` and reaches no peer, until `finishPuts`; `setAddresses` is what `GET /orivon/addresses` says; `forgetNames` is a restart of the node, which forgets every record it kept. */
    setPending: names.setPending,
    finishPuts: names.finishPuts,
    setAddresses: names.setAddresses,
    forgetNames: names.forgetAll,
    /** The peers `GET /orivon/providers/<cid>` lists for `cid` from now on (the answer's `count` is how many are listed, and `complete` whether the lookup ran to its end). */
    setProviders: providers.set,
    /** From now on the providers route answers 429, as a node whose two places for lookups are taken does. */
    setProvidersBusy: providers.setBusy,
    /** Holds every lookup of providers from now on until the function this returns is called. */
    holdProviders: providers.hold,
    /** Serves `record` (its signed bytes) as the record of `name` from now on, whoever signed it: a record that has ended, or one signed by another key. */
    serveRecord: (name, record) => { ipnsRecords.set(name, record) },
    /** The next `/orivon/add` answers `cid` whatever bytes it was given. */
    lieOnNextAdd: (cid) => { nextAddLie = cid },
    /** From now on `GET /orivon/provided` says whether peers can reach the node, as one behind a router with no open port says not. */
    setReachable: (value) => { reachable = value },
    /** From now on the node says `state` of punching a hole, with the counts `GET /orivon/publishing` gives (`off` for a node that does not punch). */
    setPunch: (state, counts = {}) => { punch = state; Object.assign(punchCounts, { relaysKnown: 0, relaysHeld: 0, punched: 0, failed: 0 }, counts) },
    /** What `GET /health` advertises from now on, as a node of an older build would advertise less. */
    setFeatures: (value) => { features = value },
    /** From now on every key route answers that the key file is locked, or answers as usual again. */
    setKeysLocked: (value) => { keysLocked = value },
    /** The next `/orivon/import` answers `cid` whatever root the CAR names. */
    lieOnNextImport: (cid) => { nextImportLie = cid },
    /** The CIDs a partition key has pinned. */
    pinsOf: (partition) => [...(pinned.get(partition) ?? [])],
    /** The CIDs a partition key announces. */
    announcedBy: (partition) => [...(provided.get(partition)?.keys() ?? [])],
    /** The labels of the IPNS keys a key scope (`x-orivon-keys`) holds. */
    keyLabelsOf: (scope) => [...(scopeKeys.get(scope)?.keys() ?? [])],
    /** The key scopes that hold a key. */
    keyScopes: () => [...scopeKeys.keys()],
    /** Every key the node made is gone, and with it every name they pointed at: a node whose key file was deleted holds no name. */
    forgetKeys: () => { scopeKeys.clear() },
    /** Makes the node hold pins for a partition key before the browser starts, as if a page had kept them in an earlier run. */
    holdPins: (partition, cids) => { const kept = pinned.get(partition) ?? new Set(); for (const cid of cids) kept.add(CID.parse(cid).toString()); pinned.set(partition, kept) },
    /** The CID of the block holding this site's file, which is what a refusal of it names. */
    blockOf: (site, path) => {
      const cid = files.get(`${site}/${path}`)
      if (cid === undefined) throw new Error(`no file ${path} in ${site}`)
      return cid
    },
    /** Serve this site's file with one byte flipped from now on. */
    tamper: (site, path) => {
      const cid = files.get(`${site}/${path}`)
      if (cid === undefined) throw new Error(`no file ${path} in ${site}`)
      tampered.add(cid)
    },
    /** Answer this site's file with `status` for its next `times` requests, then serve it: a gateway that is briefly unwell. */
    failNext: (site, path, status, times = 1) => {
      const cid = files.get(`${site}/${path}`)
      if (cid === undefined) throw new Error(`no file ${path} in ${site}`)
      failures.set(cid, { status, times })
    },
    /** Hold this site's file back `ms` before answering its next `times` requests, then serve it at once: a file that is slow to arrive over a slow route, whatever the rest of the site does. */
    delayNext: (site, path, ms, times = 1) => {
      const cid = files.get(`${site}/${path}`)
      if (cid === undefined) throw new Error(`no file ${path} in ${site}`)
      delays.set(cid, { ms, times })
    },
    /** Answer no request for this site's file until the function this returns is called, then answer them all: a file still on its way for as long as a test needs the page waiting on it. */
    hold: (site, path) => {
      const cid = files.get(`${site}/${path}`)
      if (cid === undefined) throw new Error(`no file ${path} in ${site}`)
      /** @type {() => void} */
      let release = () => {}
      holds.set(cid, new Promise((resolve) => { release = () => { resolve(undefined) } }))
      return () => { holds.delete(cid); release() }
    },
    /** Answer this site's root block with `status` for its next `times` requests (0 stops): the site cannot be mounted while it is unwell. */
    failRoot: (site, status, times = 1) => {
      if (roots[site] === undefined) throw new Error(`no site ${site}`)
      failures.set(CID.parse(roots[site]).toString(), { status, times })
    },
    /** Gone at once, as a dead gateway is: open connections are cut, or a client that keeps reusing one holds close() open. */
    close: async () => {
      const closing = [server, ...(named === undefined ? [] : [named])].map(async (listener) => {
        const closed = new Promise((resolve) => { listener.close(() => { resolve(undefined) }) })
        listener.closeAllConnections()
        await closed
      })
      await Promise.all(closing)
    }
  }
}
