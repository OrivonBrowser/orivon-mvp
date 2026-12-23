// The person's Cancel on the sheet that waits for the Account, through the wallet's real providers: the call is refused as Reject refuses it, the Account's call is
// ended, and an answer that comes after is dropped before the wallet's check or the Crypto's finish can read it, so a wrong one costs the Account nothing.
import { describe, expect, it, vi } from 'vitest'
import type { CallScope, CipherResult, SignResult } from '../../../wallet/account.js'
import { fixtureCrypto } from './one-path-support.js'
import { codeOf, nextSheet, walletFixture } from './wallet-fixture.js'

const event = { createdAt: 1_700_000_000, kind: 1, tags: [], content: 'hello' }
const LIE = 'wallet: an Account answered a signature that does not match its key, so nothing was signed'
const later = async (): Promise<void> => { for (let turn = 0; turn < 8; turn += 1) await new Promise((resolve) => { setTimeout(resolve, 0) }) }

/** Has the Account's next signature wait for `answer`, as an Account that waits for a person does, and remembers the scope it was asked in. */
async function holdSignature (fixture: Awaited<ReturnType<typeof walletFixture>>): Promise<{ readonly answer: (result: SignResult) => void, readonly scope: () => CallScope | undefined }> {
  let answer: (result: SignResult) => void = () => {}
  let scope: CallScope | undefined
  fixture.operate.mockImplementationOnce(async (_id, _request, given) => {
    scope = given
    return await new Promise<SignResult>((resolve) => { answer = resolve })
  })
  return { answer: (result) => { answer(result) }, scope: () => scope }
}

describe('Cancel while the Account signs', () => {
  it('refuses the page as Reject does, ends the Account\'s call and writes the person\'s Cancel in the log', async () => {
    const fixture = await walletFixture({ newPath: true })
    const held = await holdSignature(fixture)
    const asked = fixture.call('NOSTR_0_1', 'signEvent', [event], { tab: fixture.newTab(1) })
    const sheet = await nextSheet(fixture)
    expect(sheet.cancellable).toBe(true)
    sheet.answer('confirm')
    for (let turn = 0; turn < 100 && held.scope() === undefined; turn += 1) await later()
    expect(held.scope()?.signal?.aborted).toBe(false)

    sheet.interrupt('cancel')

    expect(await codeOf(asked)).toBe('denied')
    expect(held.scope()?.signal?.aborted).toBe(true)
    expect(held.scope()?.serving).toBeDefined()
    expect(fixture.log.recent()).toHaveLength(1)
    expect(fixture.log.recent()[0]).toMatchObject({ kind: 'sign', outcome: 'rejected' })
    expect(sheet.failures).toEqual([])
  })

  it('drops an answer that comes after it: never judged, so a wrong signature is no lie, and never logged', async () => {
    const fixture = await walletFixture({ newPath: true })
    const held = await holdSignature(fixture)
    const asked = fixture.call('NOSTR_0_1', 'signEvent', [event], { tab: fixture.newTab(1) })
    const sheet = await nextSheet(fixture)
    sheet.answer('confirm')
    for (let turn = 0; turn < 100 && held.scope() === undefined; turn += 1) await later()
    sheet.interrupt('cancel')
    expect(await codeOf(asked)).toBe('denied')

    held.answer({ ok: true, signature: new Uint8Array(64).fill(7) })
    await later()

    expect(fixture.said).not.toContain(LIE)
    expect(fixture.struck).toEqual([])
    expect(fixture.log.recent()).toHaveLength(1)
    expect(fixture.log.recent()[0]?.outcome).toBe('rejected')
    expect(sheet.failures).toEqual([])
  })

  it('still answers the page when the log cannot take the line of the Cancel: the failure is the call\'s, never an error nobody catches', async () => {
    const fixture = await walletFixture({ newPath: true })
    const held = await holdSignature(fixture)
    const asked = fixture.call('NOSTR_0_1', 'signEvent', [event], { tab: fixture.newTab(1) })
    const sheet = await nextSheet(fixture)
    sheet.answer('confirm')
    for (let turn = 0; turn < 100 && held.scope() === undefined; turn += 1) await later()
    vi.spyOn(fixture.log, 'append').mockImplementationOnce(() => { throw new Error('the log cannot be written') })

    sheet.interrupt('cancel')

    expect(await codeOf(asked)).toBe('unavailable')
    expect(held.scope()?.signal?.aborted).toBe(true)
  })

  it('ends a private message\'s call the same way', async () => {
    const fixture = await walletFixture({ newPath: true })
    let scope: CallScope | undefined
    fixture.cipher.mockImplementationOnce(async (_id, _request, given) => {
      scope = given
      return await new Promise(() => {})
    })
    const asked = fixture.call('NOSTR_0_1', 'nip44Encrypt', ['ab'.repeat(32), 'a note'], { tab: fixture.newTab(1) })
    const sheet = await nextSheet(fixture)
    sheet.answer('confirm')
    for (let turn = 0; turn < 100 && scope === undefined; turn += 1) await later()

    sheet.interrupt('cancel')

    expect(await codeOf(asked)).toBe('denied')
    expect(scope?.signal?.aborted).toBe(true)
    expect(fixture.log.recent()[0]).toMatchObject({ kind: 'cipher', outcome: 'rejected' })
  })

  it('drops a private message\'s answer that comes after it: never judged and never logged as made', async () => {
    const crypto = fixtureCrypto()
    const fixture = await walletFixture({ newPath: true, onePath: { clientFor: crypto.clientFor } })
    let answer: (result: CipherResult) => void = () => {}
    fixture.cipher.mockImplementationOnce(async () => await new Promise<CipherResult>((resolve) => { answer = resolve }))
    const asked = fixture.call('NOSTR_0_1', 'nip44Encrypt', ['ab'.repeat(32), 'a note'], { tab: fixture.newTab(1) })
    const sheet = await nextSheet(fixture)
    sheet.answer('confirm')
    for (let turn = 0; turn < 100 && fixture.cipher.mock.calls.length === 0; turn += 1) await later()

    sheet.interrupt('cancel')
    expect(await codeOf(asked)).toBe('denied')
    answer({ ok: true, direction: 'encrypt', ciphertext: new Uint8Array(64) })
    for (let turn = 0; turn < 20; turn += 1) await later()

    expect(crypto.asked.map((each) => each.fn)).not.toContain('finish')
    expect(crypto.struck).toEqual([])
    expect(fixture.log.recent().map((line) => line.outcome)).toEqual(['rejected'])
  })
})

describe('Cancel while the Account answers a question that comes before the signature', () => {
  /** Has the Account's next read of its key wait for ever, as an Account that waits for a person does, and remembers the scope it was asked in. */
  function holdKeyRead (fixture: Awaited<ReturnType<typeof walletFixture>>): { readonly scope: () => CallScope | undefined, readonly asked: () => boolean } {
    let scope: CallScope | undefined
    let asked = false
    vi.spyOn(fixture.account, 'accountGetKey').mockImplementationOnce(async (_id, _request, given) => {
      asked = true
      scope = given
      return await new Promise(() => {})
    })
    return { scope: () => scope, asked: () => asked }
  }

  it('ends the look at the confirmed key, and refuses the page as Reject does', async () => {
    const fixture = await walletFixture({ newPath: true })
    const asked = fixture.call('NOSTR_0_1', 'signEvent', [event], { tab: fixture.newTab(1) })
    const sheet = await nextSheet(fixture)
    const held = holdKeyRead(fixture)
    sheet.answer('confirm')
    for (let turn = 0; turn < 100 && !held.asked(); turn += 1) await later()
    expect(held.asked(), 'the Account was asked for its key after Confirm').toBe(true)
    expect(held.scope()?.signal?.aborted, 'the question carries a signal the flow can end').toBe(false)

    sheet.interrupt('cancel')

    expect(await codeOf(asked)).toBe('denied')
    expect(held.scope()?.signal?.aborted).toBe(true)
    expect(fixture.operate).not.toHaveBeenCalled()
    expect(fixture.log.recent()).toHaveLength(1)
    expect(fixture.log.recent()[0]).toMatchObject({ kind: 'sign', outcome: 'rejected' })
  })

  it('ends it as closed when the page leaves, and logs nothing', async () => {
    const fixture = await walletFixture({ newPath: true })
    const asked = fixture.call('NOSTR_0_1', 'signEvent', [event], { tab: fixture.newTab(1) })
    const sheet = await nextSheet(fixture)
    const held = holdKeyRead(fixture)
    sheet.answer('confirm')
    for (let turn = 0; turn < 100 && !held.asked(); turn += 1) await later()

    sheet.interrupt('gone')

    expect(await codeOf(asked)).toBe('closed')
    expect(held.scope()?.signal?.aborted).toBe(true)
    expect(fixture.log.recent()).toEqual([])
  })
})

describe('the page leaving while the Account signs', () => {
  it('ends the Account\'s call and the call as closed, and logs nothing: nobody is left to read the answer', async () => {
    const fixture = await walletFixture({ newPath: true })
    const held = await holdSignature(fixture)
    const asked = fixture.call('NOSTR_0_1', 'signEvent', [event], { tab: fixture.newTab(1) })
    const sheet = await nextSheet(fixture)
    sheet.answer('confirm')
    for (let turn = 0; turn < 100 && held.scope() === undefined; turn += 1) await later()

    sheet.interrupt('gone')

    expect(await codeOf(asked)).toBe('closed')
    expect(held.scope()?.signal?.aborted).toBe(true)
    expect(fixture.log.recent()).toEqual([])
  })
})
