// The routes of a fixture node that keeps IPNS records another party signed (`ipns-put` among its features), puts one once and keeps nothing (`ipns-put-once`), answers a put before
// it has finished (`ipns-put-background`), says where it can be dialled (`addresses`), and the lifetime a record it makes may have (`ipns-lifetime`). The fixture's gateway is
// `gateway.mjs`; this file only holds what that one asks of the node's names, so neither grows past what a file may.
import { multihashToIPNSRoutingKey, unmarshalIPNSRecord } from 'ipns'
import { ipnsValidator } from 'ipns/validator'
import { base36 } from 'multiformats/bases/base36'
import { CID } from 'multiformats/cid'

/** The records the node keeps for others, at most. */
export const KEPT_CAP = 256
/** The peer id the node says it has, and the addresses it can be dialled at: a public one, a relay's, and the three a page must never be told (loopback, private and a name). */
export const FIXTURE_PEER = '12D3KooWFixtureNodeFixtureNodeFixtureNodeFixtureNode1'
export const FIXTURE_ADDRESSES = [
  `/ip4/93.184.216.34/tcp/4821/p2p/${FIXTURE_PEER}`,
  `/ip4/93.184.216.40/tcp/443/p2p/12D3KooWRelayRelayRelayRelayRelayRelayRelayRelay1/p2p-circuit/p2p/${FIXTURE_PEER}`,
  `/ip4/127.0.0.1/tcp/4821/p2p/${FIXTURE_PEER}`,
  `/ip4/192.168.1.20/tcp/4821/p2p/${FIXTURE_PEER}`,
  `/dns4/node.internal/tcp/4821/p2p/${FIXTURE_PEER}`
]
/** A record's end, in unix seconds, as the node says it. */
const endOf = (bytes) => Math.floor(Date.parse(unmarshalIPNSRecord(bytes).validity) / 1000)

/** The name `text` spells in base36, or undefined when it is not an IPNS name of a key. */
function nameOf (text) {
  try {
    const cid = CID.parse(text, text.startsWith('k') ? base36 : undefined)
    return cid.toString(base36)
  } catch {
    return undefined
  }
}

/**
 * What the node does with `POST /orivon/ipns/put`, `GET /orivon/ipns/kept`, `DELETE /orivon/ipns/kept/<name>` and `GET /orivon/addresses`.
 * @param {{ network: { records: Map<string, Uint8Array> } | undefined, features: () => string }} world where a put goes: the shared network a peer resolves from; and what the node advertises now
 */
export function createNameRoutes (world) {
  /** @type {Map<string, { record: Uint8Array, sequence: number, validUntil: number, republishSeconds: number, puts: number, published: number | null }>} */
  const kept = new Map()
  /** Every put the node took, in order: what a test reads to see a record was put again, and how. */
  const puts = []
  /** Whether the node answers the next puts before the first has reached a peer, as one that is still dialling does. */
  let pending = false
  /** What a publish that answered `pending` does once `finishPuts` ends it: the record reaches the network. */
  const later = []
  /** The addresses the node says it can be dialled at. */
  let addresses = [...FIXTURE_ADDRESSES]
  const has = (word) => world.features().split(',').includes(word)

  /** The highest sequence a record of `name` has, and where it was seen: the node's own, or the network's. */
  function highestOf (name) {
    const own = kept.get(name)
    const network = world.network?.records.get(name)
    const seen = network === undefined ? undefined : Number(unmarshalIPNSRecord(network).sequence)
    if (seen !== undefined && (own === undefined || seen >= own.sequence)) return { sequence: seen, source: 'network' }
    return own === undefined ? undefined : { sequence: own.sequence, source: 'kept' }
  }

  /** Answers a request for these routes with `json(status, value)` and true, or false when it is none of them. */
  async function answer (req, url, body, json) {
    if (url.pathname === '/orivon/addresses' && req.method === 'GET') {
      if (!has('addresses')) return false
      json(200, { peer: FIXTURE_PEER, addresses })
      return true
    }
    if (url.pathname === '/orivon/ipns/put' && req.method === 'POST') {
      let asked
      try { asked = JSON.parse(body.toString('utf8')) } catch { json(400, { error: 'not json' }); return true }
      const name = typeof asked?.name === 'string' ? nameOf(asked.name) : undefined
      if (name === undefined || typeof asked.record !== 'string') { json(400, { error: 'bad request' }); return true }
      const record = new Uint8Array(Buffer.from(asked.record, 'base64'))
      try {
        await ipnsValidator(multihashToIPNSRoutingKey(CID.parse(name, base36).multihash), record)
      } catch (error) {
        json(400, { error: 'invalid-record', reason: String(error?.name ?? error) })
        return true
      }
      const sequence = Number(unmarshalIPNSRecord(record).sequence)
      const held = kept.get(name)
      const highest = highestOf(name)
      // A record the node or the network holds a newer one of is not put, and the node says how high the newest it has seen goes.
      if (highest !== undefined && sequence < highest.sequence) { json(409, { error: 'stale-sequence', sequence, highest: highest.sequence, source: highest.source }); return true }
      const republishSeconds = Number.isSafeInteger(asked.republishSeconds) ? asked.republishSeconds : 43200
      const once = republishSeconds === 0 && has('ipns-put-once')
      if (!once && (republishSeconds < 3600 || republishSeconds > 86400)) { json(400, { error: 'bad period' }); return true }
      if (!once && held === undefined && kept.size >= KEPT_CAP) { json(507, { error: 'full', cap: KEPT_CAP }); return true }
      const background = asked.background === true && has('ipns-put-background')
      const waiting = background && pending
      if (!once) kept.set(name, { record, sequence, validUntil: endOf(record), republishSeconds, puts: (held?.puts ?? 0) + 1, published: waiting ? null : Date.now() })
      puts.push({ name, sequence, republishSeconds, ...(background && { background: true }) })
      // A put that is still dialling has reached no peer: the network is told when it ends, which a test makes happen with `finishPuts`.
      if (!waiting) world.network?.records.set(name, record)
      json(200, { name, value: unmarshalIPNSRecord(record).value, sequence, validUntil: endOf(record), peers: waiting || world.network === undefined ? 0 : 1, republishSeconds, sequenceChecked: world.network === undefined ? 'local' : 'network', put: waiting ? 'pending' : 'done' })
      return true
    }
    if (url.pathname === '/orivon/ipns/kept' && req.method === 'GET') {
      json(200, { kept: [...kept].map(([name, row]) => ({ name, sequence: row.sequence, validUntil: row.validUntil, republishSeconds: row.republishSeconds, published: row.published ?? 0, peers: row.published === null || world.network === undefined ? 0 : 1 })).sort((a, b) => a.name < b.name ? -1 : 1), cap: KEPT_CAP })
      return true
    }
    const removal = /^\/orivon\/ipns\/kept\/([^/]+)$/.exec(url.pathname)
    if (removal !== null && req.method === 'DELETE') {
      const name = nameOf(decodeURIComponent(removal[1]))
      if (name === undefined) { json(400, { error: 'not a name' }); return true }
      if (!kept.delete(name)) { json(404, { error: 'not kept' }); return true }
      json(200, { name, kept: false })
      return true
    }
    return false
  }

  return {
    answer,
    kept,
    puts,
    /** From now on a put with `background` answers `pending` and reaches no peer, until `finishPuts`. */
    setPending: (value) => { pending = value },
    /** Whether a put or a publish asked to be answered early answers `pending` now. */
    pending: () => pending,
    /** Runs `work` when `finishPuts` ends the puts that are pending. */
    later: (work) => { later.push(work) },
    /** Every put that was pending reaches the network. */
    finishPuts: () => {
      for (const work of later.splice(0)) work()
      for (const [name, row] of kept) {
        if (row.published !== null) continue
        row.published = Date.now()
        world.network?.records.set(name, row.record)
      }
    },
    /** The addresses the node says it can be dialled at from now on. */
    setAddresses: (next) => { addresses = [...next] },
    /** Forgets every record it keeps, as a node that restarted does. */
    forgetAll: () => { kept.clear() }
  }
}
