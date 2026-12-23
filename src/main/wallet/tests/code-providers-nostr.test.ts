import { describe, expect, it } from 'vitest'
import { npubOf } from '../../../wallet/nostr/npub.js'
import { codeOf, walletFixture } from './wallet-fixture.js'

const PEER = 'ab'.repeat(32)
const event = (content: string, kind = 1, tags: string[][] = []) => ({ createdAt: 1_700_000_000, kind, tags, content })

describe('the key of NOSTR_0_1', () => {
  it('answers the public key of the NIP-06 account in both spellings', async () => {
    const fixture = await walletFixture({ newPath: true })
    const answer = await fixture.call('NOSTR_0_1', 'getPublicKey', [], { tab: fixture.newTab(1) }) as { hex: string, npub: string }
    expect(answer.hex).toMatch(/^[0-9a-f]{64}$/)
    expect(npubOf(Uint8Array.from(answer.hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16)))).toBe(answer.npub)
  })
})

describe('a Nostr event', () => {
  it('is asked every time, a routine note as low, and answered signed with the caller\'s key', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    const tab = fixture.newTab(1)
    const key = await fixture.call('NOSTR_0_1', 'getPublicKey', [], { tab }) as { hex: string }
    const signed = await fixture.call('NOSTR_0_1', 'signEvent', [event('hello')], { tab }) as { pubkey: string, sig: string, content: string }
    expect(signed).toMatchObject({ pubkey: key.hex, content: 'hello' })
    expect(signed.sig).toMatch(/^[0-9a-f]{128}$/)
    expect(fixture.sheets[0]?.spec).toMatchObject({ verb: 'sign with your account', risk: 'low', code: 'NOSTR_0_1' })
    expect(fixture.sheets[0]?.spec.facts.rows).toContainEqual({ label: 'Asks you to', value: 'sign a Nostr event', payload: true })
    expect(fixture.log.recent()[0]).toMatchObject({ kind: 'sign', operation: 'nostr-event', outcome: 'signed' })
    expect(JSON.stringify(fixture.log.recent())).not.toContain('hello')
  })

  it('logs nothing of a private chat message\'s text, signed or rejected', async () => {
    const fixture = await walletFixture({ newPath: true })
    const tab = fixture.newTab(1)
    const chat = event('a line only the peer may read', 14)
    fixture.auto.answer = 'confirm'
    await fixture.call('NOSTR_0_1', 'signEvent', [chat], { tab })
    fixture.auto.answer = 'reject'
    await codeOf(fixture.call('NOSTR_0_1', 'signEvent', [chat], { tab }))
    expect(fixture.log.recent()).toHaveLength(2)
    expect(JSON.stringify(fixture.log.recent())).not.toContain('only the peer')
    expect(fixture.sheets[0]?.spec.facts.headline).not.toContain('only the peer')
  })

  it('is high when a note of a routine kind carries a delegation tag', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    await fixture.call('NOSTR_0_1', 'signEvent', [event('hello', 1, [['delegation', 'ab'.repeat(32), 'kind=1', 'cd'.repeat(32)]])], { tab: fixture.newTab(1) })
    expect(fixture.sheets[0]?.spec.risk).toBe('high')
  })

  it('is rejected, signing nothing, when the person rejects', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'reject'
    expect(await codeOf(fixture.call('NOSTR_0_1', 'signEvent', [event('hello')], { tab: fixture.newTab(1) }))).toBe('denied')
    expect(fixture.operate).not.toHaveBeenCalled()
  })
})

describe('a private message', () => {
  it('is encrypted by the Account after Confirm, and the log line holds neither text', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    const secret = 'meet me at noon, tell nobody'
    const payload = await fixture.call('NOSTR_0_1', 'nip44Encrypt', [PEER, secret], { tab: fixture.newTab(1) }) as string
    expect(payload).toMatch(/^[A-Za-z0-9+/]+={0,2}$/)
    expect(fixture.cipher).toHaveBeenCalledTimes(1)
    expect(fixture.operate).not.toHaveBeenCalled()
    expect(fixture.sheets[0]?.spec).toMatchObject({ verb: 'encrypt a private message', risk: 'high', confirmLabel: 'Encrypt', operationScore: 'not rated' })
    const [line] = fixture.log.recent()
    expect(line).toMatchObject({ kind: 'cipher', operation: 'encrypt', outcome: 'signed' })
    expect(JSON.stringify(line)).not.toContain(secret)
    expect(JSON.stringify(line)).not.toContain(payload)
    expect(fixture.signerJobs.some((job) => job.kind === 'nip44')).toBe(true)
  })

  it('is read by the Account after Confirm, as its own group of the module, with the sheet saying the text stays hidden', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    const tab = fixture.newTab(1)
    const payload = await fixture.call('NOSTR_0_1', 'nip44Encrypt', [PEER, 'a note to myself'], { tab }) as string
    // The same account reads what it wrote to a key it also holds: here the peer is its own key.
    const own = await fixture.call('NOSTR_0_1', 'getPublicKey', [], { tab }) as { hex: string }
    const sealed = await fixture.call('NOSTR_0_1', 'nip44Encrypt', [own.hex, 'a note to myself'], { tab }) as string
    await expect(fixture.call('NOSTR_0_1', 'nip44Decrypt', [own.hex, sealed], { tab })).resolves.toBe('a note to myself')
    const decrypt = fixture.sheets.at(-1)?.spec
    expect(decrypt).toMatchObject({ verb: 'read a private message', confirmLabel: 'Read' })
    expect(`${decrypt?.facts.headline ?? ''} ${decrypt?.facts.rows.map((row) => row.value).join(' ') ?? ''}`).toMatch(/stays hidden/)
    expect(payload).not.toBe(sealed)
  })

  it('asks every time and answers nothing when rejected', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'reject'
    expect(await codeOf(fixture.call('NOSTR_0_1', 'nip44Encrypt', [PEER, 'x'], { tab: fixture.newTab(1) }))).toBe('denied')
    expect(fixture.cipher).not.toHaveBeenCalled()
  })
})
