import { describe, expect, it, vi } from 'vitest'
import type { AccountRefusal, KeyResult, SignResult } from '../../../wallet/account.js'
import { NOT_RATED } from '../../../trust/operation-mix.js'
import type { ConfirmAnswer, ConfirmSpec, FailureKind } from '../../shell/confirm-sheet/confirm-spec.js'
import type { ProviderContext } from '../../standards/standard-router.js'
import { readCryptoRequest } from '../crypto-reading.js'
import type { ReadingJob } from '../crypto-reading.js'
import { confirmed } from '../sign-flow.js'
import type { SignFlowDeps, Work } from '../sign-flow.js'
import type { Session } from '../wallet-session.js'

const SITE = 'https://shop.example'
const KEY = Uint8Array.of(2, 3, 5, 7)
const OTHER_KEY = Uint8Array.of(2, 3, 5, 8)
const SIGNATURE = Uint8Array.of(9, 9)
const WORDS = 'The account alice.example is paid to changed after you looked it up. Nothing was sent. Look the name up again before you send.'

type Held = 'same' | 'changed' | 'needs-setup'

interface Rig {
  readonly events: string[]
  readonly operate: ReturnType<typeof vi.fn>
  readonly failed: ReturnType<typeof vi.fn>
  readonly note: ReturnType<typeof vi.fn>
  readonly logged: string[]
  /** The lines the flow wrote to the main log. */
  readonly said: string[]
  /** What the tab's `stillOn` answers; a test flips it. */
  readonly tab: { on: boolean, asked: number }
  readonly controller: AbortController
  readonly settle: (answer: ConfirmAnswer) => void
  readonly work: (recheck?: Work<Uint8Array>['recheck'], more?: Partial<Work<Uint8Array>>) => Work<Uint8Array>
  readonly deps: SignFlowDeps
  readonly session: Session
  readonly context: ProviderContext
}

/** One sheet that waits for `settle`, an Account whose key reads as `held` says, and a log; every step leaves its name in `events`. */
function rig (held: Held = 'same'): Rig {
  const events: string[] = []
  const logged: string[] = []
  const said: string[] = []
  const tab = { on: true, asked: 0 }
  const controller = new AbortController()
  let settle: (answer: ConfirmAnswer) => void = () => {}
  const answer = new Promise<ConfirmAnswer>((resolve) => { settle = resolve })
  const failed = vi.fn(async (_words: string, _kind?: FailureKind): Promise<void> => { events.push('failed') })
  const note = vi.fn((words: string): void => { events.push(`note:${words}`) })
  const sheet = { answer, failed, note, finish: () => { events.push('finish') } }
  const operate = vi.fn(async (): Promise<SignResult> => { events.push('operate'); return { ok: true, signature: SIGNATURE } })
  const account = {
    // The first read opens the session; the one after Confirm is the key check.
    accountGetKey: async (): Promise<KeyResult> => {
      events.push('key')
      if (held === 'needs-setup') return { ok: false, reason: 'needs-setup' as AccountRefusal }
      return { ok: true, publicKey: held === 'changed' ? OTHER_KEY : KEY }
    },
    accountOperate: operate
  }
  const session = {
    parties: { caller: 'internal:payments', onBehalfOf: SITE, internal: true },
    principal: 'internal:payments',
    root: SITE,
    address: { accountEntryId: 'builtin:test', accountId: 'one', path: "m/44'/60'/0'/0/0", scheme: 'secp256k1-ecdsa' },
    account,
    publicKey: KEY,
    text: '0x9858EfFD232B4033E47d90003D41EC34EcaEda94',
    source: { accountId: 'one', path: "m/44'/60'/0'/0/0", scheme: 'secp256k1-ecdsa', address: '' }
  } as unknown as Session
  const deps = {
    openForContents: () => sheet,
    askAnchored: () => sheet,
    log: { append: (entry: { outcome: string }) => { logged.push(entry.outcome); return true } },
    say: (line: string) => { said.push(line) },
    now: () => 0
  } as unknown as SignFlowDeps
  const context = { signal: controller.signal } as unknown as ProviderContext
  const spec = { verb: 'send' } as unknown as ConfirmSpec
  const work = (recheck?: Work<Uint8Array>['recheck'], more: Partial<Work<Uint8Array>> = {}): Work<Uint8Array> => ({
    session,
    context,
    spec,
    place: { kind: 'tab', contents: {}, stillOn: () => { tab.asked += 1; return tab.on }, root: SITE },
    entry: { kind: 'sign', operation: 'eth-transaction', scheme: 'secp256k1-ecdsa', path: "m/44'/60'/0'/0/0", headline: 'Send' },
    act: async () => {
      const result = await operate()
      return result.ok ? { ok: true, value: result.signature } : result
    },
    ...(recheck === undefined ? {} : { recheck }),
    ...more
  })
  return { events, operate, failed, note, logged, said, tab, controller, settle, work, deps, session, context }
}

const codeOf = async (work: Promise<unknown>): Promise<string> => {
  try {
    await work
    return 'resolved'
  } catch (error) {
    return (error as { code?: string }).code ?? 'unknown'
  }
}

const later = async (): Promise<void> => { for (let turn = 0; turn < 5; turn += 1) await new Promise((resolve) => { setTimeout(resolve, 0) }) }

describe('a signature with no recheck', () => {
  it('is made after Confirm and the key check, as it always was', async () => {
    const test = rig()
    test.settle('confirm')
    await expect(confirmed(test.deps, test.work())).resolves.toBe(SIGNATURE)
    expect(test.events).toEqual(['key', 'operate', 'finish'])
    expect(test.logged).toEqual(['signed'])
  })

  it('stops at Reject, a changed key and an Account that needs setup, with the codes it always had', async () => {
    const rejected = rig()
    rejected.settle('reject')
    expect(await codeOf(confirmed(rejected.deps, rejected.work()))).toBe('denied')
    const changed = rig('changed')
    changed.settle('confirm')
    expect(await codeOf(confirmed(changed.deps, changed.work()))).toBe('unavailable')
    const setup = rig('needs-setup')
    setup.settle('confirm')
    expect(await codeOf(confirmed(setup.deps, setup.work()))).toBe('unavailable')
    for (const test of [rejected, changed, setup]) expect(test.operate).not.toHaveBeenCalled()
  })

  it('tells the person and the signing log that nothing was signed when the confirmed key is not given again', async () => {
    const test = rig('changed')
    test.settle('confirm')
    expect(await codeOf(confirmed(test.deps, test.work()))).toBe('unavailable')
    expect(test.failed).toHaveBeenCalledTimes(1)
    expect(test.logged).toEqual(['failed'])
  })
})

describe('the sheet told a failure', () => {
  it('says what the Account could not do with no kind, so the sheet puts the Account first, and the setup refusal likewise', async () => {
    const test = rig()
    test.settle('confirm')
    const code = await codeOf(confirmed(test.deps, test.work(undefined, { act: async () => ({ ok: false, reason: 'rejected' as AccountRefusal }) })))
    expect(code).toBe('denied')
    expect(test.failed).toHaveBeenCalledTimes(1)
    expect(test.failed.mock.calls[0]).toHaveLength(1)
    const setup = rig('needs-setup')
    setup.settle('confirm')
    await codeOf(confirmed(setup.deps, setup.work()))
    expect(setup.failed.mock.calls[0]).toHaveLength(1)
  })
})

describe('a signature with a recheck', () => {
  it('lets the key sign once when the recheck answers nothing, and asks the recheck once, with a signal that fires when the call ends', async () => {
    const test = rig()
    const recheck = vi.fn(async (_signal: AbortSignal): Promise<string | undefined> => { test.events.push('recheck'); return undefined })
    test.settle('confirm')
    await expect(confirmed(test.deps, test.work(recheck))).resolves.toBe(SIGNATURE)
    expect(recheck).toHaveBeenCalledTimes(1)
    const given = recheck.mock.calls[0]?.[0]
    expect(given?.aborted).toBe(false)
    test.controller.abort()
    expect(given?.aborted).toBe(true)
    expect(test.operate).toHaveBeenCalledTimes(1)
    expect(test.failed).not.toHaveBeenCalled()
    expect(test.logged).toEqual(['signed'])
  })

  it('shows the words it answers on the sheet and ends the call denied, never calling the Account', async () => {
    const test = rig()
    test.settle('confirm')
    const code = await codeOf(confirmed(test.deps, test.work(async () => WORDS)))
    expect(code).toBe('denied')
    expect(test.failed).toHaveBeenCalledTimes(1)
    expect(test.failed).toHaveBeenCalledWith(WORDS, 'browser')
    expect(test.operate).not.toHaveBeenCalled()
    expect(test.logged).toEqual(['failed'])
  })

  it('reads a recheck that throws as one that could not read the name: fixed words, denied, nothing signed', async () => {
    const test = rig()
    test.settle('confirm')
    const code = await codeOf(confirmed(test.deps, test.work(async () => { throw new Error('the resolver dropped the line') })))
    expect(code).toBe('denied')
    expect(test.failed).toHaveBeenCalledTimes(1)
    const words = String(test.failed.mock.calls[0]?.[0])
    expect(words).toMatch(/nothing was sent/i)
    expect(words).not.toContain('resolver dropped')
    expect(test.failed.mock.calls[0]?.[1]).toBe('browser')
    expect(test.operate).not.toHaveBeenCalled()
  })

  it('waits for the person\'s last Confirm: while the sheet is open the recheck has not run, and Reject or a closed sheet never runs it', async () => {
    const test = rig()
    const recheck = vi.fn(async (): Promise<string | undefined> => undefined)
    const run = confirmed(test.deps, test.work(recheck))
    await later()
    expect(recheck).not.toHaveBeenCalled()
    test.settle('confirm')
    await run
    expect(recheck).toHaveBeenCalledTimes(1)
    for (const answer of ['reject', 'cancelled'] as const) {
      const other = rig()
      const never = vi.fn(async (): Promise<string | undefined> => undefined)
      other.settle(answer)
      await codeOf(confirmed(other.deps, other.work(never)))
      expect(never, answer).not.toHaveBeenCalled()
      expect(other.operate, answer).not.toHaveBeenCalled()
    }
  })

  it('runs after the key check: with a key that changed, or an Account that needs setup, it is never asked', async () => {
    for (const held of ['changed', 'needs-setup'] as const) {
      const test = rig(held)
      const recheck = vi.fn(async (): Promise<string | undefined> => { test.events.push('recheck'); return undefined })
      test.settle('confirm')
      expect(await codeOf(confirmed(test.deps, test.work(recheck))), held).toBe('unavailable')
      expect(recheck, held).not.toHaveBeenCalled()
      expect(test.operate, held).not.toHaveBeenCalled()
    }
  })

  it('runs between the key check and the signature, in that order', async () => {
    const test = rig()
    test.settle('confirm')
    await confirmed(test.deps, test.work(async () => { test.events.push('recheck'); return undefined }))
    expect(test.events).toEqual(['key', 'note:Reading the name again...', 'recheck', 'operate', 'finish'])
  })

  it('signs nothing for a call that ended while the name was read again, and says nothing to the sheet', async () => {
    const test = rig()
    test.settle('confirm')
    const code = await codeOf(confirmed(test.deps, test.work(async () => { test.controller.abort(); return undefined })))
    expect(code).toBe('closed')
    expect(test.operate).not.toHaveBeenCalled()
    expect(test.failed).not.toHaveBeenCalled()
  })

  it('signs nothing for a call that ended while the recheck failed with words either', async () => {
    const test = rig()
    test.settle('confirm')
    const code = await codeOf(confirmed(test.deps, test.work(async () => { test.controller.abort(); return WORDS })))
    expect(code).toBe('closed')
    expect(test.operate).not.toHaveBeenCalled()
  })
})

describe('a send that is still held, asked after the name was read again', () => {
  it('signs while the hold stands, after the recheck and the key check and before the signature', async () => {
    const test = rig()
    test.settle('confirm')
    const stillHeld = vi.fn(() => { test.events.push('held'); return true })
    await confirmed(test.deps, test.work(async () => { test.events.push('recheck'); return undefined }, { stillHeld }))
    expect(test.events).toEqual(['key', 'note:Reading the name again...', 'recheck', 'held', 'operate', 'finish'])
    expect(stillHeld).toHaveBeenCalledTimes(1)
  })

  it('ends denied, shows fixed words and signs nothing when the entry was released before the recheck answered', async () => {
    const test = rig()
    test.settle('confirm')
    let held = true
    const code = await codeOf(confirmed(test.deps, test.work(async () => { held = false; return undefined }, { stillHeld: () => held })))
    expect(code).toBe('denied')
    expect(test.operate).not.toHaveBeenCalled()
    expect(test.failed).toHaveBeenCalledTimes(1)
    expect(String(test.failed.mock.calls[0]?.[0])).toMatch(/nothing was sent/i)
    expect(test.failed.mock.calls[0]?.[1]).toBe('browser')
    expect(test.logged).toEqual(['failed'])
  })

  it('writes a fixed line to the log when it stops a released send, with no name in it', async () => {
    const test = rig()
    test.settle('confirm')
    await codeOf(confirmed(test.deps, test.work(async () => undefined, { stillHeld: () => false })))
    expect(test.said).toHaveLength(1)
    expect(test.said[0]).toMatch(/send/i)
    expect(test.said[0]).not.toMatch(/alice|0x/i)
  })

  it('also stops a send with no recheck, a typed account, when its entry is not held', async () => {
    const test = rig()
    test.settle('confirm')
    expect(await codeOf(confirmed(test.deps, test.work(undefined, { stillHeld: () => false })))).toBe('denied')
    expect(test.operate).not.toHaveBeenCalled()
    const held = rig()
    held.settle('confirm')
    await expect(confirmed(held.deps, held.work(undefined, { stillHeld: () => true }))).resolves.toBe(SIGNATURE)
  })

  it('is not asked when the key changed or the person rejected, and a call that ended meanwhile is closed', async () => {
    const changed = rig('changed')
    const never = vi.fn(() => true)
    changed.settle('confirm')
    expect(await codeOf(confirmed(changed.deps, changed.work(async () => undefined, { stillHeld: never })))).toBe('unavailable')
    const rejected = rig()
    rejected.settle('reject')
    await codeOf(confirmed(rejected.deps, rejected.work(async () => undefined, { stillHeld: never })))
    expect(never).not.toHaveBeenCalled()
    const ended = rig()
    ended.settle('confirm')
    expect(await codeOf(confirmed(ended.deps, ended.work(async () => { ended.controller.abort(); return undefined }, { stillHeld: () => false })))).toBe('closed')
  })
})

describe('the tab that asked, asked again after the name was read again', () => {
  it('ends closed and signs nothing when the tab left while the name was read again', async () => {
    const test = rig()
    test.settle('confirm')
    const code = await codeOf(confirmed(test.deps, test.work(async () => { test.tab.on = false; return undefined })))
    expect(code).toBe('closed')
    expect(test.operate).not.toHaveBeenCalled()
    expect(test.failed).not.toHaveBeenCalled()
  })

  it('does not show words from a recheck that answered words after the tab left', async () => {
    const test = rig()
    test.settle('confirm')
    const code = await codeOf(confirmed(test.deps, test.work(async () => { test.tab.on = false; return WORDS })))
    expect(code).toBe('closed')
    expect(test.failed).not.toHaveBeenCalled()
  })

  it('asks the tab once before the key check and once more after a recheck, and no more than once for a send with none', async () => {
    const withCheck = rig()
    withCheck.settle('confirm')
    await confirmed(withCheck.deps, withCheck.work(async () => undefined))
    expect(withCheck.tab.asked).toBe(2)
    const without = rig()
    without.settle('confirm')
    await confirmed(without.deps, without.work())
    expect(without.tab.asked).toBe(1)
  })

  it('asks an anchored sheet nothing about a tab, as before', async () => {
    const test = rig()
    test.settle('confirm')
    const base = test.work(async () => undefined)
    await expect(confirmed(test.deps, { ...base, place: { kind: 'anchored', principal: 'orivon://wallet', payment: true } })).resolves.toBe(SIGNATURE)
  })
})

describe('the sheet while the name is read again', () => {
  it('is told the words of the job once, before the recheck starts, and they hold no secret the log would not', async () => {
    const test = rig()
    test.settle('confirm')
    await confirmed(test.deps, test.work(async () => { test.events.push('recheck'); return undefined }, { rechecking: 'Reading alice.eth again...' }))
    expect(test.note).toHaveBeenCalledTimes(1)
    expect(test.note).toHaveBeenCalledWith('Reading alice.eth again...')
    expect(test.events.indexOf('note:Reading alice.eth again...')).toBeLessThan(test.events.indexOf('recheck'))
  })

  it('is told nothing for a send with no recheck, and the sheet that has no way to say it is not an error', async () => {
    const test = rig()
    test.settle('confirm')
    await confirmed(test.deps, test.work())
    expect(test.note).not.toHaveBeenCalled()
    const plain = rig()
    plain.settle('confirm')
    const deps = { ...plain.deps, openForContents: () => ({ answer: Promise.resolve('confirm' as const), failed: async () => {}, finish: () => {} }) } as unknown as SignFlowDeps
    await expect(confirmed(deps, plain.work(async () => undefined))).resolves.toBe(SIGNATURE)
  })
})

describe('a recheck that does not answer', () => {
  const hung = async (_signal: AbortSignal): Promise<string | undefined> => await new Promise<never>(() => {})
  const settled = async (work: Promise<unknown>): Promise<string> => await Promise.race([codeOf(work), new Promise<string>((resolve) => { setTimeout(() => { resolve('hung') }, 300) })])

  it('does not hold the call past the call\'s end, even when it ignores its signal', async () => {
    const test = rig()
    test.settle('confirm')
    const run = confirmed(test.deps, test.work(hung))
    await later()
    test.controller.abort()
    expect(await settled(run)).toBe('closed')
    expect(test.operate).not.toHaveBeenCalled()
    expect(test.events.at(-1)).toBe('finish')
  })

  it('ends closed at once when the call had ended before the recheck began', async () => {
    const test = rig()
    test.settle('confirm')
    test.controller.abort()
    expect(await settled(confirmed(test.deps, test.work(hung)))).toBe('closed')
  })

  it('leaves no unhandled rejection when the abandoned recheck fails afterwards', async () => {
    const test = rig()
    test.settle('confirm')
    let fail: (error: Error) => void = () => {}
    const slow = async (): Promise<string | undefined> => await new Promise<never>((_resolve, reject) => { fail = reject })
    const run = confirmed(test.deps, test.work(slow))
    await later()
    test.controller.abort()
    expect(await settled(run)).toBe('closed')
    const unhandled: unknown[] = []
    const catcher = (reason: unknown): void => { unhandled.push(reason) }
    process.on('unhandledRejection', catcher)
    fail(new Error('late'))
    await later()
    process.off('unhandledRejection', catcher)
    expect(unhandled).toEqual([])
  })
})

describe('a recheck that throws, in the log', () => {
  it('writes a fixed line without what was thrown, and still ends denied with the sheet\'s words', async () => {
    const test = rig()
    test.settle('confirm')
    const code = await codeOf(confirmed(test.deps, test.work(async () => { throw new Error('the resolver at alice.example dropped the line') })))
    expect(code).toBe('denied')
    expect(test.said).toHaveLength(1)
    expect(test.said[0]).toMatch(/name again/i)
    expect(test.said[0]).not.toMatch(/resolver|alice|dropped/)
    expect(test.failed).toHaveBeenCalledTimes(1)
  })

  it('writes nothing for a recheck that answers', async () => {
    const test = rig()
    test.settle('confirm')
    expect(await codeOf(confirmed(test.deps, test.work(async () => WORDS)))).toBe('denied')
    expect(test.said).toEqual([])
  })
})

describe('what a prepared request is shown with', () => {
  const request = { scheme: 'secp256k1-ecdsa', path: "m/44'/60'/0'/0/0", payloadType: 'btc-psbt', payload: Uint8Array.of(1, 2, 3), context: {} }
  const flow = { scoreOf: async () => NOT_RATED, say: () => {} } as unknown as SignFlowDeps
  /** A request whose Crypto answers `chips` of its own. */
  const job = (chips: ReadonlyArray<{ kind: 'danger' | 'caution', text: string }>, extra: Partial<ReadingJob> = {}): ReadingJob => {
    const { session, context } = rig()
    const crypto = { by: { id: 'row-theirs', name: 'Their Crypto' }, read: async () => ({ ok: true, facts: { headline: 'Send 1 BTC', rows: [], chips }, subjects: [], more: false, names: [], conditions: [] }) } as unknown as ReadingJob['crypto']
    return { session, context, crypto, request, keys: [], about: {}, ...extra }
  }
  const theirs = [{ kind: 'danger' as const, text: 'their danger' }, { kind: 'caution' as const, text: 'their caution' }]

  it('puts the cautions of the job ahead of every chip of the Crypto\'s', async () => {
    const reading = await readCryptoRequest(flow, {}, job(theirs, { cautions: ['Not proven: Orivon could not check this account itself'] }))
    expect(reading.facts.chips).toEqual([
      { kind: 'caution', text: 'Not proven: Orivon could not check this account itself' },
      { kind: 'danger', text: 'their danger', quoted: true },
      { kind: 'caution', text: 'their caution', quoted: true }
    ])
  })

  it('shows the rows of the job as the shell\'s own, and no chip when it has no cautions and the Crypto none', async () => {
    const plain = await readCryptoRequest(flow, {}, job([], { rows: [{ label: 'Account', value: 'bc1qexample' }] }))
    expect(plain.facts.rows).toContainEqual({ label: 'Account', value: 'bc1qexample', shell: true })
    expect(plain.facts.chips).toEqual([])
  })
})
