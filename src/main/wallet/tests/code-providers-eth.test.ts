import { FIXTURE_ACCOUNT_ID } from './test-account.js'
import { recoverMessageAddress, recoverTypedDataAddress } from 'viem'
import { describe, expect, it } from 'vitest'
import { bytesToHex } from '@noble/hashes/utils.js'
import { PAYMENTS_PRINCIPAL } from '../../../broker/policy/principal.js'
import { runConformance } from '../../../standards/conformance.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { codeOf, ETH_ADDRESS_0, nextSheet, OTHER_SITE, SITE, walletFixture } from './wallet-fixture.js'
import type { WalletFixture } from './wallet-fixture.js'

/** A key shaped like an internal principal that no list holds: the router's internal door refuses it before any provider is asked, so the wallet is never reached. */
const UNLISTED_INTERNAL = 'internal:unlisted'

const message = new TextEncoder().encode('hello from the shop')

describe('the addresses of ETH_0_1', () => {
  it('answers the caller its own address, the main one, and the same one on every call', async () => {
    const fixture = await walletFixture({})
    const tab = fixture.newTab(1)
    await expect(fixture.call('ETH_0_1', 'getAddresses', [], { tab })).resolves.toEqual([ETH_ADDRESS_0])
    await expect(fixture.call('ETH_0_1', 'getAddresses', [], { tab })).resolves.toEqual([ETH_ADDRESS_0])
    expect(fixture.triage.state().next).toEqual({ ETH_0_1: 1 })
  })

  it('keeps the index it handed out: a new start of the triage over the same state hands out the same address', async () => {
    const fixture = await walletFixture({})
    const other = fixture.newTab(2, OTHER_SITE)
    await fixture.call('ETH_0_1', 'getAddresses', [], { tab: other, caller: OTHER_SITE })
    expect(fixture.triage.state().groups[0]?.indexes).toEqual({ ETH_0_1: 0 })
  })

  it('answers the chain from the network read, bound to the read-only code', async () => {
    const fixture = await walletFixture()
    const tab = fixture.newTab(1)
    await expect(fixture.call('ETH_0_1', 'chainId', [], { tab })).resolves.toBe(1)
    expect(fixture.netCalls).toEqual([{ code: 'ETH_NET_0_1_READONLY', fn: 'chainId' }])
  })

  it('refuses a caller the wallet keeps no address for', async () => {
    const fixture = await walletFixture({})
    expect(await codeOf(fixture.call('ETH_0_1', 'getAddresses', [], { caller: 'internal:browser' }))).toBe('denied')
  })
})

describe('a personal message', () => {
  it('is asked on the asking tab with its facts, its risk and the site, and signed after Confirm', async () => {
    const fixture = await walletFixture({})
    const tab = fixture.newTab(1)
    fixture.auto.answer = 'confirm'
    const signature = await fixture.call('ETH_0_1', 'signMessage', [message], { tab }) as Uint8Array
    expect(signature).toHaveLength(65)
    expect((await recoverMessageAddress({ message: { raw: message }, signature: `0x${bytesToHex(signature)}` }))).toBe(ETH_ADDRESS_0)
    const [sheet] = fixture.sheets
    expect(sheet?.contents).toBe(tab)
    expect(sheet?.spec).toMatchObject({
      asker: { kind: 'site', origin: SITE, scoreLevel: 3, provider: 'Attila' },
      verb: 'sign with your account',
      code: 'ETH_0_1',
      risk: 'medium',
      operationScore: 'not rated',
      // The Ethereum Crypto is the wallet package's: its words are an integration's, drawn quoted.
      body: { kind: 'integration' }
    })
    expect(sheet?.spec.facts.rows).toContainEqual({ label: 'Asks you to', value: 'sign a message', payload: true })
    expect(sheet?.spec.facts.rows.map((row) => row.label)).toContain('Message')
    expect(sheet?.spec.facts.rows).toContainEqual({ label: 'Asks you to', value: 'sign a message', payload: true })
    const [line] = fixture.log.recent()
    expect(line).toMatchObject({ principal: SITE, accountEntryId: FIXTURE_ACCOUNT_ID, accountId: fixture.accountId, kind: 'sign', operation: 'eth-personal-message', outcome: 'signed', path: 'm/44\'/60\'/0\'/0/0' })
    expect(JSON.stringify(line)).not.toContain('hello from the shop')
  })

  it('is denied, and logged as rejected, when the person rejects', async () => {
    const fixture = await walletFixture({})
    const tab = fixture.newTab(1)
    fixture.auto.answer = 'reject'
    expect(await codeOf(fixture.call('ETH_0_1', 'signMessage', [message], { tab }))).toBe('denied')
    expect(fixture.operate).not.toHaveBeenCalled()
    expect(fixture.log.recent().map((line) => line.outcome)).toEqual(['rejected'])
  })

  it('is closed to the page, and logs nothing, when the sheet ends without an answer', async () => {
    const fixture = await walletFixture({})
    const tab = fixture.newTab(1)
    fixture.auto.answer = 'cancelled'
    expect(await codeOf(fixture.call('ETH_0_1', 'signMessage', [message], { tab }))).toBe('closed')
    expect(fixture.operate).not.toHaveBeenCalled()
    expect(fixture.log.recent()).toEqual([])
  })

  it('says why on the sheet, and is unavailable, when the Account cannot sign', async () => {
    const fixture = await walletFixture({})
    const tab = fixture.newTab(1)
    fixture.auto.answer = 'confirm'
    fixture.operate.mockResolvedValueOnce({ ok: false, reason: 'failed' })
    expect(await codeOf(fixture.call('ETH_0_1', 'signMessage', [message], { tab }))).toBe('unavailable')
    expect(fixture.sheets[0]?.failures).toEqual(['The account could not complete this request (failed).'])
    expect(fixture.sheets[0]?.failureKinds).toEqual([undefined])
    expect(fixture.log.recent().map((line) => line.outcome)).toEqual(['failed'])
  })

  it('tells the person on the sheet that the Account needs setup, and where to read why, when it answers that', async () => {
    const fixture = await walletFixture({})
    const tab = fixture.newTab(1)
    fixture.auto.answer = 'confirm'
    fixture.operate.mockResolvedValueOnce({ ok: false, reason: 'needs-setup' })
    expect(await codeOf(fixture.call('ETH_0_1', 'signMessage', [message], { tab }))).toBe('unavailable')
    expect(fixture.sheets[0]?.failures).toEqual(['This Account needs setup before it can sign. Open the Integrations page and read the row of the Account to see why.'])
  })
})

describe('typed data and transactions', () => {
  it('signs typed data that names the caller\'s chain and shows its fields as the payload\'s', async () => {
    const fixture = await walletFixture({})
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
    expect(fixture.sheets[0]?.spec.verb).toBe('sign with your account')
    expect(fixture.sheets[0]?.spec.facts.rows).toContainEqual({ label: 'Asks you to', value: 'sign typed data', payload: true })
  })

  it('fills a transaction from the read-only network reads, shows it decoded and signs it', async () => {
    const fixture = await walletFixture()
    const tab = fixture.newTab(1)
    fixture.auto.answer = 'confirm'
    const raw = await fixture.call('ETH_0_1', 'signTransaction', [{ to: '0x1111111111111111111111111111111111111111', value: '0x16345785d8a0000' }], { tab }) as Uint8Array
    expect(raw.length).toBeGreaterThan(60)
    expect(fixture.netCalls.every((entry) => entry.code === 'ETH_NET_0_1_READONLY')).toBe(true)
    const spec = fixture.sheets[0]?.spec
    expect(spec?.risk).toBe('high')
    expect(spec?.verb).toBe('sign with your account')
    expect(spec?.facts.rows).toContainEqual({ label: 'Asks you to', value: 'sign a transaction', payload: true })
    expect(spec?.facts.headline).toMatch(/0\.1 ETH/)
  })
})

describe('the series functions of ETH_0_1', () => {
  const to = '0x3535353535353535353535353535353535353535'
  const asksFor = async (fixture: WalletFixture, fn: string, args: readonly unknown[]): Promise<unknown> => await fixture.call('ETH_0_1', fn, args, { tab: fixture.newTab(1) })

  it('refuses a series with no step, and one for another network than the browser\'s, as invalid, before any sheet and with no signature', async () => {
    const fixture = await walletFixture({})
    fixture.auto.answer = 'confirm'
    expect(await codeOf(asksFor(fixture, 'sendSeries', [{ chainId: 1, steps: [] }]))).toBe('invalid')
    expect(await codeOf(asksFor(fixture, 'sendSeries', [{ chainId: 5, steps: [{ to }] }]))).toBe('invalid')
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
  })

  it('has no record of an id it was not given: its status is null and there is nothing to stop', async () => {
    const fixture = await walletFixture({})
    expect(await asksFor(fixture, 'seriesStatus', ['0'])).toBeNull()
    expect(await asksFor(fixture, 'seriesCancel', ['0'])).toBe(false)
    expect(fixture.sheets).toEqual([])
  })

  it('reads the network from the person\'s own node, bound to the read-only code', async () => {
    const fixture = await walletFixture()
    await codeOf(asksFor(fixture, 'sendSeries', [{ chainId: 5, steps: [{ to }] }]))
    expect(fixture.netCalls).toEqual([{ code: 'ETH_NET_0_1_READONLY', fn: 'chainId' }])
  })

  it('is a site\'s to ask and nobody else\'s: the payments get nothing of any function of it, and a key shaped like an internal principal that no list holds is denied', async () => {
    const fixture = await walletFixture()
    for (const [caller, code] of [[UNLISTED_INTERNAL, 'denied'], [PAYMENTS_PRINCIPAL, 'invalid']] as const) {
      for (const [fn, args] of [['sendSeries', [{ chainId: 1, steps: [] }]], ['seriesStatus', ['0']], ['seriesCancel', ['0']]] as const) {
        expect(await codeOf(fixture.router.callInternal(caller, 'ETH_0_1', fn, args, { onBehalfOf: SITE, sender: 4 })), `${caller} ${fn}`).toBe(code)
      }
    }
  })

  it('is refused to a caller the wallet keeps no address for', async () => {
    const fixture = await walletFixture({})
    expect(await codeOf(fixture.call('ETH_0_1', 'seriesStatus', ['0'], { caller: 'internal:browser' }))).toBe('denied')
  })

  it('passes the vectors the module states for it, run against this provider as the browser answers the group itself', async () => {
    const fixture = await walletFixture({})
    const module = OFFICIAL_MODULES.find((found) => found.code === 'ETH_0_1')
    if (module === undefined) throw new Error('ETH_0_1 is not an official module')
    const { coreAnswered: _core, ...series } = module.groups['series'] as StandardModule['groups'][string]
    const open = { ...module, groups: { ...module.groups, series } } as unknown as StandardModule
    const tab = fixture.newTab(1)
    const report = await runConformance(open, async (fn, args) => await fixture.call('ETH_0_1', fn, [...args], { tab }), { groups: ['series'] })
    expect(report.failed).toEqual([])
    expect(report).toMatchObject({ ran: 4, passed: 4, skipped: 0 })
  })
})
