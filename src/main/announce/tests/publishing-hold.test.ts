import { describe, expect, it } from 'vitest'
import type { IpfsPublishing } from '../../../protocols/verifier-host/keep-protocol.js'
import { createAnnouncer } from '../announcer.js'
import { createPublishingHold } from '../publishing-hold.js'
import type { HeldNode, PublishingHold, PublishingHoldDeps } from '../publishing-hold.js'
import type { PublishingRecord } from '../publishing-record.js'
import { AnnounceStats } from '../stats.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const NAME = 'k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8'
const REPUBLISHES = { ok: 0, 'no-peer': 0, failed: 0, skipped: 0 }

const answer = (over: Partial<IpfsPublishing> = {}): IpfsPublishing => ({ op: 'publishing', keys: 'sealed', plainLeft: false, roots: 1, names: 0, republishes: { ...REPUBLISHES }, ...over })

interface Rig {
  readonly hold: PublishingHold
  readonly node: { readonly holds: boolean[], ensured: number, ready: boolean, readonly listeners: Set<() => void>, becomeReady: () => void }
  readonly record: { held: boolean, blocked: boolean, readonly writes: boolean[], refuse: boolean }
  readonly state: { switchOn: boolean, relaySet: boolean, portOpens: boolean, answer: IpfsPublishing | undefined | 'throws', keyStorage: 'unused' | 'kept' | 'session', asked: number, delay: Promise<void> | undefined, ensureFails: boolean, awakened: number, awakenFails: boolean, kept: number }
  /** What was done, in order: the node started, what answers for it woken, the node asked. */
  readonly order: string[]
  readonly lines: string[]
}

function rig (over: { held?: boolean, blocked?: boolean, ready?: boolean, privateSession?: boolean, answer?: IpfsPublishing | undefined } = {}): Rig {
  const node: Rig['node'] = {
    holds: [],
    ensured: 0,
    ready: over.ready ?? true,
    listeners: new Set(),
    becomeReady () { this.ready = true; for (const listener of [...this.listeners]) listener() }
  }
  const record: Rig['record'] = { held: over.held ?? false, blocked: over.blocked ?? false, writes: [], refuse: false }
  const state: Rig['state'] = { switchOn: true, relaySet: true, portOpens: false, answer: 'answer' in over ? over.answer : answer(), keyStorage: 'kept', asked: 0, delay: undefined, ensureFails: false, awakened: 0, awakenFails: false, kept: 0 }
  const order: string[] = []
  const lines: string[] = []
  const heldNode: HeldNode = {
    hold: (on) => { node.holds.push(on) },
    ensure: async () => { node.ensured += 1; order.push('ensure'); if (state.ensureFails) throw new Error('the node could not start'); node.ready = true },
    ready: () => node.ready,
    onChange: (listener) => { node.listeners.add(listener); return () => { node.listeners.delete(listener) } }
  }
  const store: PublishingRecord = {
    read: () => ({ held: record.held, blocked: record.blocked }),
    write: (held) => {
      if (record.blocked || record.refuse) return false
      record.writes.push(held)
      record.held = held
      return true
    }
  }
  const deps: PublishingHoldDeps = {
    ...(over.privateSession === true ? {} : { record: store }),
    ask: async () => {
      state.asked += 1
      order.push('ask')
      if (state.answer === 'throws') throw new Error('the host went away')
      return state.answer
    },
    node: heldNode,
    awaken: async () => { state.awakened += 1; order.push('awaken'); if (state.awakenFails) throw new Error('the host could not start') },
    switchOn: () => state.switchOn,
    relaySet: () => state.relaySet,
    portOpens: () => state.portOpens,
    keptNames: () => state.kept,
    keyStorage: () => state.keyStorage,
    log: (line) => { lines.push(line) },
    sleep: async () => { await state.delay }
  }
  return { hold: createPublishingHold(deps), node, record, state, order, lines }
}

describe('resuming at the start of the browser', () => {
  it('starts the node although no page asked, holds it and asks it what it keeps, when the record says it held something', async () => {
    const { hold, node, state } = rig({ held: true })
    await hold.resume()
    expect(node.holds).toContain(true)
    expect(node.ensured).toBe(1)
    expect(state.asked).toBe(1)
    expect(hold.held()).toBe(true)
  })

  it('starts nothing when the record says it held nothing, or says nothing', async () => {
    const { hold, node, state } = rig({ held: false })
    await hold.resume()
    expect(node.ensured).toBe(0)
    expect(node.holds).not.toContain(true)
    expect(state.asked).toBe(0)
  })

  it('starts nothing while announcing is switched off, and keeps what the record says for when it is switched on', async () => {
    const { hold, node, state, record } = rig({ held: true })
    state.switchOn = false
    await hold.resume()
    expect(node.ensured).toBe(0)
    expect(node.holds).not.toContain(true)
    expect(record.held).toBe(true)
    expect(record.writes).toEqual([])
  })

  it('starts nothing with no relay set and no port to open: there is nothing the node could announce', async () => {
    const { hold, node, state } = rig({ held: true })
    state.relaySet = false
    await hold.resume()
    expect(node.ensured).toBe(0)
    expect(node.holds).not.toContain(true)
  })

  it('starts the node for what it held with no relay, when the router\'s port may be opened', async () => {
    const { hold, node, state } = rig({ held: true })
    state.relaySet = false
    state.portOpens = true
    await hold.resume()
    expect(node.ensured).toBe(1)
    expect(node.holds).toContain(true)
  })

  it('lets the node sleep when the last way to be reached is switched off', async () => {
    const { hold, node, state } = rig({ held: true })
    state.relaySet = false
    state.portOpens = true
    await hold.resume()
    state.portOpens = false
    hold.settingsChanged()
    expect(node.holds.at(-1)).toBe(false)
  })

  it('starts nothing in a private session, which keeps no record and holds nothing', async () => {
    const { hold, node, state } = rig({ held: true, privateSession: true })
    await hold.resume()
    expect(node.ensured).toBe(0)
    expect(node.holds).not.toContain(true)
    expect(state.asked).toBe(0)
    expect(hold.held()).toBe(false)
  })

  it('waits out the quiet time first, and asks again whether it may start after it', async () => {
    const { hold, node, state } = rig({ held: true })
    let wake: () => void = () => {}
    state.delay = new Promise<void>((resolve) => { wake = resolve })
    const resuming = hold.resume()
    await Promise.resolve()
    expect(node.ensured).toBe(0)
    state.switchOn = false
    wake()
    await resuming
    expect(node.ensured).toBe(0)
  })

  it('wakes what answers for the node after starting it and before asking, because the node\'s answer travels through it and nothing else has started it', async () => {
    const { hold, state, order } = rig({ held: true })
    await hold.resume()
    expect(order).toEqual(['ensure', 'awaken', 'ask'])
    expect(state.awakened).toBe(1)
  })

  it('wakes nothing, for the same reasons it starts nothing', async () => {
    const off = rig({ held: true })
    off.state.switchOn = false
    const noRelay = rig({ held: true })
    noRelay.state.relaySet = false
    for (const alone of [off, noRelay, rig({ held: false }), rig({ held: true, privateSession: true })]) {
      await alone.hold.resume()
      expect(alone.state.awakened).toBe(0)
    }
  })

  it('wakes nothing when the node could not be started, and never for a refresh: only the start of the browser needs it', async () => {
    const down = rig({ held: true, ready: false })
    down.state.ensureFails = true
    await down.hold.resume()
    expect(down.state.awakened).toBe(0)
    const refreshing = rig({ held: true })
    await refreshing.hold.refresh()
    expect(refreshing.state.awakened).toBe(0)
  })

  it('asks anyway when what answers could not be woken: the node stays held as the record says', async () => {
    const { hold, state } = rig({ held: true })
    state.awakenFails = true
    await expect(hold.resume()).resolves.toBeUndefined()
    expect(state.asked).toBe(1)
    expect(hold.held()).toBe(true)
  })

  it('never fails the start of the browser: a node that cannot start leaves it held, as the record says, and asks nothing', async () => {
    const { hold, node, state } = rig({ held: true, ready: false })
    state.ensureFails = true
    await expect(hold.resume()).resolves.toBeUndefined()
    expect(node.ensured).toBe(1)
    expect(state.asked).toBe(0)
    expect(node.holds.at(-1)).toBe(true)
  })
})

describe('what the node says decides, and only what it says', () => {
  it('holds the node while the roots it announces or the names it keeps are more than none, and records it', async () => {
    const { hold, node, record, state } = rig()
    await hold.refresh()
    expect(node.holds.at(-1)).toBe(true)
    expect(record.writes).toEqual([true])
    state.answer = answer({ roots: 0, names: 2 })
    await hold.refresh()
    expect(hold.held()).toBe(true)
    expect(node.holds.at(-1)).toBe(true)
  })

  it('releases the node when it keeps nothing, and records it', async () => {
    const { hold, node, record, state } = rig()
    await hold.refresh()
    state.answer = answer({ roots: 0, names: 0 })
    await hold.refresh()
    expect(hold.held()).toBe(false)
    expect(node.holds.at(-1)).toBe(false)
    expect(record.writes).toEqual([true, false])
  })

  it('does not hold the node because a call announced something: the node\'s answer says none', async () => {
    const { hold, node, state } = rig()
    state.answer = answer({ roots: 0, names: 0 })
    const stats = new AnnounceStats(() => {}, () => true)
    const announcer = createAnnouncer({
      verifier: {
        verifierIpfsPins: async () => ({ ok: true, pins: [{ cid: CID }] }) as never,
        verifierIpfsPublish: async () => ({ ok: true, published: { op: 'provide', cid: CID, blocks: 1, bytes: 1 } })
      },
      check: async () => ({ ok: true, via: 'clean', warnings: [] }),
      ask: async () => ({ response: 1, clicked: true, checkboxChecked: false }),
      relaySet: () => true,
      onChange: () => { void hold.refresh() },
      stats
    })
    expect(await announcer.provide({ caller: 'site:https://a.example', origin: 'https://a.example', sender: 1, ms: 1000, signal: new AbortController().signal }, CID)).toMatchObject({ verdict: 'ok' })
    await hold.refresh()
    expect(state.asked).toBeGreaterThan(0)
    expect(hold.held()).toBe(false)
    expect(node.holds).not.toContain(true)
  })

  it('leaves a held node held when the node cannot answer, however it fails to', async () => {
    const { hold, node, record, state } = rig({ held: true })
    await hold.resume()
    const holds = [...node.holds]
    for (const failing of [undefined, 'throws'] as const) {
      state.answer = failing
      await hold.refresh()
      expect(hold.held()).toBe(true)
      expect(node.holds).toEqual(holds)
      expect(record.writes).toEqual([])
      expect(record.held).toBe(true)
    }
  })

  it('asks nothing of a node that is not running, which asking would start', async () => {
    const { hold, node, state } = rig({ ready: false })
    await hold.refresh()
    expect(state.asked).toBe(0)
    expect(node.ensured).toBe(0)
    expect(hold.held()).toBe(false)
  })

  it('asks again once after a refresh that is under way, and never twice at a time', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => { release = resolve })
    let inFlight = 0
    let most = 0
    let asked = 0
    const hold = rigWith(async () => {
      asked += 1
      inFlight += 1
      most = Math.max(most, inFlight)
      await gate
      inFlight -= 1
      return answer()
    })
    const all = [hold.refresh(), hold.refresh(), hold.refresh()]
    release()
    await Promise.all(all)
    expect(most).toBe(1)
    expect(asked).toBe(2)
  })

  it('refreshes when the node becomes ready, and not at each change of its peers', async () => {
    const { hold, node, state } = rig({ ready: false })
    await hold.resume()
    expect(node.listeners.size).toBe(1)
    const changed = (): void => { for (const listener of [...node.listeners]) listener() }
    const settle = async (): Promise<void> => { await new Promise((resolve) => setImmediate(resolve)) }
    changed()
    await settle()
    expect(state.asked).toBe(0)
    node.ready = true
    changed()
    await settle()
    expect(state.asked).toBe(1)
    changed()
    changed()
    await settle()
    expect(state.asked).toBe(1)
    node.ready = false
    changed()
    node.ready = true
    changed()
    await settle()
    expect(state.asked).toBe(2)
  })

  it('watches the node once however often it resumes, and not at all in a private session', async () => {
    const watched = rig()
    await watched.hold.resume()
    await watched.hold.resume()
    expect(watched.node.listeners.size).toBe(1)
    const alone = rig({ privateSession: true })
    await alone.hold.resume()
    expect(alone.node.listeners.size).toBe(0)
  })
})

describe('the names sites keep put again', () => {
  it('holds the node for them although it announces nothing, and records that it is held', async () => {
    const { hold, node, record, state } = rig({ answer: answer({ roots: 0, names: 0 }) })
    state.kept = 2
    await hold.refresh()
    expect(hold.held()).toBe(true)
    expect(node.holds).toContain(true)
    expect(record.writes).toEqual([true])
  })

  it('lets the node sleep once the last name is let go', async () => {
    const { hold, node, record, state } = rig({ answer: answer({ roots: 0, names: 0 }) })
    state.kept = 1
    await hold.refresh()
    state.kept = 0
    await hold.refresh()
    expect(hold.held()).toBe(false)
    expect(node.holds.at(-1)).toBe(false)
    expect(record.writes).toEqual([true, false])
  })

  it('starts the node at launch for them with no relay and no port, since a put reaches out and needs no way in', async () => {
    const { hold, node, state } = rig({ held: true, answer: answer({ roots: 0, names: 0 }) })
    state.relaySet = false
    state.kept = 1
    await hold.resume()
    expect(node.ensured).toBe(1)
    expect(hold.held()).toBe(true)
  })

  it('still starts nothing with no way to be reached and no name kept', async () => {
    const { hold, node, state } = rig({ held: true })
    state.relaySet = false
    await hold.resume()
    expect(node.ensured).toBe(0)
  })

  it('starts nothing while announcing is switched off, kept names or not', async () => {
    const { hold, node, state } = rig({ held: true })
    state.switchOn = false
    state.kept = 3
    await hold.resume()
    expect(node.ensured).toBe(0)
  })
})

describe('the person\'s switch', () => {
  it('releases the node and asks nothing while announcing is off, and records nothing', async () => {
    const { hold, node, record, state } = rig()
    await hold.refresh()
    expect(record.held).toBe(true)
    state.switchOn = false
    state.asked = 0
    await hold.refresh()
    expect(state.asked).toBe(0)
    expect(hold.held()).toBe(false)
    expect(node.holds.at(-1)).toBe(false)
    expect(record.held).toBe(true)
    expect(record.writes).toEqual([true])
  })

  it('holds the node again, as the record says, when it is switched back on, and starts nothing itself', async () => {
    const { hold, node, record, state } = rig()
    await hold.refresh()
    state.switchOn = false
    hold.settingsChanged()
    expect(node.holds.at(-1)).toBe(false)
    state.switchOn = true
    hold.settingsChanged()
    expect(node.holds.at(-1)).toBe(true)
    expect(node.ensured).toBe(0)
    expect(record.held).toBe(true)
  })

  it('holds nothing when it is switched on with a record that held nothing', () => {
    const { hold, node } = rig({ held: false })
    hold.settingsChanged()
    expect(node.holds.at(-1)).toBe(false)
  })

  it('holds nothing when the relay is taken away, and the record is kept for when there is one', async () => {
    const { hold, node, record, state } = rig()
    await hold.refresh()
    state.relaySet = false
    hold.settingsChanged()
    expect(node.holds.at(-1)).toBe(false)
    expect(record.held).toBe(true)
  })

  it('holds nothing in a private session, whatever the switch says', async () => {
    const { hold, node } = rig({ privateSession: true })
    await hold.refresh()
    hold.settingsChanged()
    expect(node.holds).not.toContain(true)
    expect(hold.held()).toBe(false)
  })
})

describe('the record', () => {
  it('does not change what is held when it cannot be written, and says so once in the log', async () => {
    const { hold, node, record, lines } = rig()
    record.refuse = true
    await hold.refresh()
    expect(node.holds.at(-1)).toBe(true)
    expect(hold.held()).toBe(true)
    expect(lines.filter((line) => line.includes('record'))).toEqual(['[ipfs-announce] hold: record-not-kept'])
  })

  it('is blocked and says so in the reading while a file this build cannot read is beside it', async () => {
    const { hold, node } = rig({ blocked: true })
    await hold.resume()
    expect(node.ensured).toBe(0)
    await hold.refresh()
    expect(hold.held()).toBe(true)
    expect(hold.reading().record).toBe('blocked')
  })
})

describe('what the report may hold', () => {
  it('reads unknown, and none, until the node has answered', () => {
    const { hold } = rig()
    expect(hold.reading()).toEqual({ announcing: 'on', keyStorage: 'kept', nodeKeys: 'unknown', plainLeft: false, held: false, roots: 0, names: 0, republishes: REPUBLISHES, record: 'ok', punch: { state: 'off', relaysKnown: 0, relaysHeld: 0, punched: 0, failed: 0 } })
  })

  it('states the node\'s last answer as counts and fixed words', async () => {
    const { hold, state } = rig()
    state.answer = answer({ keys: 'memory', plainLeft: true, roots: 3, names: 2, republishes: { ok: 5, 'no-peer': 1, failed: 2, skipped: 4 } })
    state.keyStorage = 'session'
    await hold.refresh()
    expect(hold.reading()).toEqual({ announcing: 'on', keyStorage: 'session', nodeKeys: 'memory', plainLeft: true, held: true, roots: 3, names: 2, republishes: { ok: 5, 'no-peer': 1, failed: 2, skipped: 4 }, record: 'ok', punch: { state: 'off', relaysKnown: 0, relaysHeld: 0, punched: 0, failed: 0 } })
  })

  it('states what the node says of punching a hole as its state and four counts, and follows a state that changes with no restart', async () => {
    const { hold, state } = rig()
    state.answer = answer({ punch: { state: 'no-public-relay', relaysKnown: 0, relaysHeld: 0, punched: 0, failed: 4 } })
    await hold.refresh()
    expect(hold.reading().punch).toEqual({ state: 'no-public-relay', relaysKnown: 0, relaysHeld: 0, punched: 0, failed: 4 })
    state.answer = answer({ punch: { state: 'ready', relaysKnown: 9, relaysHeld: 2, punched: 1, failed: 4 } })
    await hold.refresh()
    expect(hold.reading().punch).toEqual({ state: 'ready', relaysKnown: 9, relaysHeld: 2, punched: 1, failed: 4 })
  })

  it('puts no address or relay identity from a punch block in the reading, and reads a state or a count it does not know as off and zero', async () => {
    const { hold, state, lines } = rig()
    state.answer = answer({ punch: { state: '/ip4/93.184.216.34/tcp/4821/p2p/12D3KooWRelay', relaysKnown: -1, relaysHeld: Number.NaN, punched: 1.5, failed: 1e300, relay: '12D3KooWRelay', address: '/ip4/10.0.0.2/udp/4821' } as never })
    await hold.refresh()
    expect(hold.reading().punch).toEqual({ state: 'off', relaysKnown: 0, relaysHeld: 0, punched: 0, failed: 0 })
    expect(JSON.stringify(hold.reading()) + lines.join('\n')).not.toMatch(/93\.184|10\.0\.0|12D3Koo/)
  })

  it('keeps the last answer when the node cannot answer, and does not ask a node that is not running', async () => {
    const { hold, state } = rig()
    await hold.refresh()
    state.answer = undefined
    await hold.refresh()
    expect(hold.reading().nodeKeys).toBe('sealed')
    const asked = state.asked
    hold.reading()
    expect(state.asked).toBe(asked)
  })

  it('says announcing is off when the switch is off', () => {
    const { hold, state } = rig()
    state.switchOn = false
    expect(hold.reading().announcing).toBe('off')
  })

  it('puts no content id, key name or label from the node\'s answer in the reading or the log, whatever field carries it', async () => {
    const { hold, state, lines } = rig()
    const hostile = {
      op: 'publishing',
      keys: CID,
      plainLeft: NAME,
      roots: `${CID}`,
      names: { label: 'secret-label', name: NAME },
      republishes: { ok: CID, 'no-peer': NAME, failed: 'secret-label', skipped: [CID], extra: CID },
      cid: CID,
      label: 'secret-label',
      name: NAME
    } as unknown as IpfsPublishing
    state.answer = hostile
    await hold.refresh()
    const everything = JSON.stringify(hold.reading()) + lines.join('\n')
    for (const secret of [CID, NAME, 'secret-label', 'bafy', 'k51']) expect(everything).not.toContain(secret)
    expect(hold.reading()).toMatchObject({ nodeKeys: 'unknown', plainLeft: false, roots: 0, names: 0, republishes: REPUBLISHES })
  })

  it('bounds a count the node states beyond reason to what a number can hold', async () => {
    const { hold, state } = rig()
    state.answer = answer({ roots: Number.POSITIVE_INFINITY, names: -4, republishes: { ok: Number.NaN, 'no-peer': 1.5, failed: 2, skipped: 1e300 } })
    await hold.refresh()
    const reading = hold.reading()
    expect([reading.roots, reading.names]).toEqual([0, 0])
    expect(reading.republishes).toEqual({ ok: 0, 'no-peer': 0, failed: 2, skipped: 0 })
  })
})

/** A hold over a node that is ready, whose answer is `ask`. */
function rigWith (ask: PublishingHoldDeps['ask']): PublishingHold {
  let held = false
  return createPublishingHold({
    record: { read: () => ({ held, blocked: false }), write: (value) => { held = value; return true } },
    ask,
    node: { hold: () => {}, ensure: async () => {}, ready: () => true, onChange: () => () => {} },
    switchOn: () => true,
    relaySet: () => true,
    keyStorage: () => 'kept',
    log: () => {},
    sleep: async () => {}
  })
}

describe('cached data being cleared', () => {
  it('releases the node and records that it holds nothing, since the store its announces and names were kept in is gone', async () => {
    const { hold, node, record } = rig({ held: true })
    await hold.refresh()
    expect(hold.held()).toBe(true)
    hold.forgotten()
    expect(hold.held()).toBe(false)
    expect(node.holds.at(-1)).toBe(false)
    expect(record.held).toBe(false)
    expect(record.writes.at(-1)).toBe(false)
  })

  it('forgets what the node last said it kept, so the report does not state roots that are gone', async () => {
    const { hold } = rig({ answer: answer({ roots: 3, names: 2 }) })
    await hold.refresh()
    expect(hold.reading()).toMatchObject({ roots: 3, names: 2 })
    hold.forgotten()
    expect(hold.reading()).toMatchObject({ roots: 0, names: 0, nodeKeys: 'unknown', held: false })
  })

  it('holds the node again when it is next asked and keeps something, as before', async () => {
    const { hold } = rig({ answer: answer({ roots: 1 }) })
    await hold.refresh()
    hold.forgotten()
    await hold.refresh()
    expect(hold.held()).toBe(true)
  })

  it('does nothing in a private session, which holds nothing and keeps no record', () => {
    const { hold, node } = rig({ privateSession: true })
    expect(() => { hold.forgotten() }).not.toThrow()
    expect(hold.held()).toBe(false)
    expect(node.holds.every((on) => !on)).toBe(true)
  })
})
