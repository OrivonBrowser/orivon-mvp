import { describe, expect, it } from 'vitest'
import { MARK_LIMITS } from '../../../contracts/index.js'
import type { MarkFeedMessage } from '../../../trust/mark-draw.js'
import { neutralMark } from '../../browsing/page-mark.js'
import type { PageMark } from '../../browsing/page-mark.js'
import { createMarkDocuments, holdsScoreGrant, MAX_SLOTS } from '../mark-documents.js'
import type { DocumentLink } from '../mark-documents.js'

const ORIGIN = 'https://shop.example'
const judged = (level: 1 | 2 | 3 | 4): PageMark => ({ why: 'judged', level, provider: 'Test provider', look: undefined, warnings: [] })
const warnedBy = (level: 1 | 2 | 3 | 4): PageMark => ({ ...judged(level), warnings: [{ by: 'Guard', kind: 'phishing' }] })
const settle = async (): Promise<void> => { for (let turn = 0; turn < 8; turn += 1) await Promise.resolve() }

interface Harness {
  readonly docs: ReturnType<typeof createMarkDocuments>
  readonly key: object
  readonly sent: MarkFeedMessage[]
  readonly asked: string[]
  /** The way of the document each mark was asked for. */
  readonly ways: Set<string | undefined>
  readonly logged: string[]
  readonly grants: Set<string>
  /** The person's switch on Web3 Score: `off` is true while it is switched off. */
  readonly switchState: { off: boolean }
  doc: string
  current: boolean
  answer: (subject: string) => Promise<PageMark>
}

function harness (answer: (subject: string) => Promise<PageMark> = async () => judged(3), granted = true): Harness {
  const sent: MarkFeedMessage[] = []
  const asked: string[] = []
  const ways = new Set<string | undefined>()
  const logged: string[] = []
  const grants = new Set<string>(granted ? [ORIGIN] : [])
  const switchState = { off: false }
  const state: Harness = {
    sent, asked, ways, logged, grants, switchState, key: {}, doc: '', current: true, answer,
    docs: createMarkDocuments({
      granted: (origin) => grants.has(origin),
      standardOff: () => switchState.off,
      markFor: async (_origin, subject, way) => { asked.push(subject); ways.add(way); return await state.answer(subject) },
      log: (line) => { logged.push(line) },
      defer: (run) => { queueMicrotask(run) }
    })
  }
  const link: DocumentLink = { origin: ORIGIN, way: () => 'socks5', send: (message) => { sent.push(message); return true }, current: () => state.current }
  state.doc = state.docs.open(state.key, link)
  return state
}

const draws = (h: Harness) => h.sent.flatMap((message) => message.type === 'draw' ? message.draws : [])

describe('createMarkDocuments', () => {
  it('asks the lookup once for a subject however many elements name it, and draws every one', async () => {
    const h = harness()
    h.docs.subjects(h.key, h.doc, [{ slot: 0, of: 'ipfs://a', size: 'm', v: 1 }, { slot: 1, of: 'ipfs://a', size: 's', v: 1 }])
    await settle()
    expect(h.asked).toEqual(['ipfs://a'])
    expect([...h.ways], 'by the way the document leaves').toEqual(['socks5'])
    expect(draws(h).map((draw) => [draw.slot, draw.mark])).toEqual([[0, 'web25'], [1, 'web25']])
  })

  it('echoes the version of the naming in every draw, so a draw for an element that had the place before can be told', async () => {
    const h = harness()
    h.docs.subjects(h.key, h.doc, [{ slot: 0, of: 'ipfs://a', size: 'm', v: 4 }])
    await settle()
    h.docs.subjects(h.key, h.doc, [{ slot: 0, of: 'ipfs://b', size: 'm', v: 9 }])
    await settle()
    expect(draws(h).map((draw) => draw.v)).toEqual([4, 9])
  })

  it('asks nothing and draws Web? with no result for a page without the grant', async () => {
    const h = harness(async () => judged(4), false)
    h.docs.subjects(h.key, h.doc, [{ slot: 0, of: 'ipfs://a', size: 'm', v: 1 }])
    await settle()
    expect(h.asked).toEqual([])
    expect(draws(h)[0]).toMatchObject({ mark: 'unscored', result: undefined })
  })

  it('asks nothing and draws Web? with a neutral result for a page that holds the grant while the person has Web3 Score switched off, and draws the level again once it is on', async () => {
    const h = harness(async () => judged(4))
    h.switchState.off = true
    h.docs.subjects(h.key, h.doc, [{ slot: 0, of: 'ipfs://a', size: 'm', v: 1 }])
    await settle()
    expect(h.asked).toEqual([])
    // The result is the one every neutral reason gives, so the page cannot tell the switch from a subject nobody judged.
    expect(draws(h)[0]).toMatchObject({ mark: 'unscored', result: { graded: 'unscored' } })
    expect(h.docs.pressed(h.key, h.doc, 0)).toMatchObject({ granted: true, outcome: { kind: 'neutral', reason: 'standard-off' } })

    h.switchState.off = false
    h.docs.refresh()
    await settle()
    expect(h.asked).toEqual(['ipfs://a'])
    expect(draws(h).at(-1)).toMatchObject({ mark: 'web3', result: { graded: 'web3', level: 4 } })
  })

  it('looks up at most the distinct subjects a document may, whatever the page rewrites `of` to, and draws the rest Web?', async () => {
    const h = harness()
    const items = Array.from({ length: MARK_LIMITS.perDocument + 6 }, (_, slot) => ({ slot, of: `ipfs://${String(slot)}`, size: 'm' as const, v: 1 }))
    for (let start = 0; start < items.length; start += 32) h.docs.subjects(h.key, h.doc, items.slice(start, start + 32))
    await settle()
    expect(h.asked).toHaveLength(MARK_LIMITS.perDocument)
    const past = draws(h).filter((draw) => draw.slot >= MARK_LIMITS.perDocument)
    expect(past).toHaveLength(6)
    expect(past.every((draw) => draw.mark === 'unscored' && draw.result?.graded === 'unscored')).toBe(true)
    h.docs.subjects(h.key, h.doc, [{ slot: 0, of: 'ipfs://again-new-subject', size: 'm', v: 1 }])
    await settle()
    expect(h.asked).toHaveLength(MARK_LIMITS.perDocument)
  })

  it('reads warned for a subject a provider warns about and not for one it does not', async () => {
    const h = harness(async (subject) => subject === 'ipfs://clean' ? judged(3) : warnedBy(3))
    h.docs.subjects(h.key, h.doc, [{ slot: 0, of: 'ipfs://warned', size: 'm', v: 1 }, { slot: 1, of: 'ipfs://clean', size: 'm', v: 1 }])
    await settle()
    const [warned, clean] = draws(h)
    expect(warned).toMatchObject({ warned: true, result: { graded: 'web25', warned: true } })
    expect(clean).toMatchObject({ warned: false })
    expect(Object.keys(clean?.result ?? {})).not.toContain('warned')
  })

  it('draws the "!" on Web? for a warning and reads no warned there, as for any other Web?', async () => {
    const h = harness(async (subject) => subject === 'ipfs://counted-nowhere' ? neutralMark('not-counted', [{ by: 'Guard', kind: 'phishing' }]) : neutralMark('not-judged'))
    h.docs.subjects(h.key, h.doc, [{ slot: 0, of: 'ipfs://counted-nowhere', size: 'm', v: 1 }, { slot: 1, of: 'ipfs://nobody', size: 'm', v: 1 }])
    await settle()
    const [warned, plain] = draws(h)
    expect(warned).toMatchObject({ mark: 'unscored', warned: true })
    expect(plain).toMatchObject({ mark: 'unscored', warned: false })
    expect(warned?.result).toEqual(plain?.result)
    expect(Object.keys(warned?.result ?? {})).toEqual(['graded'])
  })

  it('reads no warned for a subject past the limit, though the provider would have warned about it', async () => {
    const h = harness(async () => warnedBy(3))
    const items = Array.from({ length: MARK_LIMITS.perDocument + 2 }, (_, slot) => ({ slot, of: `ipfs://${String(slot)}`, size: 'm' as const, v: 1 }))
    for (let start = 0; start < items.length; start += 32) h.docs.subjects(h.key, h.doc, items.slice(start, start + 32))
    await settle()
    const [within, past] = [draws(h).filter((draw) => draw.slot < MARK_LIMITS.perDocument), draws(h).filter((draw) => draw.slot >= MARK_LIMITS.perDocument)]
    expect(within.every((draw) => draw.warned && draw.result?.warned === true)).toBe(true)
    expect(past).toHaveLength(2)
    expect(past.every((draw) => !draw.warned && Object.keys(draw.result ?? {}).join() === 'graded')).toBe(true)
  })

  it('draws again with warned when a provider starts to warn, which is a change of the result alone', async () => {
    let page = judged(3)
    const h = harness(async () => page)
    h.docs.subjects(h.key, h.doc, [{ slot: 0, of: 'ipfs://a', size: 'm', v: 1 }])
    await settle()
    page = warnedBy(3)
    h.docs.refresh()
    await settle()
    const [before, after] = draws(h)
    expect(before?.result).toEqual({ graded: 'web25', level: 3, provider: 'Test provider' })
    expect(after?.result).toEqual({ graded: 'web25', level: 3, provider: 'Test provider', warned: true })
  })

  it('draws a subject longer than the bound, or empty, Web? without asking', async () => {
    const h = harness()
    h.docs.subjects(h.key, h.doc, [{ slot: 0, of: 'x'.repeat(MARK_LIMITS.subjectChars + 1), size: 'm', v: 1 }, { slot: 1, of: '', size: 'm', v: 1 }])
    await settle()
    expect(h.asked).toEqual([])
    expect(draws(h).map((draw) => draw.mark)).toEqual(['unscored', 'unscored'])
  })

  it('draws again, without asking, when only the size changed, and asks again when the subject did', async () => {
    const h = harness()
    h.docs.subjects(h.key, h.doc, [{ slot: 0, of: 'ipfs://a', size: 'm', v: 1 }])
    await settle()
    h.docs.subjects(h.key, h.doc, [{ slot: 0, of: 'ipfs://a', size: 's', v: 1 }])
    await settle()
    expect(h.asked).toEqual(['ipfs://a'])
    expect(draws(h)).toHaveLength(2)
    h.docs.subjects(h.key, h.doc, [{ slot: 0, of: 'ipfs://b', size: 's', v: 1 }])
    await settle()
    expect(h.asked).toEqual(['ipfs://a', 'ipfs://b'])
  })

  it('drops an answer that a newer subject made obsolete', async () => {
    const release: Array<() => void> = []
    const h = harness(async (subject) => await new Promise<PageMark>((resolve) => { release.push(() => { resolve(subject === 'ipfs://slow' ? judged(4) : judged(1)) }) }))
    h.docs.subjects(h.key, h.doc, [{ slot: 0, of: 'ipfs://slow', size: 'm', v: 1 }])
    h.docs.subjects(h.key, h.doc, [{ slot: 0, of: 'ipfs://fast', size: 'm', v: 1 }])
    release[1]?.()
    release[0]?.()
    await settle()
    expect(draws(h).map((draw) => draw.mark)).toEqual(['web2'])
  })

  it('draws a failed lookup Web?, and forgets a limit so the next ask may fit', async () => {
    let calls = 0
    const h = harness(async () => { calls += 1; if (calls === 1) throw Object.assign(new Error('slow down'), { code: 'limit' }); return judged(2) })
    h.docs.subjects(h.key, h.doc, [{ slot: 0, of: 'ipfs://a', size: 'm', v: 1 }])
    await settle()
    expect(draws(h)[0]).toMatchObject({ mark: 'unscored' })
    h.docs.subjects(h.key, h.doc, [{ slot: 1, of: 'ipfs://a', size: 'm', v: 1 }])
    await settle()
    expect(h.asked).toEqual(['ipfs://a', 'ipfs://a'])
    expect(draws(h).at(-1)).toMatchObject({ slot: 1, mark: 'web25' })
  })

  it('ignores a message of a document that is gone, and of one never opened', async () => {
    const h = harness()
    const next = h.docs.open(h.key, { origin: ORIGIN, way: () => 'own', send: () => true, current: () => true })
    h.docs.subjects(h.key, h.doc, [{ slot: 0, of: 'ipfs://a', size: 'm', v: 1 }])
    h.docs.subjects({}, next, [{ slot: 0, of: 'ipfs://a', size: 'm', v: 1 }])
    await settle()
    expect(h.asked).toEqual([])
    expect(h.docs.pressed(h.key, h.doc, 0)).toBeUndefined()
  })

  it('keeps a place for only so many elements', async () => {
    const h = harness()
    for (let start = 0; start < MAX_SLOTS + 8; start += 64) {
      h.docs.subjects(h.key, h.doc, Array.from({ length: Math.min(64, MAX_SLOTS + 8 - start) }, (_, index) => ({ slot: start + index, of: 'ipfs://same', size: 'm' as const, v: 1 })))
    }
    await settle()
    expect(draws(h)).toHaveLength(MAX_SLOTS)
  })

  it('answers a press with the outcome and the grant at the moment of the press', async () => {
    const h = harness()
    h.docs.subjects(h.key, h.doc, [{ slot: 4, of: 'ipfs://a', size: 'm', v: 1 }])
    await settle()
    expect(h.docs.pressed(h.key, h.doc, 4)).toMatchObject({ subject: 'ipfs://a', origin: ORIGIN, granted: true, outcome: { kind: 'asked' } })
    h.grants.clear()
    expect(h.docs.pressed(h.key, h.doc, 4)?.granted).toBe(false)
    expect(h.docs.pressed(h.key, h.doc, 5)).toBeUndefined()
  })

  it('resolves everything again when the grant or the providers change, for the origin named or all', async () => {
    const h = harness()
    h.docs.subjects(h.key, h.doc, [{ slot: 0, of: 'ipfs://a', size: 'm', v: 1 }])
    await settle()
    h.grants.clear()
    h.docs.refresh('https://other.example')
    await settle()
    expect(draws(h)).toHaveLength(1)
    h.docs.refresh(ORIGIN)
    await settle()
    expect(draws(h).at(-1)).toMatchObject({ mark: 'unscored', result: undefined })
    h.grants.add(ORIGIN)
    h.docs.refresh()
    await settle()
    expect(draws(h).at(-1)).toMatchObject({ mark: 'web25' })
  })

  it('asks nothing on a refresh for a document whose page has moved on, and forgets it', async () => {
    const h = harness()
    h.docs.subjects(h.key, h.doc, [{ slot: 0, of: 'ipfs://a', size: 'm', v: 1 }])
    await settle()
    h.asked.length = 0
    h.current = false
    h.docs.refresh()
    await settle()
    expect(h.asked).toEqual([])
    expect(h.docs.marked(h.key)).toBe(false)
    h.current = true
    h.docs.refresh()
    await settle()
    expect(h.asked).toEqual([])
  })

  it('pulses only a document that has elements, and not after close', async () => {
    const h = harness()
    expect(h.docs.pulse(h.key)).toBe(false)
    h.docs.subjects(h.key, h.doc, [{ slot: 0, of: 'ipfs://a', size: 'm', v: 1 }])
    expect(h.docs.marked(h.key)).toBe(true)
    expect(h.docs.pulse(h.key)).toBe(true)
    expect(h.sent.at(-1)).toEqual({ type: 'pulse', doc: h.doc })
    h.docs.close(h.key)
    expect(h.docs.pulse(h.key)).toBe(false)
    expect(h.docs.marked(h.key)).toBe(false)
  })

  it('logs a summary of what the document drew, and says nothing new when it did not change', async () => {
    const h = harness(async (subject) => subject === 'ipfs://a' ? judged(3) : neutralMark('not-judged'))
    h.docs.subjects(h.key, h.doc, [{ slot: 0, of: 'ipfs://a', size: 'm', v: 1 }, { slot: 1, of: 'ipfs://b', size: 'm', v: 1 }])
    await settle()
    expect(h.logged).toEqual([`[marks] ${ORIGIN}: 2 marks: judged 1, not-judged 1`])
    h.docs.subjects(h.key, h.doc, [{ slot: 0, of: 'ipfs://a', size: 's', v: 1 }])
    await settle()
    expect(h.logged).toHaveLength(1)
  })
})

describe('holdsScoreGrant', () => {
  it('is the broker\'s own check: held when it passes, not held when it throws or there is no broker', () => {
    expect(holdsScoreGrant({ trust: { requireScoreGrant: () => undefined } }, ORIGIN)).toBe(true)
    expect(holdsScoreGrant({ trust: { requireScoreGrant: () => { throw new Error('denied') } } }, ORIGIN)).toBe(false)
    expect(holdsScoreGrant(undefined, ORIGIN)).toBe(false)
  })
})
