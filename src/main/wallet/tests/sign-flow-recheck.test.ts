import { describe, expect, it, vi } from 'vitest'
import type { AccountRefusal, KeyResult, SignResult } from '../../../wallet/account.js'
import { NOT_RATED } from '../../../trust/operation-mix.js'
import type { ConfirmAnswer, ConfirmSpec } from '../../shell/confirm-sheet/confirm-spec.js'
import type { ProviderContext } from '../../standards/standard-router.js'
import { confirmed, readRequest } from '../sign-flow.js'
import type { SignFlowDeps, SignJob, Work } from '../sign-flow.js'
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
  readonly logged: string[]
  readonly controller: AbortController
  readonly settle: (answer: ConfirmAnswer) => void
  readonly work: (recheck?: Work<Uint8Array>['recheck']) => Work<Uint8Array>
  readonly deps: SignFlowDeps
  readonly session: Session
  readonly context: ProviderContext
}

/** One sheet that waits for `settle`, an Account whose key reads as `held` says, and a log; every step leaves its name in `events`. */
function rig (held: Held = 'same'): Rig {
  const events: string[] = []
  const logged: string[] = []
  const controller = new AbortController()
  let settle: (answer: ConfirmAnswer) => void = () => {}
  const answer = new Promise<ConfirmAnswer>((resolve) => { settle = resolve })
  const failed = vi.fn(async (_words: string): Promise<void> => { events.push('failed') })
  const sheet = { answer, failed, finish: () => { events.push('finish') } }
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
    now: () => 0
  } as unknown as SignFlowDeps
  const context = { signal: controller.signal } as unknown as ProviderContext
  const spec = { verb: 'send' } as unknown as ConfirmSpec
  const work = (recheck?: Work<Uint8Array>['recheck']): Work<Uint8Array> => ({
    session,
    context,
    spec,
    place: { kind: 'tab', contents: {}, stillOn: () => true, root: SITE },
    entry: { kind: 'sign', operation: 'eth-transaction', scheme: 'secp256k1-ecdsa', path: "m/44'/60'/0'/0/0", headline: 'Send' },
    act: async () => {
      const result = await operate()
      return result.ok ? { ok: true, value: result.signature } : result
    },
    ...(recheck === undefined ? {} : { recheck })
  })
  return { events, operate, failed, logged, controller, settle, work, deps, session, context }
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
})

describe('a signature with a recheck', () => {
  it('lets the key sign once when the recheck answers nothing, and asks the recheck once, with the call\'s own signal', async () => {
    const test = rig()
    const recheck = vi.fn(async (_signal: AbortSignal): Promise<string | undefined> => { test.events.push('recheck'); return undefined })
    test.settle('confirm')
    await expect(confirmed(test.deps, test.work(recheck))).resolves.toBe(SIGNATURE)
    expect(recheck).toHaveBeenCalledTimes(1)
    expect(recheck.mock.calls[0]?.[0]).toBe(test.controller.signal)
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
    expect(test.failed).toHaveBeenCalledWith(WORDS)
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
    expect(test.events).toEqual(['key', 'recheck', 'operate', 'finish'])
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

describe('what a prepared request is shown with', () => {
  const request = { scheme: 'secp256k1-ecdsa', path: "m/44'/60'/0'/0/0", payloadType: 'btc-psbt', payload: Uint8Array.of(1, 2, 3), context: {} }
  const flow = (facts: string): SignFlowDeps => ({
    decode: async () => ({ ok: true, facts }),
    scoreOf: async () => NOT_RATED,
    say: () => {}
  }) as unknown as SignFlowDeps
  const job = (extra: Partial<SignJob> = {}): SignJob => ({ ...rig().work(), code: 'BTC_0_1', verb: 'send', request, style: 'sentences', ...extra }) as unknown as SignJob

  it('puts the cautions of the job after the danger chips and before the decoder\'s own cautions', async () => {
    const reading = await readRequest(flow('Warning: the decoder is unsure. Send 1 BTC.'), job({ cautions: ['Not proven: Orivon could not check this account itself'] }))
    const kinds = reading.facts.chips.map((chip) => `${chip.kind}:${chip.text}`)
    expect(kinds[0]).toMatch(/^danger:/)
    expect(kinds.slice(-2)).toEqual(['caution:Not proven: Orivon could not check this account itself', 'caution:the decoder is unsure'])
  })

  it('shows the rows of the job as the shell\'s own, and no chip when it has no cautions', async () => {
    const plain = await readRequest(flow('Send 1 BTC.'), job({ rows: [{ label: 'Account', value: 'bc1qexample' }] }))
    expect(plain.facts.rows).toContainEqual({ label: 'Account', value: 'bc1qexample', shell: true })
    const without = await readRequest(flow('Send 1 BTC.'), job())
    expect(without.facts.chips.filter((chip) => chip.kind === 'caution')).toEqual([])
  })
})
