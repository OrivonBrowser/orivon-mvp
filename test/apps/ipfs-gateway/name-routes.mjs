// The routes of a fixture node that keeps IPNS records another party signed (`ipns-put` among its features), and the lifetime a record it
// makes may have (`ipns-lifetime`). The fixture's gateway is `gateway.mjs`; this file only holds what that one asks of the node's names, so
// neither grows past what a file may.
import { multihashToIPNSRoutingKey, unmarshalIPNSRecord } from 'ipns'
import { ipnsValidator } from 'ipns/validator'
import { base36 } from 'multiformats/bases/base36'
import { CID } from 'multiformats/cid'

/** The records the node keeps for others, at most. */
export const KEPT_CAP = 32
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
 * What the node does with `POST /orivon/ipns/put`, `GET /orivon/ipns/kept` and `DELETE /orivon/ipns/kept/<name>`.
 * @param {{ network: { records: Map<string, Uint8Array> } | undefined }} world where a put goes: the shared network a peer resolves from
 */
export function createNameRoutes (world) {
  /** @type {Map<string, { record: Uint8Array, sequence: number, validUntil: number, republishSeconds: number, puts: number, published: number | null }>} */
  const kept = new Map()
  /** Every put the node took, in order: what a test reads to see a record was put again, and how. */
  const puts = []

  /** Answers a request for these routes with `json(status, value)` and true, or false when it is none of them. */
  async function answer (req, url, body, json) {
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
      if (held !== undefined && sequence < held.sequence) { json(409, { error: 'stale-sequence', sequence, highest: held.sequence, source: 'kept' }); return true }
      if (held === undefined && kept.size >= KEPT_CAP) { json(507, { error: 'full', cap: KEPT_CAP }); return true }
      const republishSeconds = Number.isSafeInteger(asked.republishSeconds) ? asked.republishSeconds : 43200
      if (republishSeconds < 3600 || republishSeconds > 86400) { json(400, { error: 'bad period' }); return true }
      const row = { record, sequence, validUntil: endOf(record), republishSeconds, puts: (held?.puts ?? 0) + 1, published: Date.now() }
      kept.set(name, row)
      puts.push({ name, sequence, republishSeconds })
      world.network?.records.set(name, record)
      json(200, { name, value: unmarshalIPNSRecord(record).value, sequence, validUntil: row.validUntil, peers: world.network === undefined ? 0 : 1, republishSeconds, sequenceChecked: 'local' })
      return true
    }
    if (url.pathname === '/orivon/ipns/kept' && req.method === 'GET') {
      json(200, { kept: [...kept].map(([name, row]) => ({ name, sequence: row.sequence, validUntil: row.validUntil, republishSeconds: row.republishSeconds, published: row.published, peers: world.network === undefined ? 0 : 1 })).sort((a, b) => a.name < b.name ? -1 : 1), cap: KEPT_CAP })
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

  return { answer, kept, puts }
}
