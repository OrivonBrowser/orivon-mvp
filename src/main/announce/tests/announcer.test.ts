import { describe, expect, it, vi } from 'vitest'
import type { IpfsPublished } from '../../../protocols/verifier-host/keep-protocol.js'
import { NODE_DOWN_WORDS, NO_NODE_WORDS, SPACE_FULL_WORDS } from '../../../protocols/verifier-host/keep-words.js'
import type { HostReplies } from '../../../protocols/verifier-host/protocol.js'
import type { PublishVerdict } from '../../publish-scan/gate.js'
import { NO_WAY_WORDS, PAUSED_WORDS, createAnnouncer } from '../announcer.js'
import { AnnounceStats } from '../stats.js'
import { NOT_NOW, PUBLISH } from '../yes-sheet.js'
import { CID, CLEAN, NAME, OTHER, OTHER_SITE, PUBLISH_ANYWAY, SITE, announces, callOf, finding, rejection, setup } from './announcer-rig.test-helpers.js'
import type { Setup } from './announcer-rig.test-helpers.js'

describe('provide: the order of the checks', () => {
  it('checks the folder is the caller\'s, then scans, then asks the person, and only then announces', async () => {
    const { announcer, events } = setup()
    expect(await announcer.provide(callOf(), CID)).toEqual({ verdict: 'ok', blocks: 3, bytes: 1200 })
    expect(events).toEqual(['pins', 'check', 'ask', 'open-port', 'node:provide'])
  })

  it('refuses text that is no content id as invalid, before anything is asked of anyone, with or without a relay', async () => {
    for (const relay of [true, false]) {
      const { announcer, events } = setup({ relay })
      expect((await rejection(announcer.provide(callOf(), 'not a content id'))).code).toBe('invalid')
      expect(events).toEqual([])
    }
  })

  it('answers unavailable in words that name the relay when none is set, and reads, scans, asks and announces nothing', async () => {
    const { announcer, events, stats } = setup({ relay: false })
    const error = await rejection(announcer.provide(callOf(), CID))
    expect(error.code).toBe('unavailable')
    expect(error.message).toBe(NO_WAY_WORDS)
    expect(error.message).toMatch(/relay/)
    expect(events).toEqual([])
    expect(stats.reading().announces).toMatchObject({ 'no-way': 1, ok: 0 })
  })

  it('answers unavailable in words of its own when the person switched announcing off, and reads, scans, asks and announces nothing', async () => {
    const { announcer, events, stats, sent } = setup({ announcing: false })
    const error = await rejection(announcer.provide(callOf(), CID))
    expect(error.code).toBe('unavailable')
    expect(error.message).toBe(PAUSED_WORDS)
    expect(PAUSED_WORDS).not.toBe(NO_WAY_WORDS)
    expect(events).toEqual([])
    expect(sent).toEqual([])
    expect(stats.reading().announces).toMatchObject({ paused: 1, 'no-way': 0, ok: 0 })
  })

  it('says a relay is missing before it says announcing is switched off, since a relay is what the person must set first', async () => {
    const { announcer, stats } = setup({ relay: false, announcing: false })
    expect((await rejection(announcer.provide(callOf(), CID))).message).toBe(NO_WAY_WORDS)
    expect(stats.reading().announces).toMatchObject({ 'no-way': 1, paused: 0 })
  })

  it('refuses a folder the caller does not keep as invalid, and scans, asks and announces nothing; another site\'s folder is the same', async () => {
    const { announcer, events, sent } = setup()
    expect((await rejection(announcer.provide(callOf(), OTHER))).code).toBe('invalid')
    expect((await rejection(announcer.provide(callOf('site:https://c.example'), CID))).code).toBe('invalid')
    expect(events).toEqual(['pins', 'pins'])
    expect(sent).toEqual([])
  })

  it('answers unavailable, not invalid, when the node cannot say what the caller keeps, and announces nothing', async () => {
    const { announcer, state, sent, events } = setup()
    state.pinsFailure = 'unavailable'
    expect((await rejection(announcer.provide(callOf(), CID))).code).toBe('unavailable')
    expect(events).toEqual(['pins'])
    expect(sent).toEqual([])
  })

  it('announces nothing when the check itself fails', async () => {
    const { announcer, state, sent, asked, stats } = setup()
    state.verdict = new Error('the scan broke')
    expect(await announcer.provide(callOf(), CID)).toEqual({ verdict: 'unscanned', reason: 'unavailable' })
    expect(asked).toEqual([])
    expect(sent).toEqual([])
    expect(stats.reading().announces).toMatchObject({ unscanned: 1, ok: 0 })
  })

  it('announces nothing when the node refuses the announce, and tells the caller the node could not', async () => {
    const { announcer, state, sent } = setup()
    state.nodeFailure = 'unavailable'
    expect((await rejection(announcer.provide(callOf(), CID))).code).toBe('unavailable')
    expect(sent.map(({ op }) => op.op)).toEqual(['provide'])
  })
})

describe('provide: the verdict reaches the caller as a value, and only ok announces', () => {
  const verdicts: Array<[string, PublishVerdict, unknown]> = [
    ['exclude', { ok: false, answer: 'exclude', findings: [finding('secret')], exclude: ['private/key.txt', 'a'.repeat(2000)] }, { verdict: 'exclude', paths: ['private/key.txt'] }],
    ['ask-agent', { ok: false, answer: 'ask-agent', findings: [finding('secret'), finding('location'), finding('secret')] }, { verdict: 'ask-agent', kinds: ['secret', 'location'] }],
    ['dismissed', { ok: false, answer: 'dismissed', findings: [finding('image-metadata')] }, { verdict: 'dismissed' }],
    ['unscanned (invalid)', { ok: false, answer: 'unscanned', reason: 'invalid' }, { verdict: 'unscanned', reason: 'invalid' }],
    ['unscanned (not-kept)', { ok: false, answer: 'unscanned', reason: 'not-kept' }, { verdict: 'unscanned', reason: 'not-kept' }],
    ['unscanned (unavailable)', { ok: false, answer: 'unscanned', reason: 'unavailable' }, { verdict: 'unscanned', reason: 'unavailable' }],
    ['unscanned (cancelled)', { ok: false, answer: 'unscanned', reason: 'cancelled' }, { verdict: 'unscanned', reason: 'cancelled' }]
  ]

  it.each(verdicts)('%s: the caller is told and the person is not asked, nothing is announced and nothing is remembered', async (_name, verdict, expected) => {
    const { announcer, state, sent, asked, stats } = setup()
    state.verdict = verdict
    expect(await announcer.provide(callOf(), CID)).toEqual(expected)
    expect(asked).toEqual([])
    expect(sent).toEqual([])
    expect(announcer.yes.size).toBe(0)
    const reading = stats.reading()
    expect(reading.verdicts[verdict.ok ? 'ok' : verdict.answer]).toBe(1)
    expect(reading.announces.ok).toBe(0)
  })

  it('never lets an unscanned folder through, whatever else says yes: a remembered yes, a switched-off sheet', async () => {
    const { announcer, state, sent } = setup()
    expect(await announcer.provide(callOf(), CID)).toMatchObject({ verdict: 'ok' })
    await announcer.unprovide(callOf(), CID)
    announcer.yes.remember(SITE, CID)
    state.askBefore = false
    state.verdict = { ok: false, answer: 'unscanned', reason: 'unavailable' }
    sent.length = 0
    expect(await announcer.provide(callOf(), CID)).toEqual({ verdict: 'unscanned', reason: 'unavailable' })
    expect(announces(sent)).toBe(0)
  })

  it('tells the caller the folder was not announced, and not why, when the person said Not now or closed the sheet', async () => {
    for (const answer of [{ response: NOT_NOW, clicked: true as const }, { response: NOT_NOW }, { response: PUBLISH }]) {
      const { announcer, state, sent } = setup()
      state.answer = answer
      expect(await announcer.provide(callOf(), CID)).toEqual({ verdict: 'declined' })
      expect(sent).toEqual([])
      expect(announcer.yes.size).toBe(0)
    }
  })
})

describe('provide: the person\'s yes', () => {
  it('shows a sheet that names the page, the folder, where it will be reachable and that it cannot be taken back', async () => {
    const { announcer, asked } = setup()
    await announcer.provide(callOf(), CID)
    expect(asked).toHaveLength(1)
    const [spec] = asked
    expect(spec?.origin).toBe('https://a.example')
    expect(spec?.facts?.join('\n')).toContain(`${CID.slice(0, 8)}...${CID.slice(-6)}`)
    expect(spec?.facts?.join('\n')).not.toContain(CID)
    expect(spec?.facts?.join('\n')).toMatch(/Reachable: from this computer/)
    expect(`${spec?.message ?? ''} ${spec?.facts?.join(' ') ?? ''}`).toMatch(/cannot be taken back/)
    expect(spec?.buttons).toEqual(['Not now', 'Publish'])
    expect(spec?.cancelId).toBe(NOT_NOW)
    expect(spec?.guarded).toContain(PUBLISH)
  })

  it('keeps the yes for that caller and that folder: the same bytes are not asked about twice', async () => {
    const { announcer, asked, stats } = setup()
    await announcer.provide(callOf(), CID)
    await announcer.provide(callOf(), CID)
    expect(asked).toHaveLength(1)
    expect(stats.reading().sheet).toMatchObject({ asked: 1, publish: 1, remembered: 1 })
  })

  it('asks again for a folder once a partition of the caller was retired, as a Delete of the site does, since the yes was for the site as it was', async () => {
    const { announcer, asked, state } = setup()
    await announcer.provide(callOf(), CID)
    expect(asked).toHaveLength(1)
    state.retirements = 1
    await announcer.provide(callOf(), CID)
    expect(asked).toHaveLength(2)
    await announcer.provide(callOf(), CID)
    expect(asked).toHaveLength(2)
  })

  it('asks again for another folder of the same caller and for the same folder of another caller', async () => {
    const { announcer, asked, state } = setup()
    state.pins[SITE] = [CID, OTHER]
    await announcer.provide(callOf(), CID)
    await announcer.provide(callOf(), OTHER)
    await announcer.provide(callOf(OTHER_SITE), CID)
    expect(asked).toHaveLength(3)
  })

  it('does not keep a Not now: the next call asks again', async () => {
    const { announcer, asked, state } = setup()
    state.answer = { response: NOT_NOW, clicked: true }
    await announcer.provide(callOf(), CID)
    state.answer = { response: PUBLISH, clicked: true }
    expect(await announcer.provide(callOf(), CID)).toMatchObject({ verdict: 'ok' })
    expect(asked).toHaveLength(2)
  })

  it('does not take Publish anyway on the scan sheet for the yes: the announce sheet follows it, and the node is asked only after the person publishes on it', async () => {
    const { announcer, state, asked, events, stats } = setup()
    state.verdict = PUBLISH_ANYWAY
    expect(await announcer.provide(callOf(), CID)).toMatchObject({ verdict: 'ok' })
    expect(events).toEqual(['pins', 'check', 'ask', 'open-port', 'node:provide'])
    expect(asked).toHaveLength(1)
    expect(asked[0]?.title).toBe('Publish this site?')
    expect(announcer.yes.has(SITE, CID)).toBe(true)
    expect(stats.reading().sheet).toMatchObject({ asked: 1, publish: 1 })
    expect(stats.reading().sheet).not.toHaveProperty('given-by-scan')
  })

  it('announces nothing, and keeps no yes, when the person says Not now to the announce sheet after Publish anyway on the scan sheet', async () => {
    const { announcer, state, asked, sent, stats } = setup()
    state.verdict = PUBLISH_ANYWAY
    state.answer = { response: NOT_NOW, clicked: true }
    expect(await announcer.provide(callOf(), CID)).toEqual({ verdict: 'declined' })
    expect(asked).toHaveLength(1)
    expect(sent).toEqual([])
    expect(announcer.yes.has(SITE, CID)).toBe(false)
    expect(announcer.yes.size).toBe(0)
    expect(stats.reading().announces).toMatchObject({ declined: 1, ok: 0 })
    expect(stats.reading().sheet).toMatchObject({ asked: 1, 'not-now': 1, publish: 0 })
  })

  it('announces nothing when the announce sheet is closed without an answer after Publish anyway on the scan sheet', async () => {
    const { announcer, state, sent } = setup()
    state.verdict = PUBLISH_ANYWAY
    state.answer = { response: PUBLISH }
    expect(await announcer.provide(callOf(), CID)).toEqual({ verdict: 'declined' })
    expect(sent).toEqual([])
  })

  it('asks no second time for a folder whose announce yes is kept, or while the sheet is switched off, though the scan was answered with Publish anyway', async () => {
    const kept = setup()
    kept.state.verdict = PUBLISH_ANYWAY
    kept.announcer.yes.remember(SITE, CID)
    expect(await kept.announcer.provide(callOf(), CID)).toMatchObject({ verdict: 'ok' })
    expect(kept.asked).toEqual([])
    const off = setup()
    off.state.verdict = PUBLISH_ANYWAY
    off.state.askBefore = false
    expect(await off.announcer.provide(callOf(), CID)).toMatchObject({ verdict: 'ok' })
    expect(off.asked).toEqual([])
  })

  it('asks no one while the sheet is switched off, and still runs the check first', async () => {
    const { announcer, state, asked, events } = setup()
    state.askBefore = false
    expect(await announcer.provide(callOf(), CID)).toMatchObject({ verdict: 'ok' })
    expect(asked).toEqual([])
    expect(events).toEqual(['pins', 'check', 'open-port', 'node:provide'])
  })

  it('shows one sheet when the same caller asks twice at once', async () => {
    const { announcer, state, asked } = setup()
    let release: () => void = () => {}
    state.holdSheet = new Promise<void>((resolve) => { release = resolve })
    const first = announcer.provide(callOf(), CID)
    const second = announcer.provide(callOf(), CID)
    await new Promise((resolve) => setTimeout(resolve, 10))
    release()
    expect(await Promise.all([first, second])).toEqual([{ verdict: 'ok', blocks: 3, bytes: 1200 }, { verdict: 'ok', blocks: 3, bytes: 1200 }])
    expect(asked).toHaveLength(1)
  })

  it('announces nothing when the call ends while the sheet is up, and keeps no yes', async () => {
    const { announcer, state, sent, stats } = setup()
    const controller = new AbortController()
    let release: () => void = () => {}
    state.holdSheet = new Promise<void>((resolve) => { release = resolve })
    const running = rejection(announcer.provide(callOf(SITE, controller.signal), CID))
    await new Promise((resolve) => setTimeout(resolve, 10))
    controller.abort()
    release()
    expect((await running).code).toBe('unavailable')
    expect(sent).toEqual([])
    expect(announcer.yes.size).toBe(0)
    expect(stats.reading().announces).toMatchObject({ stopped: 1, ok: 0 })
  })

  it('announces nothing when the call ended before the sheet was shown', async () => {
    const { announcer, asked, sent } = setup()
    const controller = new AbortController()
    controller.abort()
    expect((await rejection(announcer.provide(callOf(SITE, controller.signal), CID))).code).toBe('unavailable')
    expect(asked).toEqual([])
    expect(sent).toEqual([])
  })

  it('keeps the yes when the node fails after it, so a retry does not ask again', async () => {
    const { announcer, state, asked } = setup()
    state.nodeFailure = 'unavailable'
    await rejection(announcer.provide(callOf(), CID))
    state.nodeFailure = undefined
    expect(await announcer.provide(callOf(), CID)).toMatchObject({ verdict: 'ok' })
    expect(asked).toHaveLength(1)
  })

  it('gives the sheet a link that opens the sealed preview of that folder for that caller', async () => {
    const { announcer, asked, previewed, state, stats } = setup({ previews: true })
    state.holdSheet = Promise.resolve()
    await announcer.provide(callOf(), CID)
    expect(asked[0]?.link).toMatch(/preview/i)
    state.onLink?.()
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(previewed).toHaveLength(1)
    expect(previewed[0]).toMatchObject({ caller: SITE, cid: CID, origin: 'https://a.example', sender: 7 })
    expect(stats.reading().sheet.previewed).toBe(1)
  })

  it('draws no link when the browser has no previews', async () => {
    const { announcer, state } = setup()
    await announcer.provide(callOf(), CID)
    expect(state.onLink).toBeUndefined()
  })
})

describe('unprovide', () => {
  it('stops the announce, forgets the yes so announcing again is a new question, and says so', async () => {
    const { announcer, asked } = setup()
    await announcer.provide(callOf(), CID)
    expect(await announcer.unprovide(callOf(), CID)).toBe(true)
    expect(announcer.yes.has(SITE, CID)).toBe(false)
    await announcer.provide(callOf(), CID)
    expect(asked).toHaveLength(2)
  })

  it('answers false for a folder that was not announced, which includes another site\'s announce', async () => {
    const { announcer } = setup()
    await announcer.provide(callOf(OTHER_SITE), CID)
    expect(await announcer.unprovide(callOf(), CID)).toBe(false)
  })

  it('refuses text that is no content id as invalid', async () => {
    const { announcer } = setup()
    expect((await rejection(announcer.unprovide(callOf(), 'nope'))).code).toBe('invalid')
  })

  it('needs no relay to stop announcing: the node answers for itself', async () => {
    const { announcer } = setup({ relay: false })
    expect(await announcer.unprovide(callOf(), CID)).toBe(false)
  })
})

describe('published', () => {
  it('lists what the caller keeps with where it is held, whether it is announced and the names that point at it', async () => {
    const { announcer, state } = setup()
    state.pins[SITE] = [CID, OTHER]
    state.provided[SITE] = [{ cid: CID, announced: 1_700_000_000_000 }, { cid: OTHER, announced: null }]
    state.keys[SITE] = [{ label: 'site', name: NAME, cid: CID, sequence: 2, published: 1 }]
    expect(await announcer.published(callOf())).toEqual({
      relay: 'set',
      reachable: true,
      reach: 'relay',
      sites: [
        { cid: CID, held: 'this-computer', announced: 'yes', names: [NAME], pin: { state: 'none' } },
        { cid: OTHER, held: 'this-computer', announced: 'pending', names: [], pin: { state: 'none' } }
      ]
    })
  })

  it('says a kept folder is not announced when it is not, and lists only the caller\'s own', async () => {
    const { announcer } = setup()
    expect(await announcer.published(callOf(OTHER_SITE))).toMatchObject({ sites: [{ cid: CID, announced: 'no' }, { cid: OTHER, announced: 'no' }] })
    expect(await announcer.published(callOf())).toMatchObject({ sites: [{ cid: CID, announced: 'no' }] })
  })

  it('says every folder is held here and announced nowhere while no relay is set, without asking the node about announcing', async () => {
    const { announcer, sent } = setup({ relay: false })
    expect(await announcer.published(callOf())).toEqual({ relay: 'none', reachable: false, reach: 'unreachable', reason: 'no-port-mapping', sites: [{ cid: CID, held: 'this-computer', announced: 'no', names: [], pin: { state: 'none' } }] })
    expect(sent).toEqual([])
  })

  it('says the same as with no relay while announcing is switched off: every folder is held here, announced nowhere, with the node not asked about announcing', async () => {
    const { announcer, sent, state } = setup({ announcing: false })
    state.provided[SITE] = [{ cid: CID, announced: 1_700_000_000_000 }]
    state.keys[SITE] = [{ label: 'site', name: NAME, cid: CID, sequence: 2, published: 1 }]
    expect(await announcer.published(callOf())).toEqual({ relay: 'none', reachable: false, reach: 'off', sites: [{ cid: CID, held: 'this-computer', announced: 'no', names: [], pin: { state: 'none' } }] })
    expect(sent).toEqual([])
  })

  it('answers unavailable when the node cannot say', async () => {
    const { announcer, state } = setup()
    state.pinsFailure = 'unavailable'
    expect((await rejection(announcer.published(callOf()))).code).toBe('unavailable')
  })
})

describe('published before the person has said yes', () => {
  it('lists every folder as held here and announced nowhere while the node is not started to publish, never unavailable, with the names its keys point at', async () => {
    const { announcer, sent, state, stats, lines } = setup({ relay: false, port: true })
    state.idle = true
    state.keys[SITE] = [{ label: 'site', name: NAME, cid: CID, sequence: 3, published: 1_800_000_000_000 }]
    expect(await announcer.published(callOf())).toEqual({ relay: 'none', reachable: false, reach: 'unreachable', reason: 'no-port-mapping', sites: [{ cid: CID, held: 'this-computer', announced: 'no', names: [NAME], pin: { state: 'none' } }] })
    expect(sent.map(({ op }) => op.op)).toEqual(['provided', 'keys'])
    expect(stats.reading().lists).toMatchObject({ idle: 1, listed: 0, unavailable: 0 })
    expect(lines).toContain('[ipfs-announce] list: idle')
  })

  it('records no reach for it, since nothing was asked of the router or the network', async () => {
    const { announcer, state, stats } = setup({ relay: false, port: true })
    state.idle = true
    await announcer.published(callOf())
    expect(stats.reading().reach.reach).toBe('unknown')
  })

  it('lists the folder as announced once the node publishes, with the same call', async () => {
    const { announcer, state } = setup({ relay: false, port: true })
    state.idle = true
    expect(await announcer.published(callOf())).toMatchObject({ sites: [{ cid: CID, announced: 'no' }] })
    state.idle = false
    await announcer.provide(callOf(), CID)
    expect(await announcer.published(callOf())).toMatchObject({ sites: [{ cid: CID, announced: 'pending' }] })
  })

  it('is still unavailable when the node does not answer, which is not a node that announces nothing', async () => {
    const { announcer, state, stats } = setup({ relay: false, port: true })
    state.nodeFailure = 'unavailable'
    expect((await rejection(announcer.published(callOf()))).code).toBe('unavailable')
    expect(stats.reading().lists).toMatchObject({ idle: 0, unavailable: 1 })
  })

  it('makes and lists a key while the node is not started to publish, since the node keeps its keys on every start, and says nothing is announced', async () => {
    const { announcer, state, sent } = setup({ relay: false, port: true })
    state.idle = true
    expect(await announcer.keyCreate(callOf(), 'second')).toEqual({ label: 'second', name: NAME })
    expect(await announcer.keys(callOf())).toHaveLength(2)
    expect(await announcer.peerAddresses(callOf())).toEqual({ peer: '', addresses: [] })
    expect(sent.map(({ op }) => op.op)).toEqual(['key-create', 'keys', 'provided'])
  })
})

describe('the words a page is told of why the node cannot answer', () => {
  it.each([NO_NODE_WORDS, SPACE_FULL_WORDS])('passes on %j for a node that cannot list what the caller keeps', async (words) => {
    const { announcer, state } = setup()
    state.pinsFailure = 'unavailable'
    state.failureReason = words
    expect(await rejection(announcer.published(callOf()))).toEqual(expect.objectContaining({ code: 'unavailable', message: words }))
    expect(await rejection(announcer.provide(callOf(), CID))).toEqual(expect.objectContaining({ code: 'unavailable', message: words }))
  })

  it('passes on the words of a node that is not running, and none of its own detail', async () => {
    const { announcer, state } = setup()
    state.nodeFailure = 'unavailable'
    state.failureReason = `${NODE_DOWN_WORDS}: connect ECONNREFUSED 127.0.0.1:4001`
    expect(await rejection(announcer.published(callOf()))).toEqual(expect.objectContaining({ code: 'unavailable', message: NODE_DOWN_WORDS }))
  })

  it('tells a page the one wording of every other reason', async () => {
    const { announcer, state } = setup()
    state.pinsFailure = 'unavailable'
    state.failureReason = 'the node answered 503 to the list'
    expect(await rejection(announcer.published(callOf()))).toEqual(expect.objectContaining({ code: 'unavailable', message: 'no provider can answer this call now' }))
  })
})

describe('addresses', () => {
  it('lists the ipns name of each key the caller made and the ipfs address of each folder it announced, and no one else\'s', async () => {
    const { announcer, state } = setup()
    state.pins[SITE] = [CID, OTHER]
    state.provided[SITE] = [{ cid: CID, announced: 1_700_000_000_000 }, { cid: OTHER, announced: null }]
    state.keys[SITE] = [{ label: 'site', name: NAME, cid: null, sequence: null, published: null }]
    state.keys[OTHER_SITE] = [{ label: 'other', name: 'k51qzi5uqu5dh1111111111111111111111111111111111111111111', cid: null, sequence: null, published: null }]
    expect(await announcer.publishedAddresses(callOf())).toEqual([`ipns://${NAME}`, `ipfs://${CID}`, `ipfs://${OTHER}`])
  })

  it('does not list a folder that is kept but not announced, and asks the node nothing about announcing while no relay is set', async () => {
    const { announcer, state, sent } = setup()
    state.pins[SITE] = [CID]
    expect(await announcer.publishedAddresses(callOf())).toEqual([`ipns://${NAME}`])
    const without = setup({ relay: false })
    expect(await without.announcer.publishedAddresses(callOf())).toEqual([`ipns://${NAME}`])
    expect(without.sent.map((item) => item.op.op)).toEqual(['keys'])
    expect(sent.map((item) => item.op.op)).toEqual(['keys', 'provided'])
  })

  it('answers unavailable when the node cannot say', async () => {
    const { announcer, state } = setup()
    state.nodeFailure = 'unavailable'
    expect((await rejection(announcer.publishedAddresses(callOf()))).code).toBe('unavailable')
  })
})

describe('keyCreate', () => {
  it('makes a key under the label and answers its name', async () => {
    const { announcer } = setup()
    expect(await announcer.keyCreate(callOf(), 'my-site.v2')).toEqual({ label: 'my-site.v2', name: NAME })
  })

  it('makes no key while announcing is switched off, in the words of that', async () => {
    const { announcer, sent, stats } = setup({ announcing: false })
    expect(await rejection(announcer.keyCreate(callOf(), 'site'))).toMatchObject({ code: 'unavailable', message: PAUSED_WORDS })
    expect(sent).toEqual([])
    expect(stats.reading().keys).toMatchObject({ paused: 1, made: 0 })
  })

  it('refuses a label that is none as invalid, before anything is sent', async () => {
    const { announcer, sent } = setup()
    for (const label of ['', 'a b', 'x'.repeat(65), '../up']) expect((await rejection(announcer.keyCreate(callOf(), label))).code).toBe('invalid')
    expect(sent).toEqual([])
  })

  it('makes the key with no relay and no port to be reached through, since a node answers it before it was started to publish: only the switch stops it', async () => {
    const without = setup({ relay: false })
    expect(without.state.portOpens).toBe(false)
    expect(await without.announcer.keyCreate(callOf(), 'site2')).toEqual({ label: 'site2', name: NAME })
    expect(without.sent.map(({ op }) => op.op)).toEqual(['key-create'])
    expect(without.stats.reading().keys).toMatchObject({ made: 1, 'no-way': 0 })
    const paused = setup({ relay: false, announcing: false })
    expect(await rejection(paused.announcer.keyCreate(callOf(), 'site2'))).toMatchObject({ code: 'unavailable', message: PAUSED_WORDS })
    expect(paused.sent).toEqual([])
  })
})

describe('namePublish: the same order of checks, and only for the caller\'s own key and folder', () => {
  it('refuses a key the caller did not make as invalid, and scans, asks and names nothing', async () => {
    const { announcer, events, sent } = setup()
    expect((await rejection(announcer.namePublish(callOf(OTHER_SITE), 'site', CID))).code).toBe('invalid')
    expect(events).not.toContain('check')
    expect(events).not.toContain('ask')
    expect(sent.map(({ op }) => op.op)).toEqual(['keys'])
  })

  it('refuses a folder the caller does not keep as invalid, and scans, asks and names nothing', async () => {
    const { announcer, events, sent } = setup()
    expect((await rejection(announcer.namePublish(callOf(), 'site', OTHER))).code).toBe('invalid')
    expect(events).not.toContain('check')
    expect(sent.some(({ op }) => op.op === 'name-publish')).toBe(false)
  })

  it('refuses a malformed label and content id as invalid, before anything is asked of anyone, with or without a relay', async () => {
    for (const relay of [true, false]) {
      const { announcer, events } = setup({ relay })
      expect((await rejection(announcer.namePublish(callOf(), 'a b', CID))).code).toBe('invalid')
      expect((await rejection(announcer.namePublish(callOf(), 'site', 'nope'))).code).toBe('invalid')
      expect(events).toEqual([])
    }
  })

  it('answers unavailable in words that name the relay for a folder that is not announced when no way to be reached is set, scans and asks nothing, and names nothing', async () => {
    const { announcer, sent, events, stats } = setup({ relay: false })
    expect(await rejection(announcer.namePublish(callOf(), 'site', CID))).toMatchObject({ code: 'unavailable', message: NO_WAY_WORDS })
    expect(sent.some(({ op }) => op.op === 'name-publish')).toBe(false)
    expect(events).not.toContain('check')
    expect(events).not.toContain('ask')
    expect(stats.reading().names).toMatchObject({ 'no-way': 1, ok: 0 })
  })

  it('names a folder that is already announced with no way to be reached set, as it asks nothing of the person and starts nothing', async () => {
    const { announcer, state, events } = setup({ relay: false })
    state.provided[SITE] = [{ cid: CID, announced: 1_700_000_000_000 }]
    expect(await announcer.namePublish(callOf(), 'site', CID)).toEqual({ verdict: 'ok', name: NAME, sequence: 1, peers: 2 })
    expect(events).not.toContain('check')
    expect(events).not.toContain('ask')
  })

  it('tells how far the put of the name got when the node says, with the peers it had then, and nothing of it when the node does not', async () => {
    const { announcer, state } = setup({ relay: false })
    state.provided[SITE] = [{ cid: CID, announced: 1_700_000_000_000 }]
    expect(await announcer.namePublish(callOf(), 'site', CID)).toEqual({ verdict: 'ok', name: NAME, sequence: 1, peers: 2 })
    state.publishPut = 'pending'
    expect(await announcer.namePublish(callOf(), 'site', CID)).toEqual({ verdict: 'ok', name: NAME, sequence: 1, peers: 0, put: 'pending' })
    state.publishPut = 'done'
    expect(await announcer.namePublish(callOf(), 'site', CID)).toEqual({ verdict: 'ok', name: NAME, sequence: 1, peers: 2, put: 'done' })
  })

  it('names a folder the node says nothing of announcing, as a node that was not started to announce does: it is not announced yet, so the check and the yes come first', async () => {
    const { announcer, state, events, asked } = setup()
    state.idle = true
    expect(await announcer.namePublish(callOf(), 'site', CID)).toEqual({ verdict: 'ok', name: NAME, sequence: 1, peers: 2 })
    expect(events).toEqual(['node:keys', 'pins', 'node:provided', 'check', 'ask', 'open-port', 'node:name-publish'])
    expect(asked).toHaveLength(1)
    const declined = setup()
    declined.state.idle = true
    declined.state.answer = { response: NOT_NOW, clicked: true }
    expect(await declined.announcer.namePublish(callOf(), 'site', CID)).toEqual({ verdict: 'declined' })
    expect(declined.sent.some(({ op }) => op.op === 'name-publish')).toBe(false)
  })

  it('is unavailable, and asks the person nothing, when the node does not answer what it announces', async () => {
    const { announcer, state, events } = setup()
    state.providedFails = true
    expect((await rejection(announcer.namePublish(callOf(), 'site', CID))).code).toBe('unavailable')
    expect(events).not.toContain('ask')
  })

  it('names nothing while announcing is switched off, in the words of that', async () => {
    const { announcer, sent, stats } = setup({ announcing: false })
    expect(await rejection(announcer.namePublish(callOf(), 'site', CID))).toMatchObject({ code: 'unavailable', message: PAUSED_WORDS })
    expect(sent).toEqual([])
    expect(stats.reading().names).toMatchObject({ paused: 1, ok: 0 })
  })

  it('scans and asks first when the folder is not announced yet, then names it', async () => {
    const { announcer, events } = setup()
    expect(await announcer.namePublish(callOf(), 'site', CID)).toEqual({ verdict: 'ok', name: NAME, sequence: 1, peers: 2 })
    expect(events).toEqual(['node:keys', 'pins', 'node:provided', 'check', 'ask', 'open-port', 'node:name-publish'])
  })

  it('asks the announce sheet before naming a folder after Publish anyway on the scan sheet, and names nothing on Not now', async () => {
    const named = setup()
    named.state.verdict = PUBLISH_ANYWAY
    expect(await named.announcer.namePublish(callOf(), 'site', CID)).toMatchObject({ verdict: 'ok' })
    expect(named.events).toEqual(['node:keys', 'pins', 'node:provided', 'check', 'ask', 'open-port', 'node:name-publish'])
    const declined = setup()
    declined.state.verdict = PUBLISH_ANYWAY
    declined.state.answer = { response: NOT_NOW, clicked: true }
    expect(await declined.announcer.namePublish(callOf(), 'site', CID)).toEqual({ verdict: 'declined' })
    expect(declined.sent.some(({ op }) => op.op === 'name-publish')).toBe(false)
  })

  it('names a folder that is already announced without scanning or asking again', async () => {
    const { announcer, events } = setup()
    await announcer.provide(callOf(), CID)
    events.length = 0
    expect(await announcer.namePublish(callOf(), 'site', CID)).toMatchObject({ verdict: 'ok' })
    expect(events).not.toContain('check')
    expect(events).not.toContain('ask')
  })

  it('asks again to name a folder whose announce was withdrawn, since the yes went with it', async () => {
    const { announcer, asked } = setup()
    await announcer.provide(callOf(), CID)
    await announcer.unprovide(callOf(), CID)
    await announcer.namePublish(callOf(), 'site', CID)
    expect(asked).toHaveLength(2)
  })

  it.each(cases())('%s: names nothing and tells the caller the verdict', async (_name, verdict, expected) => {
    const { announcer, state, sent } = setup()
    state.verdict = verdict
    expect(await announcer.namePublish(callOf(), 'site', CID)).toEqual(expected)
    expect(sent.some(({ op }) => op.op === 'name-publish')).toBe(false)
  })

  it('names nothing when the person says Not now', async () => {
    const { announcer, state, sent } = setup()
    state.answer = { response: NOT_NOW, clicked: true }
    expect(await announcer.namePublish(callOf(), 'site', CID)).toEqual({ verdict: 'declined' })
    expect(sent.some(({ op }) => op.op === 'name-publish')).toBe(false)
  })
})

function cases (): Array<[string, PublishVerdict, unknown]> {
  return [
    ['exclude', { ok: false, answer: 'exclude', findings: [finding('secret')], exclude: ['a.txt'] }, { verdict: 'exclude', paths: ['a.txt'] }],
    ['ask-agent', { ok: false, answer: 'ask-agent', findings: [finding('location')] }, { verdict: 'ask-agent', kinds: ['location'] }],
    ['dismissed', { ok: false, answer: 'dismissed', findings: [finding('secret')] }, { verdict: 'dismissed' }],
    ['unscanned', { ok: false, answer: 'unscanned', reason: 'unavailable' }, { verdict: 'unscanned', reason: 'unavailable' }]
  ]
}

describe('what the report may hold', () => {
  it('counts every outcome and puts no content id, key, name or label in a count, a log line or the reading', async () => {
    const { announcer, state, stats, lines } = setup()
    await announcer.provide(callOf(), CID)
    await announcer.keyCreate(callOf(), 'secret-label')
    await announcer.namePublish(callOf(), 'site', CID)
    await announcer.published(callOf())
    await announcer.unprovide(callOf(), CID)
    state.verdict = { ok: false, answer: 'dismissed', findings: [] }
    await announcer.provide(callOf(OTHER_SITE), OTHER)
    const reading = stats.reading()
    expect(reading.relaySet).toBe(true)
    expect(reading.announces).toMatchObject({ ok: 1, dismissed: 1 })
    expect(reading.keys).toMatchObject({ made: 1 })
    expect(reading.names).toMatchObject({ ok: 1 })
    expect(reading.lists).toMatchObject({ listed: 1 })
    expect(reading.withdrawals).toMatchObject({ withdrawn: 1 })
    const everything = JSON.stringify(reading) + lines.join('\n')
    for (const secret of [CID, OTHER, NAME, 'secret-label', 'a.example', 'b.example', 'site:']) expect(everything).not.toContain(secret)
  })

  it('states whether a relay is set as of the reading, never its address', () => {
    const { stats, state } = setup({ relay: false })
    expect(stats.reading().relaySet).toBe(false)
    state.relay = true
    expect(stats.reading().relaySet).toBe(true)
  })
})

describe('saying that what the node keeps may have changed', () => {
  it('says so after an announce, a withdrawal, a key made and a name published, once each', async () => {
    const { announcer, changes } = setup()
    await announcer.provide(callOf(), CID)
    expect(changes.count).toBe(1)
    await announcer.keyCreate(callOf(), 'site2')
    expect(changes.count).toBe(2)
    await announcer.namePublish(callOf(), 'site', CID)
    expect(changes.count).toBe(3)
    await announcer.unprovide(callOf(), CID)
    expect(changes.count).toBe(4)
  })

  it('says nothing for a call that changed nothing: a refusal, a Not now, a verdict that stops it, a folder not announced, a node that failed or a listing', async () => {
    const { announcer, changes, state } = setup()
    await rejection(announcer.provide(callOf(), 'nope'))
    await rejection(announcer.provide(callOf(), OTHER))
    state.answer = { response: NOT_NOW, clicked: true }
    expect(await announcer.provide(callOf(), CID)).toEqual({ verdict: 'declined' })
    state.answer = { response: PUBLISH, clicked: true }
    state.verdict = { ok: false, answer: 'dismissed', findings: [] }
    expect(await announcer.provide(callOf(), CID)).toEqual({ verdict: 'dismissed' })
    expect(await announcer.unprovide(callOf(), CID)).toBe(false)
    await announcer.published(callOf())
    state.nodeFailure = 'unavailable'
    await rejection(announcer.keyCreate(callOf(), 'site3'))
    expect(changes.count).toBe(0)
  })

  it('says nothing while announcing is switched off', async () => {
    const { announcer, changes } = setup({ announcing: false })
    await rejection(announcer.provide(callOf(), CID))
    await rejection(announcer.keyCreate(callOf(), 'site'))
    await rejection(announcer.namePublish(callOf(), 'site', CID))
    expect(changes.count).toBe(0)
  })

  it('does not fail a call because the one told of the change throws', async () => {
    const failing = createAnnouncer({
      verifier: { verifierIpfsPins: async () => ({ ok: true, pins: [{ cid: CID }] }) as HostReplies['ipfs-pins'], verifierIpfsPublish: async () => ({ ok: true, published: { op: 'provide', cid: CID, blocks: 1, bytes: 1 } }) },
      check: async () => CLEAN,
      ask: async () => ({ response: PUBLISH, clicked: true, checkboxChecked: false }),
      relaySet: () => true,
      onChange: () => { throw new Error('nobody home') },
      stats: new AnnounceStats(() => {}, () => true)
    })
    expect(await failing.provide(callOf(), CID)).toMatchObject({ verdict: 'ok' })
  })
})
