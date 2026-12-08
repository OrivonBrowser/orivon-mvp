// The route of a fixture node that says who provides a content id (`providers` among its features): `GET /orivon/providers/<cid>`. The fixture's
// gateway is `gateway.mjs`; this file only holds what that one asks of the node's lookups, so neither grows past what a file may.
import { CID } from 'multiformats/cid'

const ROUTE = /^\/orivon\/providers\/([^/]+)$/

/**
 * Who provides a content id is a question to the network and no partition's: the route takes none, and answers 429 while the node's two places for
 * lookups are full.
 */
export function createProviderRoutes () {
  /** @type {Map<string, { peers: string[], complete: boolean }>} CID -> the peers the network is said to hold it with */
  const found = new Map()
  let busy = false
  /** @type {Promise<void> | undefined} what a lookup waits for, while a test holds them */
  let held
  return {
    /** Answers `GET /orivon/providers/<cid>` through `json(status, value)`, and says whether the request was one. */
    async answer (method, url, json) {
      const lookup = ROUTE.exec(url.pathname)
      if (lookup === null || method !== 'GET') return false
      if (held !== undefined) await held
      if (busy) { json(429, { error: 'busy' }); return true }
      const listed = found.get(CID.parse(lookup[1]).toString()) ?? { peers: [], complete: true }
      const max = Number(url.searchParams.get('max') ?? '20')
      json(200, { providers: listed.peers.slice(0, max).map((peer) => ({ peer, addrs: [] })), count: listed.peers.length, complete: listed.complete })
      return true
    },
    /** The peers the route lists for `cid` from now on (the answer's `count` is how many are listed here, and `complete` whether the lookup ran to its end). */
    set: (cid, peers, { complete = true } = {}) => { found.set(CID.parse(cid).toString(), { peers: [...peers], complete }) },
    /** From now on the route answers 429, as a node whose two places for lookups are taken does. */
    setBusy: (value) => { busy = value },
    /** Holds every lookup from now on until the function this returns is called: a lookup still running for as long as a test needs. */
    hold: () => {
      /** @type {() => void} */
      let release = () => {}
      held = new Promise((resolve) => { release = () => { resolve(undefined) } })
      return () => { held = undefined; release() }
    }
  }
}
