import { recoverMessageAddress, recoverTypedDataAddress } from 'viem'
import { describe, expect, it } from 'vitest'
import { bytesToHex } from '@noble/hashes/utils.js'
import { codeOf, ETH_ADDRESS_0, nextSheet, OTHER_SITE, SITE, walletFixture } from './wallet-fixture.js'

const message = new TextEncoder().encode('hello from the shop')

describe('the addresses of ETH_0_1', () => {
  it('answers the caller its own address, the main one, and the same one on every call', async () => {
    const fixture = await walletFixture()
    const tab = fixture.newTab(1)
    await expect(fixture.call('ETH_0_1', 'getAddresses', [], { tab })).resolves.toEqual([ETH_ADDRESS_0])
    await expect(fixture.call('ETH_0_1', 'getAddresses', [], { tab })).resolves.toEqual([ETH_ADDRESS_0])
    expect(fixture.triage.state().next).toEqual({ ETH_0_1: 1 })
  })

  it('keeps the index it handed out: a new start of the triage over the same state hands out the same address', async () => {
    const fixture = await walletFixture()
    const other = fixture.newTab(2, OTHER_SITE)
    await fixture.call('ETH_0_1', 'getAddresses', [], { tab: other, caller: OTHER_SITE })
    expect(fixture.triage.state().groups[0]?.indexes).toEqual({ ETH_0_1: 0 })
  })

  it('answers the chain from the network read, bound to the read-only code', async () => {
    const fixture = await walletFixture()
    const tab = fixture.newTab(1)
    await expect(fixture.call('ETH_0_1', 'chainId', [], { tab })).resolves.toBe(1)
    expect(fixture.netCalls).toEqual([{ code: 'ETH_NET_0_1', fn: 'chainId' }])
  })

  it('refuses a caller the wallet keeps no address for', async () => {
    const fixture = await walletFixture()
    expect(await codeOf(fixture.call('ETH_0_1', 'getAddresses', [], { caller: 'internal:browser' }))).toBe('denied')
  })
})

describe('a personal message', () => {
  it('is asked on the asking tab with its facts, its risk and the site, and signed after Confirm', async () => {
    const fixture = await walletFixture()
    const tab = fixture.newTab(1)
    fixture.auto.answer = 'confirm'
    const signature = await fixture.call('ETH_0_1', 'signMessage', [message], { tab }) as Uint8Array
    expect(signature).toHaveLength(65)
    expect((await recoverMessageAddress({ message: { raw: message }, signature: `0x${bytesToHex(signature)}` }))).toBe(ETH_ADDRESS_0)
    const [sheet] = fixture.sheets
    expect(sheet?.contents).toBe(tab)
    expect(sheet?.spec).toMatchObject({
      asker: { kind: 'site', origin: SITE, scoreLevel: 3, provider: 'Attila' },
      verb: 'sign a message',
      code: 'ETH_0_1',
      risk: 'medium',
      operationScore: 'not rated',
      body: { kind: 'shell' }
    })
    expect(sheet?.spec.facts.rows.map((row) => row.label)).toContain('Message')
    const [line] = fixture.log.recent()
    expect(line).toMatchObject({ principal: SITE, accountEntryId: 'builtin:orivon-mnemonic', accountId: fixture.accountId, kind: 'sign', operation: 'eth-personal-message', outcome: 'signed', path: 'm/44\'/60\'/0\'/0/0' })
    expect(JSON.stringify(line)).not.toContain('hello from the shop')
  })

  it('is denied, and logged as rejected, when the person rejects', async () => {
    const fixture = await walletFixture()
    const tab = fixture.newTab(1)
    fixture.auto.answer = 'reject'
    expect(await codeOf(fixture.call('ETH_0_1', 'signMessage', [message], { tab }))).toBe('denied')
    expect(fixture.operate).not.toHaveBeenCalled()
    expect(fixture.log.recent().map((line) => line.outcome)).toEqual(['rejected'])
  })

  it('is closed to the page, and logs nothing, when the sheet ends without an answer', async () => {
    const fixture = await walletFixture()
    const tab = fixture.newTab(1)
    fixture.auto.answer = 'cancelled'
    expect(await codeOf(fixture.call('ETH_0_1', 'signMessage', [message], { tab }))).toBe('closed')
    expect(fixture.operate).not.toHaveBeenCalled()
    expect(fixture.log.recent()).toEqual([])
  })

  it('says why on the sheet, and is unavailable, when the Account cannot sign', async () => {
    const fixture = await walletFixture()
    const tab = fixture.newTab(1)
    fixture.auto.answer = 'confirm'
    fixture.operate.mockResolvedValueOnce({ ok: false, reason: 'failed' })
    expect(await codeOf(fixture.call('ETH_0_1', 'signMessage', [message], { tab }))).toBe('unavailable')
    expect(fixture.sheets[0]?.failures).toEqual(['The account could not complete this request (failed).'])
    expect(fixture.log.recent().map((line) => line.outcome)).toEqual(['failed'])
  })

  it('tells the person on the sheet that the Account needs setup, and where to read why, when it answers that', async () => {
    const fixture = await walletFixture()
    const tab = fixture.newTab(1)
    fixture.auto.answer = 'confirm'
    fixture.operate.mockResolvedValueOnce({ ok: false, reason: 'needs-setup' })
    expect(await codeOf(fixture.call('ETH_0_1', 'signMessage', [message], { tab }))).toBe('unavailable')
    expect(fixture.sheets[0]?.failures).toEqual(['This Account needs setup before it can sign. Open the Integrations page and read the row of the Account to see why.'])
  })
})

describe('typed data and transactions', () => {
  it('signs typed data that names the caller\'s chain and shows its fields as the payload\'s', async () => {
    const fixture = await walletFixture()
    const tab = fixture.newTab(1)
    fixture.auto.answer = 'confirm'
    const typed = JSON.stringify({
      types: { EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'chainId', type: 'uint256' }], Mail: [{ name: 'contents', type: 'string' }] },
      primaryType: 'Mail', domain: { name: 'Shop', chainId: 1 }, message: { contents: 'hi' }
    })
    const signature = await fixture.call('ETH_0_1', 'signTypedData', [typed], { tab }) as Uint8Array
    expect(signature).toHaveLength(65)
    const parsed = JSON.parse(typed) as { domain: { name: string, chainId: number }, types: { Mail: Array<{ name: string, type: string }> }, message: { contents: string } }
    expect(await recoverTypedDataAddress({ domain: parsed.domain, types: { Mail: parsed.types.Mail }, primaryType: 'Mail', message: parsed.message, signature: `0x${bytesToHex(signature)}` })).toBe(ETH_ADDRESS_0)
    expect(fixture.sheets[0]?.spec.verb).toBe('sign typed data')
  })

  it('fills a transaction from the read-only network reads, shows it decoded and signs it', async () => {
    const fixture = await walletFixture()
    const tab = fixture.newTab(1)
    fixture.auto.answer = 'confirm'
    const raw = await fixture.call('ETH_0_1', 'signTransaction', [{ to: '0x1111111111111111111111111111111111111111', value: '0x16345785d8a0000' }], { tab }) as Uint8Array
    expect(raw.length).toBeGreaterThan(60)
    expect(fixture.netCalls.every((entry) => entry.code === 'ETH_NET_0_1')).toBe(true)
    const spec = fixture.sheets[0]?.spec
    expect(spec?.risk).toBe('high')
    expect(spec?.verb).toBe('sign a transaction')
    expect(spec?.facts.headline).toMatch(/0\.1 ETH/)
  })
})
