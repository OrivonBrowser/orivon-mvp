// A trustless IPFS gateway for the end-to-end suite, serving sites whose
// DAGs are built when it starts. It speaks `?format=raw` for blocks,
// `?format=ipns-record` for the signed IPNS records it publishes, and the
// JSON form of DNS-over-HTTPS for DNSLink TXT records, logs every request,
// and can flip a byte in any file's block so a test can watch the verifier
// refuse it. Plain HTTP on loopback, on a port the OS picks, or HTTPS with a certificate the test names.
import { createServer } from 'node:http'
import { createServer as createTlsServer } from 'node:https'
import { generateKeyPair } from '@libp2p/crypto/keys'
import { importer } from 'ipfs-unixfs-importer'
import { createIPNSRecord, marshalIPNSRecord } from 'ipns'
import { base36 } from 'multiformats/bases/base36'
import { CID } from 'multiformats/cid'

const HOST = '127.0.0.1'

/**
 * @param {Record<string, Record<string, string | Uint8Array> | string>} sites site name -> path -> content (text, or bytes for a binary file); a string is a site whose root is that one file
 * @param {{ dnslinks?: Record<string, string>, ipnsKeys?: string[], blockDelayMs?: number, linkBytesPerSecond?: number, hang?: boolean, features?: string, tls?: { cert: string, key: string } }} [options] `features`: what `GET /health` advertises in `x-orivon-node-features` (`add,pin` for a node that can add and keep content; unset, for a node without those features, none), and with `add` or `pin` the node's `/orivon/*` requests are answered; `dnslinks`: DNS name -> the site whose root its DNSLink names; `ipnsKeys`: sites to publish under a fresh signed IPNS key each (`keys` names them); `blockDelayMs`: how long each block answer waits, as a slow gateway's do; `linkBytesPerSecond`: a link of that speed shared by every block answer, so each is sent only after the ones before it, as one slow connection would; `hang`: answer nothing at all, as a dead gateway behind a proxy does; `tls`: serve over HTTPS with this certificate and key (`url` then starts with `https://`), as a gateway an installed integration names must be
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
    if (typeof contents === 'string') {
      for await (const entry of importer([{ content: new TextEncoder().encode(contents) }], store, { cidVersion: 1, rawLeaves: true })) roots[site] = entry.cid.toString()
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
  /** The CID the next add answers instead of the one its bytes have, as a node that names content wrongly would. */
  let nextAddLie
  const features = options.features ?? ''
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

  /** The requests of a node that adds and keeps content, kept per partition (the `x-orivon-partition` key every one carries). */
  const keep = async (req, res, url) => {
    const partition = req.headers['x-orivon-partition']
    if (typeof partition !== 'string' || partition === '') { res.writeHead(400).end('no partition'); return }
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = Buffer.concat(chunks)
    const json = (status, value) => { res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value)) }
    const kept = pinned.get(partition) ?? new Set()
    pinned.set(partition, kept)
    if (url.pathname === '/orivon/add' && req.method === 'POST' && features.includes('add')) {
      if (body.length > 1024 * 1024) { res.writeHead(413).end('too large'); return }
      let cid
      for await (const entry of importer([{ content: body }], store, { cidVersion: 1, rawLeaves: true })) cid = entry.cid.toString()
      const answered = nextAddLie ?? cid
      nextAddLie = undefined
      json(200, { cid: answered })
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
    res.writeHead(404).end('no such request')
  }

  const handle = (req, res) => {
    const url = new URL(req.url ?? '/', `http://${HOST}`)
    requests.push(`${url.pathname}${url.search}`)
    if (options.hang === true) return
    if (url.pathname === '/health') {
      res.writeHead(200, features === '' ? {} : { 'x-orivon-node-features': features }).end('ok')
      return
    }
    if (url.pathname.startsWith('/orivon/')) {
      keep(req, res, url).catch(() => { res.writeHead(500).end('broken') })
      return
    }
    const ipns = /^\/ipns\/([^/]+)$/.exec(url.pathname)
    if (ipns !== null && url.searchParams.get('format') === 'ipns-record') {
      const record = ipnsRecords.get(ipns[1])
      if (record === undefined) { res.writeHead(404).end('not found'); return }
      res.writeHead(200, { 'content-type': 'application/vnd.ipfs.ipns-record' }).end(Buffer.from(record))
      return
    }
    const raw = /^\/ipfs\/([^/]+)$/.exec(url.pathname)
    if (raw !== null && url.searchParams.get('format') === 'raw') {
      const key = CID.parse(raw[1]).toString()
      const block = blocks.get(key)
      if (block === undefined) { res.writeHead(404).end('not found'); return }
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
  await new Promise((resolve) => { server.listen(0, HOST, resolve) })
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address())

  return {
    url: `${options.tls === undefined ? 'http' : 'https'}://${HOST}:${String(port)}`,
    roots,
    keys,
    requests,
    /** Publishes a newer record for the key that names `site`, pointing at `target`'s root: the name is republished, as every update of a published app is. */
    republish: async (site, target) => {
      const state = ipnsState.get(site)
      if (state === undefined) throw new Error(`${site} has no IPNS key`)
      state.sequence += 1n
      ipnsRecords.set(state.name, marshalIPNSRecord(await createIPNSRecord(state.key, `/ipfs/${roots[target]}`, state.sequence, 60 * 60 * 1000)))
    },
    /** The next `/orivon/add` answers `cid` whatever bytes it was given. */
    lieOnNextAdd: (cid) => { nextAddLie = cid },
    /** The CIDs a partition key has pinned. */
    pinsOf: (partition) => [...(pinned.get(partition) ?? [])],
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
      const closed = new Promise((resolve) => { server.close(() => { resolve(undefined) }) })
      server.closeAllConnections()
      await closed
    }
  }
}
