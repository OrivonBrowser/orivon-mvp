// What the announcer does with the names a site hands in and keeps (`namePut`, `nameKept`, `nameUnkeep`), its keys and where the node can be dialled, in the order of its checks: the
// switch for announcing first (and no sheet, no relay and no port: a put asks nothing of the person and needs no way to be reached), then the shape of the name and the record, and
// only then the node; and what each ends in, as the caller is told and as the report counts it.

import { describe, expect, it } from 'vitest'
import { PAUSED_WORDS } from '../announcer.js'
import { CID, NAME, OTHER_SITE, PEER, SITE, callOf, rejection, setup } from './announcer-rig.test-helpers.js'

const RECORD = new Uint8Array([1, 2, 3, 4])
const DNS = 'example.com'

describe('namePut: the order of the checks', () => {
  it('answers unavailable in the words of the switch, and asks the node nothing, when announcing is off: for each of the five', async () => {
    const { announcer, sent, stats } = setup({ announcing: false })
    const calls: Array<[string, () => Promise<unknown>]> = [
      ['put', async () => await announcer.namePut(callOf(), NAME, RECORD)],
      ['unkeep', async () => await announcer.nameUnkeep(callOf(), NAME)],
      ['kept', async () => await announcer.nameKept(callOf())],
      ['keys', async () => await announcer.keys(callOf())],
      ['addresses', async () => await announcer.peerAddresses(callOf())]
    ]
    for (const [word, call] of calls) {
      const error = await rejection(call())
      expect(error.code, word).toBe('unavailable')
      expect(error.message, word).toBe(PAUSED_WORDS)
    }
    expect(sent).toEqual([])
    expect(stats.reading().puts).toMatchObject({ paused: 2 })
    expect(stats.reading().lists).toMatchObject({ paused: 3 })
    expect(PAUSED_WORDS).toMatch(/Keep published sites announced/)
  })

  it('asks the person nothing and needs neither a relay nor a port', async () => {
    const { announcer, asked, events } = setup({ relay: false, port: false })
    expect(await announcer.namePut(callOf(), NAME, RECORD, 3600)).toMatchObject({ verdict: 'ok' })
    expect(asked).toEqual([])
    expect(events).toEqual(['node:name-put'])
  })

  it('refuses a name that is no key in its one spelling, and a record that is empty or past 10 KiB, as invalid, before the node is asked', async () => {
    const { announcer, sent, stats } = setup()
    for (const attempt of [
      async () => await announcer.namePut(callOf(), DNS, RECORD),
      async () => await announcer.namePut(callOf(), NAME.toUpperCase(), RECORD),
      async () => await announcer.namePut(callOf(), `/ipns/${NAME}`, RECORD),
      async () => await announcer.namePut(callOf(), NAME, new Uint8Array(0)),
      async () => await announcer.namePut(callOf(), NAME, new Uint8Array(10 * 1024 + 1)),
      async () => await announcer.nameUnkeep(callOf(), DNS)
    ]) expect((await rejection(attempt())).code).toBe('invalid')
    expect(sent).toEqual([])
    expect(stats.reading().puts).toMatchObject({ invalid: 6 })
  })

  it('passes the period on when one is asked, and asks for none when it is not', async () => {
    const { announcer, sent } = setup()
    await announcer.namePut(callOf(), NAME, RECORD, 7200)
    await announcer.namePut(callOf(), NAME, RECORD)
    expect(sent.map(({ op }) => op)).toEqual([{ op: 'name-put', name: NAME, record: RECORD, every: 7200 }, { op: 'name-put', name: NAME, record: RECORD }])
  })
})

describe('namePut: what it ends in', () => {
  it('tells what the node did: the sequence and end of the record, how its sequence was checked, and how far the put got', async () => {
    const { announcer, state } = setup()
    expect(await announcer.namePut(callOf(), NAME, RECORD, 3600)).toEqual({ verdict: 'ok', sequence: 4, validUntil: 1_900_000_000_000, checked: 'network', put: 'done', peers: 2 })
    state.putAnswer = { op: 'name-put', verdict: 'ok', validUntil: 1_900_000_000_000, checked: 'local', put: 'pending' }
    expect(await announcer.namePut(callOf(), NAME, RECORD, 3600)).toEqual({ verdict: 'ok', validUntil: 1_900_000_000_000, checked: 'local', put: 'pending' })
  })

  it('says stale, with the highest sequence when the host said one, and keeps and counts nothing for it', async () => {
    const { announcer, state, changes, stats } = setup()
    state.putAnswer = { op: 'name-put', verdict: 'stale', highest: 9 }
    expect(await announcer.namePut(callOf(), NAME, RECORD, 3600)).toEqual({ verdict: 'stale', highest: 9 })
    state.putAnswer = { op: 'name-put', verdict: 'stale' }
    expect(await announcer.namePut(callOf(), NAME, RECORD)).toEqual({ verdict: 'stale' })
    expect(changes.count).toBe(0)
    expect(stats.reading().puts).toMatchObject({ stale: 2, done: 0 })
  })

  it('maps a refusal of the host to invalid, a full site or node to limit and a node that cannot to unavailable', async () => {
    const { announcer, state, stats } = setup()
    for (const [failure, code] of [['refused', 'invalid'], ['not-found', 'invalid'], ['limit', 'limit'], ['unavailable', 'unavailable'], ['unverifiable', 'unavailable']] as const) {
      state.nodeFailure = failure
      expect((await rejection(announcer.namePut(callOf(), NAME, RECORD, 3600))).code, failure).toBe(code)
    }
    expect(stats.reading().puts).toMatchObject({ invalid: 2, limit: 1, unavailable: 2 })
  })

  it('tells whoever holds the node that it keeps one more name, and not for a put that keeps nothing', async () => {
    const { announcer, changes } = setup()
    await announcer.namePut(callOf(), NAME, RECORD)
    expect(changes.count).toBe(0)
    await announcer.namePut(callOf(), NAME, RECORD, 3600)
    expect(changes.count).toBe(1)
  })

  it('counts each put by how it ended, in fixed words', async () => {
    const { announcer, state, stats } = setup()
    await announcer.namePut(callOf(), NAME, RECORD)
    state.putAnswer = { op: 'name-put', verdict: 'ok', validUntil: 1, checked: 'local', put: 'pending' }
    await announcer.namePut(callOf(), NAME, RECORD, 3600)
    expect(stats.reading().puts).toMatchObject({ done: 1, pending: 1, stale: 0 })
  })
})

describe('the names a site keeps', () => {
  it('lists its own, lets go of its own only, and tells whoever holds the node when one is let go', async () => {
    const { announcer, changes, stats } = setup()
    await announcer.namePut(callOf(), NAME, RECORD, 3600)
    expect((await announcer.nameKept(callOf())).map((entry) => entry.name)).toEqual([NAME])
    expect(await announcer.nameKept(callOf(OTHER_SITE))).toEqual([])
    expect(await announcer.nameUnkeep(callOf(OTHER_SITE), NAME)).toBe(false)
    expect(changes.count).toBe(1)
    expect(await announcer.nameUnkeep(callOf(), NAME)).toBe(true)
    expect(await announcer.nameKept(callOf())).toEqual([])
    expect(changes.count).toBe(2)
    expect(await announcer.nameUnkeep(callOf(), NAME)).toBe(false)
    expect(stats.reading().puts).toMatchObject({ unkept: 1, 'not-kept': 2 })
  })

  it('lists the keys the site made without what the node has not said of them', async () => {
    const { announcer, state } = setup()
    expect(await announcer.keys(callOf())).toEqual([{ label: 'site', name: NAME }])
    state.keys[SITE] = [{ label: 'site', name: NAME, cid: CID, sequence: 3, published: 1_800_000_000_000 }]
    expect(await announcer.keys(callOf())).toEqual([{ label: 'site', name: NAME, cid: CID, sequence: 3, published: 1_800_000_000_000 }])
    expect(await announcer.keys(callOf(OTHER_SITE))).toEqual([])
  })
})

describe('peerAddresses', () => {
  it('tells a site that announces nothing neither the peer id nor an address, and does not ask the node for them', async () => {
    const { announcer, events } = setup()
    expect(await announcer.peerAddresses(callOf())).toEqual({ peer: '', addresses: [] })
    expect(events).not.toContain('node:peer-addresses')
  })

  it('tells a site that announces a folder the peer id and the addresses the node gave', async () => {
    const { announcer, state } = setup()
    state.provided[SITE] = [{ cid: CID, announced: null }]
    expect(await announcer.peerAddresses(callOf())).toEqual({ peer: PEER, addresses: [`/ip4/93.184.216.34/tcp/4821/p2p/${PEER}`] })
    expect(await announcer.peerAddresses(callOf(OTHER_SITE))).toEqual({ peer: '', addresses: [] })
  })

  it('tells none, and does not fail, while the node cannot announce yet: it runs without the routes of an announce until the person\'s first yes', async () => {
    const { announcer, state, events } = setup()
    state.idle = true
    expect(await announcer.peerAddresses(callOf())).toEqual({ peer: '', addresses: [] })
    expect(events).toEqual(['node:provided'])
  })

  it('is unavailable when the node does not answer, which is not a node that announces nothing', async () => {
    const { announcer, state } = setup()
    state.nodeFailure = 'unavailable'
    expect((await rejection(announcer.peerAddresses(callOf()))).code).toBe('unavailable')
  })

  it('tells none while the node cannot be reached', async () => {
    const { announcer, state } = setup()
    state.provided[SITE] = [{ cid: CID, announced: null }]
    state.reachable = false
    expect(await announcer.peerAddresses(callOf())).toEqual({ peer: '', addresses: [] })
  })
})

describe('what the report says', () => {
  it('writes fixed words and counts only: no name, record, content id, peer or address', async () => {
    const { announcer, state, lines } = setup()
    state.provided[SITE] = [{ cid: CID, announced: null }]
    await announcer.namePut(callOf(), NAME, RECORD, 3600)
    await announcer.nameKept(callOf())
    await announcer.nameUnkeep(callOf(), NAME)
    await announcer.keys(callOf())
    await announcer.peerAddresses(callOf())
    await rejection(announcer.namePut(callOf(), DNS, RECORD))
    expect(lines.length).toBeGreaterThan(0)
    for (const line of lines) expect(line).toMatch(/^\[ipfs-announce\] (put|list): [a-z-]+$/)
    expect(lines.join('\n')).not.toMatch(new RegExp(`${NAME}|${CID}|${PEER}|93\\.184`))
  })
})
