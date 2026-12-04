// What the send form's lookups are: the browser's own call of NAMES_PAY_0_1 payTo, shaped as a site's call is; the answer kept in main by an opaque id
// for as long as a send may start from it; the same call made again, with the same shape, right before a signature; and counts that carry no name and no account.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fail } from '../../../broker/errors.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { SEND_ENDINGS } from '../../diagnostics/send-lookup-hook.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { createStandardRouter } from '../../standards/standard-router.js'
import type { CodeProvider, StandardRouter } from '../../standards/standard-router.js'
import type { SendAsset } from '../send-assets.js'
import { sendAssets } from '../send-assets.js'
import { RECHECK_CHANGED_WORDS, RECHECK_UNREAD_WORDS, SEND_HELD_LIMIT, SEND_HELD_MS, createSendLookups } from '../send-lookups.js'
import type { AnswererKind, HeldLookup, LookupOutcome } from '../send-lookups.js'
import { createSendStats } from '../send-stats.js'

const asset = (id: string): SendAsset => {
  const found = sendAssets(true).find((candidate) => candidate.id === id)
  if (found === undefined) throw new Error(`no asset ${id}`)
  return found
}
const ETH = asset('ETH')
const BTC = asset('BTC')
const SEPOLIA = asset('ETH@sepolia')

const NAME = 'shop.fixturens'
const ACCOUNT = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
const OTHER_ACCOUNT = '0xAb5801a7D398351b8bE11C439e05C5B3259aeC9B'
const BITCOIN = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const FIXTURE = 'Fixture names'
const PAGE = { page: 1 }
const OTHER_PAGE = { page: 2 }

interface Call {
  readonly principal: string
  readonly code: string
  readonly fn: string
  readonly args: readonly unknown[]
  readonly options: Record<string, unknown>
}

const answer = (recipient: string | null, provenance: Record<string, unknown> = { by: FIXTURE, proven: false }): unknown => ({ recipient, provenance })

function rig (kinds: Record<string, AnswererKind> = {}) {
  const calls: Call[] = []
  const state: { reply: (call: Call) => Promise<unknown> } = { reply: async () => await Promise.resolve(answer(ACCOUNT)) }
  const callInternal = vi.fn(async (principal: string, code: string, fn: string, args: readonly unknown[], options: Record<string, unknown>) => {
    const call = { principal, code, fn, args, options }
    calls.push(call)
    return await state.reply(call)
  }) as unknown as StandardRouter['callInternal']
  const clock = { at: 1_000_000 }
  const counts = createSendStats()
  const problems: NewProblem[] = []
  const logged: string[] = []
  let numbered = 0
  const lookups = createSendLookups({
    callInternal,
    answererOf: (ending) => kinds[ending],
    now: () => clock.at,
    counts,
    noteProblem: (problem) => { problems.push(problem); return undefined },
    log: (line) => { logged.push(line) },
    newId: () => { numbered += 1; return `id-${String(numbered)}` }
  })
  return { lookups, calls, state, clock, counts, problems, logged }
}

const heldOf = (outcome: LookupOutcome): HeldLookup => {
  if ('refused' in outcome) throw new Error(`refused: ${outcome.refused}`)
  return outcome.held
}

describe('a lookup of a name', () => {
  it('is one call of NAMES_PAY_0_1 payTo as the wallet, with the text and the coin, and an option for the signal alone', async () => {
    const { lookups, calls } = rig()
    await lookups.lookup(PAGE, NAME, ETH)
    expect(calls).toHaveLength(1)
    const [call] = calls
    expect(call).toMatchObject({ principal: 'internal:wallet', code: 'NAMES_PAY_0_1', fn: 'payTo', args: [NAME, 60] })
    // No onBehalfOf, no parent, no provider, no lane, no sender: the resolver sees a call as any caller's.
    expect(Object.keys(call?.options ?? {})).toEqual(['signal'])
    expect(call?.options.signal).toBeInstanceOf(AbortSignal)
  })

  it('asks the coin the asset is paid on: Bitcoin on 0, Ethereum on 60, Sepolia on its own', async () => {
    const { lookups, calls } = rig()
    await lookups.lookup(PAGE, NAME, BTC)
    await lookups.lookup(PAGE, NAME, ETH)
    await lookups.lookup(PAGE, NAME, SEPOLIA)
    expect(calls.map((call) => call.args[1])).toEqual([0, 60, 0x80aa36a7])
  })

  it('takes the typed name without the spaces around it, and asks nothing for text that is no name', async () => {
    const { lookups, calls } = rig()
    await lookups.lookup(PAGE, `  ${NAME} `, ETH)
    expect(calls[0]?.args[0]).toBe(NAME)
    const refused = await lookups.lookup(PAGE, 'not a name', ETH)
    expect(refused).toEqual({ refused: 'unreadable' })
    expect(calls).toHaveLength(1)
  })

  it('holds the answer with its text, coin, account, who answered, whether it is proven and its block, under an opaque id', async () => {
    const { lookups, state, clock } = rig()
    state.reply = async () => await Promise.resolve(answer(ACCOUNT, { by: 'a node', proven: true, block: 21_345_678 }))
    const held = heldOf(await lookups.lookup(PAGE, NAME, ETH))
    expect(held).toEqual({ id: 'id-1', text: NAME, coinType: 60, account: ACCOUNT, by: 'a node', proven: true, block: 21_345_678, kind: 'unknown', number: 1, expires: clock.at + SEND_HELD_MS })
    expect(lookups.held(PAGE, held.id)).toEqual(held)
  })

  it('leaves the block out of an answer that names none', async () => {
    const { lookups } = rig()
    expect(heldOf(await lookups.lookup(PAGE, NAME, ETH))).not.toHaveProperty('block')
  })

  it('tells installed from Orivon\'s own by the first resolver of the name\'s ending, and calls an ending nothing is known for unknown', async () => {
    const { lookups } = rig({ fixturens: 'installed', eth: 'orivon' })
    expect(heldOf(await lookups.lookup(PAGE, NAME, ETH)).kind).toBe('installed')
    expect(heldOf(await lookups.lookup(PAGE, 'vitalik.eth', ETH)).kind).toBe('orivon')
    expect(heldOf(await lookups.lookup(PAGE, 'who.else', ETH)).kind).toBe('unknown')
  })

  it('asks the answerer by the ending as the reading gives it, the last label in lower case, whatever the name\'s case', async () => {
    const asked: string[] = []
    const { counts } = rig()
    const lookups = createSendLookups({ callInternal: (async () => await Promise.resolve(answer(ACCOUNT))) as unknown as StandardRouter['callInternal'], answererOf: (ending) => { asked.push(ending); return 'installed' }, now: () => 0, counts, noteProblem: () => undefined, log: () => {} })
    await lookups.lookup(PAGE, 'Shop.FixtureNS', ETH)
    expect(asked).toEqual(['fixturens'])
  })

  it('reads an answerer that fails as unknown and still holds the answer, since who answered is a label and never a reason to lose an answer', async () => {
    const { counts } = rig()
    const lookups = createSendLookups({
      callInternal: (async () => await Promise.resolve(answer(ACCOUNT))) as unknown as StandardRouter['callInternal'],
      answererOf: () => { throw new Error('the standards are not running') },
      now: () => 0, counts, noteProblem: () => undefined, log: () => {}
    })
    expect(heldOf(await lookups.lookup(PAGE, NAME, ETH)).kind).toBe('unknown')
  })

  it('ends no-account for an answer of null and holds nothing', async () => {
    const { lookups, state } = rig()
    state.reply = async () => await Promise.resolve(answer(null))
    expect(await lookups.lookup(PAGE, NAME, ETH)).toEqual({ refused: 'no-account' })
    expect(lookups.held(PAGE, 'id-1')).toBeUndefined()
  })

  it.each(['invalid', 'unavailable', 'timeout', 'limit', 'closed'] as const)('ends %s for a call the router ended with that code, and holds nothing', async (code) => {
    const { lookups, state } = rig()
    state.reply = async () => { throw fail(code, 'words of the router') }
    expect(await lookups.lookup(PAGE, NAME, ETH)).toEqual({ refused: code })
    expect(lookups.held(PAGE, 'id-1')).toBeUndefined()
  })

  it.each([
    ['an error that is no error of the router', new Error('boom')],
    ['a refusal of another code', fail('denied', 'no')],
    ['a value thrown that is no error at all', 'text']
  ])('ends unavailable for %s: nobody answered', async (_what, thrown) => {
    const { lookups, state } = rig()
    state.reply = async () => { throw thrown }
    expect(await lookups.lookup(PAGE, NAME, ETH)).toEqual({ refused: 'unavailable' })
  })

  it.each([
    ['not an object', 'text'],
    ['null', null],
    ['an account that is a number', { recipient: 5, provenance: { by: FIXTURE, proven: false } }],
    ['no provenance', { recipient: ACCOUNT }],
    ['a provenance without who answered', { recipient: ACCOUNT, provenance: { proven: false } }],
    ['a provenance whose proven is no boolean', { recipient: ACCOUNT, provenance: { by: FIXTURE, proven: 'yes' } }],
    ['a block that is no number', { recipient: ACCOUNT, provenance: { by: FIXTURE, proven: false, block: 'late' } }]
  ])('ends invalid for an answer that is %s, since nothing can be paid on it', async (_what, reply) => {
    const { lookups, state } = rig()
    state.reply = async () => await Promise.resolve(reply)
    expect(await lookups.lookup(PAGE, NAME, ETH)).toEqual({ refused: 'invalid' })
  })

  it('aborts the older lookup of a page when a newer one starts, and never another page\'s', async () => {
    const { lookups, state, calls } = rig()
    const gate: { open: () => void } = { open: () => {} }
    const waiting = new Promise<void>((resolve) => { gate.open = resolve })
    state.reply = async () => { await waiting; return answer(ACCOUNT) }
    const first = lookups.lookup(PAGE, NAME, ETH)
    const other = lookups.lookup(OTHER_PAGE, NAME, ETH)
    await vi.waitFor(() => { expect(calls).toHaveLength(2) })
    const [firstCall, otherCall] = calls
    expect((firstCall?.options.signal as AbortSignal).aborted).toBe(false)
    const second = lookups.lookup(PAGE, 'other.fixturens', ETH)
    expect((firstCall?.options.signal as AbortSignal).aborted).toBe(true)
    expect((otherCall?.options.signal as AbortSignal).aborted).toBe(false)
    gate.open()
    // The router ends an aborted call closed; a call that answers anyway after its signal fired is never held.
    expect(await first).toEqual({ refused: 'closed' })
    expect(heldOf(await second).text).toBe('other.fixturens')
    expect(heldOf(await other).text).toBe(NAME)
  })

  it('aborts the lookup in flight of a page that goes, and holds nothing for it', async () => {
    const { lookups, state, calls } = rig()
    const gate: { open: () => void } = { open: () => {} }
    const waiting = new Promise<void>((resolve) => { gate.open = resolve })
    state.reply = async () => { await waiting; return answer(ACCOUNT) }
    const pending = lookups.lookup(PAGE, NAME, ETH)
    await vi.waitFor(() => { expect(calls).toHaveLength(1) })
    lookups.drop(PAGE)
    expect((calls[0]?.options.signal as AbortSignal).aborted).toBe(true)
    gate.open()
    expect(await pending).toEqual({ refused: 'closed' })
  })
})

describe('the answers held', () => {
  it(`keep at most ${String(SEND_HELD_LIMIT)} for a page, the newest, and another page's are not touched`, async () => {
    const { lookups } = rig()
    const ids: string[] = []
    for (let at = 0; at < SEND_HELD_LIMIT + 3; at += 1) ids.push(heldOf(await lookups.lookup(PAGE, `n${String(at)}.fixturens`, ETH)).id)
    const elsewhere = heldOf(await lookups.lookup(OTHER_PAGE, NAME, ETH))
    expect(ids.slice(0, 3).map((id) => lookups.held(PAGE, id))).toEqual([undefined, undefined, undefined])
    expect(ids.slice(3).every((id) => lookups.held(PAGE, id) !== undefined)).toBe(true)
    expect(lookups.held(OTHER_PAGE, elsewhere.id)).toBeDefined()
  })

  it('keep each for ten minutes and no longer', async () => {
    const { lookups, clock } = rig()
    const { id } = heldOf(await lookups.lookup(PAGE, NAME, ETH))
    clock.at += SEND_HELD_MS - 1
    expect(lookups.held(PAGE, id)).toBeDefined()
    clock.at += 1
    expect(lookups.held(PAGE, id)).toBeUndefined()
  })

  it('are found by the page that made them and by no other, and an id nobody holds finds nothing', async () => {
    const { lookups } = rig()
    const { id } = heldOf(await lookups.lookup(PAGE, NAME, ETH))
    expect(lookups.held(OTHER_PAGE, id)).toBeUndefined()
    expect(lookups.held(PAGE, 'never-made')).toBeUndefined()
    expect(lookups.held(PAGE, '')).toBeUndefined()
  })

  it('are forgotten when the page goes, whatever the page held, and only that page\'s', async () => {
    const { lookups } = rig()
    const mine = heldOf(await lookups.lookup(PAGE, NAME, ETH))
    const typed = heldOf(await lookups.lookup(PAGE, ACCOUNT, ETH))
    const yours = heldOf(await lookups.lookup(OTHER_PAGE, NAME, ETH))
    lookups.drop(PAGE)
    expect(lookups.held(PAGE, mine.id)).toBeUndefined()
    expect(lookups.held(PAGE, typed.id)).toBeUndefined()
    expect(lookups.held(OTHER_PAGE, yours.id)).toBeDefined()
  })

  it('make a new id for every lookup, so an id says nothing of the text or the account', async () => {
    const { lookups } = rig()
    const ids = [heldOf(await lookups.lookup(PAGE, NAME, ETH)).id, heldOf(await lookups.lookup(PAGE, NAME, ETH)).id]
    expect(new Set(ids).size).toBe(2)
    for (const id of ids) expect(id).not.toMatch(/shop|fixturens|0x/i)
  })
})

describe('a lookup a send holds', () => {
  const typedAt = (at: number): string => `0x${(at + 1).toString(16).padStart(40, '0')}`

  it('is never pushed out by newer lookups, counts against the page\'s eight, and is pushed out as any other once it is released', async () => {
    const { lookups } = rig()
    const kept = heldOf(await lookups.lookup(PAGE, NAME, ETH))
    const release = lookups.pin(kept.id)
    for (let at = 0; at < SEND_HELD_LIMIT + 3; at += 1) await lookups.lookup(PAGE, typedAt(at), ETH)
    expect(lookups.held(PAGE, kept.id)).toBeDefined()
    release?.()
    for (let at = 0; at < SEND_HELD_LIMIT; at += 1) await lookups.lookup(PAGE, typedAt(100 + at), ETH)
    expect(lookups.held(PAGE, kept.id)).toBeUndefined()
  })

  it('refuses a lookup of the page, as too many, while eight are held, and holds and asks nothing for it', async () => {
    const { lookups, calls, counts } = rig()
    const releases = []
    for (let at = 0; at < SEND_HELD_LIMIT; at += 1) releases.push(lookups.pin(heldOf(await lookups.lookup(PAGE, typedAt(at), ETH)).id))
    const asked = calls.length
    expect(await lookups.lookup(PAGE, NAME, ETH)).toEqual({ refused: 'limit' })
    expect(await lookups.lookup(PAGE, typedAt(50), ETH)).toEqual({ refused: 'limit' })
    expect(calls).toHaveLength(asked)
    expect(counts.read().lookupLimit).toBe(2)
    // Another page has its own eight, and one released lookup makes room for one.
    expect(heldOf(await lookups.lookup(OTHER_PAGE, NAME, ETH)).id).toBeDefined()
    releases[0]?.()
    expect(heldOf(await lookups.lookup(PAGE, NAME, ETH)).id).toBeDefined()
  })

  it('outlives its ten minutes for the recheck, though it is no answer a send can start from, and is forgotten when released', async () => {
    const { lookups, clock, calls } = rig()
    const kept = heldOf(await lookups.lookup(PAGE, NAME, ETH))
    const release = lookups.pin(kept.id)
    clock.at += SEND_HELD_MS
    expect(lookups.held(PAGE, kept.id)).toBeUndefined()
    expect(await lookups.recheck(kept.id, new AbortController().signal)).toBe('same')
    expect(calls).toHaveLength(2)
    release?.()
    expect(await lookups.recheck(kept.id, new AbortController().signal)).toBe('unread')
  })

  it('outlives the page that made it, for the recheck of a payment that goes on, and is forgotten when released', async () => {
    const { lookups } = rig()
    const kept = heldOf(await lookups.lookup(PAGE, NAME, ETH))
    const release = lookups.pin(kept.id)
    const other = heldOf(await lookups.lookup(PAGE, ACCOUNT, ETH))
    lookups.drop(PAGE)
    expect(lookups.held(PAGE, kept.id)).toBeUndefined()
    expect(lookups.held(PAGE, other.id)).toBeUndefined()
    expect(await lookups.recheck(kept.id, new AbortController().signal)).toBe('same')
    release?.()
    expect(await lookups.recheck(kept.id, new AbortController().signal)).toBe('unread')
  })

  it('is pinned once per send: a lookup unknown or already gone cannot be pinned, and a release called twice releases once', async () => {
    const { lookups } = rig()
    expect(lookups.pin('never-made')).toBeUndefined()
    const kept = heldOf(await lookups.lookup(PAGE, NAME, ETH))
    const first = lookups.pin(kept.id)
    const second = lookups.pin(kept.id)
    first?.()
    first?.()
    for (let at = 0; at < SEND_HELD_LIMIT + 2; at += 1) await lookups.lookup(PAGE, typedAt(at), ETH)
    expect(lookups.held(PAGE, kept.id)).toBeDefined()
    second?.()
    for (let at = 0; at < SEND_HELD_LIMIT; at += 1) await lookups.lookup(PAGE, typedAt(100 + at), ETH)
    expect(lookups.held(PAGE, kept.id)).toBeUndefined()
  })
})

describe('an address typed', () => {
  it('makes no call and is held as typed, in the one spelling of its coin, with no answerer to name', async () => {
    const { lookups, calls, clock } = rig()
    const held = heldOf(await lookups.lookup(PAGE, ` ${ACCOUNT.toLowerCase()} `, ETH))
    expect(calls).toHaveLength(0)
    expect(held).toEqual({ id: 'id-1', text: ACCOUNT, coinType: 60, account: ACCOUNT, proven: false, kind: 'typed', number: 1, expires: clock.at + SEND_HELD_MS })
    expect(lookups.held(PAGE, held.id)).toEqual(held)
  })

  it('takes a Bitcoin address for Bitcoin, held on the coin of its asset', async () => {
    const { lookups, calls } = rig()
    const held = heldOf(await lookups.lookup(PAGE, BITCOIN, BTC))
    expect(calls).toHaveLength(0)
    expect(held).toMatchObject({ account: BITCOIN, coinType: 0, kind: 'typed' })
  })

  it('refuses an address the form cannot send to with the reason, makes no call and holds nothing', async () => {
    const { lookups, calls } = rig()
    expect(await lookups.lookup(PAGE, '0x0000000000000000000000000000000000000000', ETH)).toEqual({ refused: 'zero' })
    expect(await lookups.lookup(PAGE, BITCOIN, ETH)).toEqual({ refused: 'other-coin' })
    expect(await lookups.lookup(PAGE, '0xD8dA6BF26964aF9D7eEd9e03E53415D37aA96045', ETH)).toEqual({ refused: 'checksum' })
    expect(calls).toHaveLength(0)
  })

  it('aborts the lookup of a name still in flight when an address is typed after it, though nothing is asked for the address', async () => {
    const { lookups, state, calls } = rig()
    const gate: { open: () => void } = { open: () => {} }
    const waiting = new Promise<void>((resolve) => { gate.open = resolve })
    state.reply = async () => { await waiting; return answer(ACCOUNT) }
    const pending = lookups.lookup(PAGE, NAME, ETH)
    await vi.waitFor(() => { expect(calls).toHaveLength(1) })
    heldOf(await lookups.lookup(PAGE, OTHER_ACCOUNT, ETH))
    // A newer lookup of the page, an address included, replaces the older one: the form shows what is in the field now.
    expect((calls[0]?.options.signal as AbortSignal).aborted).toBe(true)
    gate.open()
    expect(await pending).toEqual({ refused: 'closed' })
  })
})

describe('an answer that says it is proven', () => {
  it('is held unproven when a resolver the person installed gave it, since a send\'s sheet shows no level beside it to judge that word by', async () => {
    const { lookups, state, counts } = rig({ fixturens: 'installed' })
    state.reply = async () => await Promise.resolve(answer(ACCOUNT, { by: 'Fixture names', proven: true, block: 9 }))
    const held = heldOf(await lookups.lookup(PAGE, NAME, ETH))
    expect(held).toMatchObject({ account: ACCOUNT, by: 'Fixture names', proven: false, kind: 'installed' })
    expect(held).not.toHaveProperty('block')
    expect(counts.read()).toMatchObject({ lookupAnswered: 1 })
  })

  it('is held proven when a resolver Orivon ships gave it', async () => {
    const { lookups, state } = rig({ eth: 'orivon' })
    state.reply = async () => await Promise.resolve(answer(ACCOUNT, { by: "Orivon's ENS", proven: true, block: 9 }))
    expect(heldOf(await lookups.lookup(PAGE, 'shop.eth', ETH))).toMatchObject({ proven: true, block: 9, kind: 'orivon' })
  })

  it('is rechecked as the same when the installed resolver says it again, and changed when it stops saying it was not proven', async () => {
    const { lookups, state } = rig({ fixturens: 'installed' })
    state.reply = async () => await Promise.resolve(answer(ACCOUNT, { by: 'Fixture names', proven: true, block: 9 }))
    const { id } = heldOf(await lookups.lookup(PAGE, NAME, ETH))
    state.reply = async () => await Promise.resolve(answer(ACCOUNT, { by: 'Fixture names', proven: true, block: 12 }))
    expect(await lookups.recheck(id, new AbortController().signal)).toBe('same')
    state.reply = async () => await Promise.resolve(answer(ACCOUNT, { by: 'Fixture names', proven: false }))
    expect(await lookups.recheck(id, new AbortController().signal)).toBe('same')
  })
})

describe('the recheck', () => {
  it('is the same when the account, who answered and whether it is proven are the same, whatever the block', async () => {
    const { lookups, state } = rig()
    state.reply = async () => await Promise.resolve(answer(ACCOUNT, { by: 'a node', proven: true, block: 100 }))
    const { id } = heldOf(await lookups.lookup(PAGE, NAME, ETH))
    state.reply = async () => await Promise.resolve(answer(ACCOUNT, { by: 'a node', proven: true, block: 105 }))
    expect(await lookups.recheck(id, new AbortController().signal)).toBe('same')
  })

  it.each([
    ['the account', answer(OTHER_ACCOUNT)],
    ['who answered', answer(ACCOUNT, { by: 'another resolver', proven: false })],
    ['whether it is proven', answer(ACCOUNT, { by: FIXTURE, proven: true, block: 9 })]
  ])('is changed when %s is not the one shown', async (_what, reply) => {
    const { lookups, state } = rig()
    const { id } = heldOf(await lookups.lookup(PAGE, NAME, ETH))
    state.reply = async () => await Promise.resolve(reply)
    expect(await lookups.recheck(id, new AbortController().signal)).toBe('changed')
  })

  it.each([
    ['a null answer', async () => await Promise.resolve(answer(null))],
    ['a timeout', async () => { throw fail('timeout', 'late') }],
    ['an unavailable resolver', async () => { throw fail('unavailable', 'off') }],
    ['an answer that is no answer', async () => await Promise.resolve('text')]
  ])('is unread on %s', async (_what, reply) => {
    const { lookups, state } = rig()
    const { id } = heldOf(await lookups.lookup(PAGE, NAME, ETH))
    state.reply = reply
    expect(await lookups.recheck(id, new AbortController().signal)).toBe('unread')
  })

  it('is unread for an id no longer held, whether it expired, was pushed out, or its page went, and asks nothing', async () => {
    const { lookups, calls, clock } = rig()
    const expired = heldOf(await lookups.lookup(PAGE, NAME, ETH)).id
    clock.at += SEND_HELD_MS
    expect(await lookups.recheck(expired, new AbortController().signal)).toBe('unread')
    const gone = heldOf(await lookups.lookup(PAGE, NAME, ETH)).id
    lookups.drop(PAGE)
    expect(await lookups.recheck(gone, new AbortController().signal)).toBe('unread')
    expect(await lookups.recheck('never-made', new AbortController().signal)).toBe('unread')
    expect(calls).toHaveLength(2)
  })

  it('is unread when the signal it was given fired, and asks with that signal', async () => {
    const { lookups, state, calls } = rig()
    const { id } = heldOf(await lookups.lookup(PAGE, NAME, ETH))
    const controller = new AbortController()
    state.reply = async () => { controller.abort(); throw fail('closed', 'gone') }
    expect(await lookups.recheck(id, controller.signal)).toBe('unread')
    expect(calls[1]?.options.signal).toBe(controller.signal)
  })

  it('makes exactly the call the lookup made: the same principal, code, function, arguments and option keys', async () => {
    const { lookups, calls } = rig()
    const { id } = heldOf(await lookups.lookup(PAGE, NAME, SEPOLIA))
    await lookups.recheck(id, new AbortController().signal)
    expect(calls).toHaveLength(2)
    const [lookup, again] = calls
    expect({ ...again, options: Object.keys(again?.options ?? {}) }).toEqual({ ...lookup, options: Object.keys(lookup?.options ?? {}) })
    expect(Object.keys(again?.options ?? {})).toEqual(['signal'])
  })

  it('needs no call for an address that was typed, since the person typed the account, and counts nothing', async () => {
    const { lookups, calls, counts } = rig()
    const { id } = heldOf(await lookups.lookup(PAGE, ACCOUNT, ETH))
    expect(await lookups.recheck(id, new AbortController().signal)).toBe('same')
    expect(calls).toHaveLength(0)
    expect(counts.read()).toMatchObject({ recheckSame: 0, recheckChanged: 0, recheckUnread: 0 })
  })
})

describe('what a report and the log are told', () => {
  const zero = Object.fromEntries(SEND_ENDINGS.map((ending) => [ending, 0]))

  it('counts every ending as one key, and keeps nothing else', async () => {
    const { lookups, state, counts } = rig()
    const proven = answer(ACCOUNT, { by: 'a node', proven: true, block: 5 })
    const run = async (reply: () => Promise<unknown>, text = NAME): Promise<void> => { state.reply = reply; await lookups.lookup(PAGE, text, ETH) }
    await run(async () => await Promise.resolve(answer(ACCOUNT)))
    await run(async () => await Promise.resolve(proven))
    await run(async () => await Promise.resolve(answer(null)))
    await run(async () => { throw fail('invalid', '') })
    await run(async () => { throw fail('unavailable', '') })
    await run(async () => { throw fail('timeout', '') })
    await run(async () => { throw fail('limit', '') })
    await run(async () => { throw fail('closed', '') })
    await run(async () => await Promise.resolve(answer(ACCOUNT)), OTHER_ACCOUNT)
    await run(async () => await Promise.resolve(answer(ACCOUNT)), 'not a name')
    expect(counts.read()).toEqual({ ...zero, lookupAnswered: 1, lookupProven: 1, lookupNoAccount: 1, lookupInvalid: 1, lookupUnavailable: 1, lookupTimeout: 1, lookupLimit: 1, lookupClosed: 1, typedTaken: 1, typedRefused: 1 })
  })

  it('counts a recheck as the same, changed or unread, one each', async () => {
    const { lookups, state, counts } = rig()
    const { id } = heldOf(await lookups.lookup(PAGE, NAME, ETH))
    await lookups.recheck(id, new AbortController().signal)
    state.reply = async () => await Promise.resolve(answer(OTHER_ACCOUNT))
    await lookups.recheck(id, new AbortController().signal)
    state.reply = async () => { throw fail('timeout', '') }
    await lookups.recheck(id, new AbortController().signal)
    expect(counts.read()).toEqual({ ...zero, lookupAnswered: 1, recheckSame: 1, recheckChanged: 1, recheckUnread: 1 })
  })

  it('notes one problem, in fixed words with a code and no name or account, for a changed recheck and one for an unread one, and none for a same one', async () => {
    const { lookups, state, problems } = rig()
    const { id } = heldOf(await lookups.lookup(PAGE, NAME, ETH))
    await lookups.recheck(id, new AbortController().signal)
    expect(problems).toEqual([])
    state.reply = async () => await Promise.resolve(answer(OTHER_ACCOUNT))
    await lookups.recheck(id, new AbortController().signal)
    expect(problems).toEqual([{ area: 'wallet', summary: RECHECK_CHANGED_WORDS, code: 'send-name-changed' }])
    state.reply = async () => { throw fail('unavailable', 'the resolver at 10.0.0.1 is off') }
    await lookups.recheck(id, new AbortController().signal)
    expect(problems).toHaveLength(2)
    expect(problems[1]).toEqual({ area: 'wallet', summary: RECHECK_UNREAD_WORDS, code: 'send-name-unread' })
    expect(JSON.stringify(problems)).not.toMatch(/fixturens|shop|0x|10\.0\.0\.1/i)
  })

  it('notes an unread recheck for an id that is no longer held as well', async () => {
    const { lookups, problems } = rig()
    await lookups.recheck('never-made', new AbortController().signal)
    expect(problems).toEqual([{ area: 'wallet', summary: RECHECK_UNREAD_WORDS, code: 'send-name-unread' }])
  })

  it('writes log lines that name a send by its number in this launch and say how it ended, never the name, its ending or an account', async () => {
    const { lookups, state, logged } = rig({ fixturens: 'installed' })
    const { id } = heldOf(await lookups.lookup(PAGE, NAME, ETH))
    state.reply = async () => { throw fail('timeout', '') }
    await lookups.lookup(PAGE, 'other.fixturens', ETH)
    state.reply = async () => await Promise.resolve(answer(OTHER_ACCOUNT))
    await lookups.recheck(id, new AbortController().signal)
    await lookups.lookup(PAGE, ACCOUNT, ETH)
    expect(logged).toEqual([
      '[wallet] send #1: installed',
      '[wallet] send #2: timeout',
      '[wallet] send #1: recheck changed',
      '[wallet] send #3: typed address taken'
    ])
    expect(logged.join('\n')).not.toMatch(/shop|other|fixturens|0x|d8da/i)
  })
})

describe('through the router, a lookup follows the rules of a site\'s call', () => {
  const registry = createStandardRegistry(OFFICIAL_MODULES).asView()
  const never: string[] = []

  beforeEach(() => { setProblemNoter(() => undefined) })
  afterEach(() => { setProblemNoter(() => undefined) })

  function resolver (id: string, reply: () => Promise<unknown>, asked: string[] = never): CodeProvider {
    return {
      id, name: id, where: 'this computer', codes: ['NAMES_PAY_0_1', 'NAMES_0_1'], keys: ['.fixturens'],
      call: async (_code, fn) => { asked.push(`${id}:${fn}`); return await reply() }
    }
  }

  function over (providers: readonly CodeProvider[]) {
    const router = createStandardRouter({ registry, providers: { providersFor: () => providers, coreFor: () => [] }, now: Date.now })
    const counts = createSendStats()
    return { lookups: createSendLookups({ callInternal: async (...call) => await router.callInternal(...call), answererOf: () => undefined, now: Date.now, counts, noteProblem: () => undefined, log: () => {} }), counts }
  }

  it('is answered by the first resolver of the ending alone, and holds the account written in its canonical text', async () => {
    const asked: string[] = []
    const { lookups } = over([resolver('first', async () => await Promise.resolve(answer(ACCOUNT.toLowerCase())), asked), resolver('second', async () => await Promise.resolve(answer(OTHER_ACCOUNT)), asked)])
    const held = heldOf(await lookups.lookup(PAGE, NAME, ETH))
    expect(held.account).toBe(ACCOUNT)
    expect(held.by).toBe(FIXTURE)
    expect(asked).toEqual(['first:payTo'])
  })

  it('ends unavailable when the first resolver is stopped, and asks no other in its place', async () => {
    const asked: string[] = []
    const { lookups, counts } = over([resolver('first', async () => { throw fail('unavailable', 'stopped') }, asked), resolver('second', async () => await Promise.resolve(answer(OTHER_ACCOUNT)), asked)])
    expect(await lookups.lookup(PAGE, NAME, ETH)).toEqual({ refused: 'unavailable' })
    expect(asked).toEqual(['first:payTo'])
    expect(counts.read().lookupUnavailable).toBe(1)
  })

  it('ends unavailable for an ending no resolver serves', async () => {
    const { lookups } = over([resolver('first', async () => await Promise.resolve(answer(ACCOUNT)))])
    expect(await lookups.lookup(PAGE, 'shop.nothing', ETH)).toEqual({ refused: 'unavailable' })
  })

  it('ends invalid for an answer that is no account of the coin, which the router refuses', async () => {
    const { lookups } = over([resolver('first', async () => await Promise.resolve(answer(BITCOIN)))])
    expect(await lookups.lookup(PAGE, NAME, ETH)).toEqual({ refused: 'invalid' })
  })

  it('asks again, as the recheck, the first resolver of the ending with the same arguments', async () => {
    const asked: string[] = []
    const { lookups } = over([resolver('first', async () => await Promise.resolve(answer(ACCOUNT)), asked)])
    const { id } = heldOf(await lookups.lookup(PAGE, NAME, ETH))
    expect(await lookups.recheck(id, new AbortController().signal)).toBe('same')
    expect(asked).toEqual(['first:payTo', 'first:payTo'])
  })
})
