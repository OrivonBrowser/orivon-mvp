// The person's Cancel on the sheet that waits for the Account, and the page leaving while it waits: the Account's call ends, the page is
// refused as Reject refuses it, an answer that comes later is neither passed on nor judged nor counted against the Account, and the log
// holds the person's Cancel.
import { describe, expect, it, vi } from 'vitest'
import type { SignResult } from '../../../wallet/account.js'
import type { ConfirmAnswer, ConfirmSpec } from '../../shell/confirm-sheet/confirm-spec.js'
import type { ProviderContext } from '../../standards/standard-router.js'
import { confirmed } from '../sign-flow.js'
import type { SignFlowDeps, Work } from '../sign-flow.js'
import type { Session } from '../wallet-session.js'

const SITE = 'https://shop.example'
const KEY = Uint8Array.of(2, 3, 5, 7)
const SIGNATURE = Uint8Array.of(9, 9)

interface Rig {
  readonly events: string[]
  readonly logged: string[]
  readonly failed: ReturnType<typeof vi.fn>
  readonly controller: AbortController
  readonly confirm: () => void
  /** What the person or the page did to the sheet after Confirm. */
  readonly interrupt: (by: 'cancel' | 'gone') => void
  readonly work: (act: Work<Uint8Array>['act'], more?: Partial<Work<Uint8Array>>) => Work<Uint8Array>
  readonly deps: SignFlowDeps
  readonly sheetOptions: unknown[]
}

/** One sheet that waits for `confirm`, may be interrupted after it, and a log; every step leaves its name in `events`. */
function rig (interruptible = true): Rig {
  const events: string[] = []
  const logged: string[] = []
  const sheetOptions: unknown[] = []
  const controller = new AbortController()
  let settle: (answer: ConfirmAnswer) => void = () => {}
  const answer = new Promise<ConfirmAnswer>((resolve) => { settle = resolve })
  let interrupt: (by: 'cancel' | 'gone') => void = () => {}
  const interrupted = new Promise<'cancel' | 'gone'>((resolve) => { interrupt = resolve })
  const failed = vi.fn(async (): Promise<void> => { events.push('failed') })
  const sheet = { answer, failed, finish: () => { events.push('finish') }, ...(interruptible ? { interrupted } : {}) }
  const session = {
    parties: { caller: SITE },
    principal: SITE,
    root: SITE,
    address: { accountEntryId: 'builtin:test', accountId: 'one', path: "m/44'/60'/0'/0/0", scheme: 'secp256k1-ecdsa' },
    account: { accountGetKey: async () => ({ ok: true, publicKey: KEY }) },
    publicKey: KEY,
    text: '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
  } as unknown as Session
  const deps = {
    openForContents: (_contents: unknown, _spec: unknown, options: unknown) => { sheetOptions.push(options); return sheet },
    askAnchored: (_spec: unknown, _caller: unknown, options: unknown) => { sheetOptions.push(options); return sheet },
    log: { append: (entry: { outcome: string }) => { logged.push(entry.outcome); return true } },
    say: () => {},
    now: () => 0
  } as unknown as SignFlowDeps
  const context = { signal: controller.signal } as unknown as ProviderContext
  const work = (act: Work<Uint8Array>['act'], more: Partial<Work<Uint8Array>> = {}): Work<Uint8Array> => ({
    session,
    context,
    spec: { verb: 'send' } as unknown as ConfirmSpec,
    place: { kind: 'tab', contents: {}, stillOn: () => true, root: SITE },
    entry: { kind: 'sign', operation: 'eth-transaction', scheme: 'secp256k1-ecdsa', path: "m/44'/60'/0'/0/0", headline: 'Send' },
    act,
    ...more
  })
  return { events, logged, failed, controller, confirm: () => { settle('confirm') }, interrupt: (by) => { interrupt(by) }, work, deps, sheetOptions }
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

/** An Account that has the call open until `answer` is told what to say, as one that waits for a person does. */
function slowAccount (): { readonly act: Work<Uint8Array>['act'], readonly answer: (result: SignResult) => void, readonly signals: AbortSignal[], readonly asked: () => number } {
  const signals: AbortSignal[] = []
  let answer: (result: SignResult) => void = () => {}
  const act: Work<Uint8Array>['act'] = async (signal) => {
    signals.push(signal)
    const result = await new Promise<SignResult>((resolve) => { answer = resolve })
    if (signal.aborted) return { ok: false, reason: 'rejected' }
    return result.ok ? { ok: true, value: result.signature } : result
  }
  return { act, answer: (result) => { answer(result) }, signals, asked: () => signals.length }
}

describe('the sheet of a signature', () => {
  it('is asked to offer Cancel while the Account works, on a tab and on the wallet\'s own page alike', async () => {
    const tab = rig()
    tab.confirm()
    await confirmed(tab.deps, tab.work(async () => ({ ok: true, value: SIGNATURE })))
    expect(tab.sheetOptions[0]).toMatchObject({ cancellable: true })

    const anchored = rig()
    anchored.confirm()
    await confirmed(anchored.deps, anchored.work(async () => ({ ok: true, value: SIGNATURE }), { place: { kind: 'anchored', principal: 'integration:one' } }))
    expect(anchored.sheetOptions[0]).toMatchObject({ cancellable: true })
  })
})

describe('Cancel while the Account works', () => {
  it('ends the call as Reject does, ends the Account\'s call, writes the person\'s Cancel in the log and tells the sheet nothing failed', async () => {
    const test = rig()
    const account = slowAccount()
    test.confirm()
    const running = confirmed(test.deps, test.work(account.act))
    await later()
    expect(account.asked()).toBe(1)
    expect(account.signals[0]?.aborted).toBe(false)

    test.interrupt('cancel')

    expect(await codeOf(running)).toBe('denied')
    expect(account.signals[0]?.aborted).toBe(true)
    expect(test.logged).toEqual(['rejected'])
    expect(test.failed).not.toHaveBeenCalled()
    expect(test.events.at(-1)).toBe('finish')
  })

  it('never passes on an answer that comes after it, and logs nothing more for it', async () => {
    const test = rig()
    const account = slowAccount()
    test.confirm()
    const running = confirmed(test.deps, test.work(account.act))
    await later()
    test.interrupt('cancel')
    expect(await codeOf(running)).toBe('denied')

    account.answer({ ok: true, signature: SIGNATURE })
    await later()

    expect(test.logged).toEqual(['rejected'])
    expect(test.failed).not.toHaveBeenCalled()
  })

  it('does not wait for an Account that ignores its signal: the page is answered at once', async () => {
    const test = rig()
    test.confirm()
    const running = confirmed(test.deps, test.work(async () => await new Promise(() => {})))
    await later()
    test.interrupt('cancel')
    expect(await codeOf(running)).toBe('denied')
  })

  it('ends a wait for the check that reads a send again, as it ends the Account\'s', async () => {
    const test = rig()
    const checks: AbortSignal[] = []
    const act = vi.fn(async () => ({ ok: true as const, value: SIGNATURE }))
    test.confirm()
    const running = confirmed(test.deps, test.work(act, { recheck: async (signal) => { checks.push(signal); return await new Promise(() => {}) } }))
    await later()
    test.interrupt('cancel')

    expect(await codeOf(running)).toBe('denied')
    expect(checks[0]?.aborted).toBe(true)
    expect(act).not.toHaveBeenCalled()
    expect(test.logged).toEqual(['rejected'])
  })

  it('is no Cancel at all once the Account answered: the signature is kept and logged as signed', async () => {
    const test = rig()
    test.confirm()
    await expect(confirmed(test.deps, test.work(async () => ({ ok: true, value: SIGNATURE })))).resolves.toBe(SIGNATURE)
    test.interrupt('cancel')
    await later()
    expect(test.logged).toEqual(['signed'])
  })

  it('is told to the call as closed, with nothing logged, when the call had ended already', async () => {
    const test = rig()
    const account = slowAccount()
    test.confirm()
    const running = confirmed(test.deps, test.work(account.act))
    await later()
    test.controller.abort()
    test.interrupt('cancel')

    expect(await codeOf(running)).toBe('closed')
    expect(test.logged).toEqual([])
  })
})

describe('the page leaving while the Account works', () => {
  it('ends the Account\'s call and the call as closed, with nothing logged: nobody is left to read the answer', async () => {
    const test = rig()
    const account = slowAccount()
    test.confirm()
    const running = confirmed(test.deps, test.work(account.act))
    await later()

    test.interrupt('gone')

    expect(await codeOf(running)).toBe('closed')
    expect(account.signals[0]?.aborted).toBe(true)
    expect(test.logged).toEqual([])
    expect(test.failed).not.toHaveBeenCalled()
  })

  it('ends the call that was told before it started to sign, so the Account is never asked', async () => {
    const test = rig()
    const act = vi.fn(async () => ({ ok: true as const, value: SIGNATURE }))
    test.confirm()
    test.interrupt('gone')
    expect(await codeOf(confirmed(test.deps, test.work(act)))).toBe('closed')
    expect(act).not.toHaveBeenCalled()
  })
})

describe('a sheet that cannot be interrupted', () => {
  it('leaves the call as it was: signed when the Account answers', async () => {
    const test = rig(false)
    test.confirm()
    await expect(confirmed(test.deps, test.work(async () => ({ ok: true, value: SIGNATURE })))).resolves.toBe(SIGNATURE)
    expect(test.logged).toEqual(['signed'])
  })
})
