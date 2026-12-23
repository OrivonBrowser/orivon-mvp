// The keys a door's `keys` step is told: by role for the address the site was given, by path for one more of the site's own, and nothing else.
import { describe, expect, it, vi } from 'vitest'
import { createDoorKeys } from '../page-door-keys.js'
import type { DoorKeyDeps } from '../page-door-keys.js'
import { setState } from '../../../integrations/registry-edit.js'
import { applyChoices } from '../site-choice.js'
import { walletFixture } from './wallet-fixture.js'

const SITE = 'https://dapp.eth'
const PAYMENT = { scheme: 'secp256k1-ecdsa', path: 'site:payment' }
const live = new AbortController().signal

async function setUp () {
  const fixture = await walletFixture()
  const keys = createDoorKeys({ service: fixture.service, triage: fixture.triage, keyList: () => ["m/84'/{*}", "m/86'/{*}"] } as unknown as DoorKeyDeps)
  const read = vi.spyOn(fixture.account, 'accountGetKey')
  const given = (await keys(SITE, 'BTC_0_1', [PAYMENT], true, live) as Array<{ path: string }>)[0]?.path ?? ''
  read.mockClear()
  return { fixture, keys, read, given }
}

describe('a key named by its path', () => {
  it('is told when it is the site\'s own at another list of the person\'s', async () => {
    const { keys, given } = await setUp()
    const beside = given.replace("m/84'", "m/86'")
    expect(beside).not.toBe(given)
    expect(await keys(SITE, 'BTC_0_1', [{ scheme: 'secp256k1-schnorr', path: beside }], true, live)).toMatchObject([{ role: 'named', path: beside }])
  })

  it('is told to nobody when it is another index than the site holds', async () => {
    const { keys, read, given } = await setUp()
    const other = given.replace("m/84'", "m/86'").replace(/\d+$/, '77')
    expect(await keys(SITE, 'BTC_0_1', [{ scheme: 'secp256k1-schnorr', path: other }], true, live)).toEqual([])
    expect(read).not.toHaveBeenCalled()
  })

  it('is no key at all outside the key lists of the code', async () => {
    const { keys, read } = await setUp()
    expect(await keys(SITE, 'BTC_0_1', [PAYMENT, { scheme: 'secp256k1-ecdsa', path: "m/44'/60'/0'/0/0" }], true, live)).toBeUndefined()
    expect(read).not.toHaveBeenCalled()
  })

  it('is not told for a request that asks for no connection from a site that holds none', async () => {
    const { keys, read, given } = await setUp()
    expect(await keys(SITE, 'BTC_0_1', [{ scheme: 'secp256k1-schnorr', path: given.replace("m/84'", "m/86'") }], false, live)).toEqual([])
    expect(read).not.toHaveBeenCalled()
  })
})

describe('the keys told for the address a site was given', () => {
  const SCHNORR = 'secp256k1-schnorr'
  const taproot = (path: string) => ({ scheme: SCHNORR, path: path.replace("m/84'", "m/86'") })

  it('move with the site when it is given a separate address', async () => {
    const { fixture, keys, given } = await setUp()
    expect(await applyChoices(fixture, SITE, new Map([['BTC_0_1', { mode: 'separate' }]]), 'Separate for shop')).toBe('ok')
    const moved = await keys(SITE, 'BTC_0_1', [PAYMENT], true, live) as Array<{ path: string }>
    const path = moved[0]?.path ?? ''
    expect(path).not.toBe(given)
    expect(await keys(SITE, 'BTC_0_1', [taproot(path)], true, live)).toMatchObject([{ role: 'named', path: taproot(path).path }])
    expect(await keys(SITE, 'BTC_0_1', [taproot(given)], true, live)).toEqual([])
  })

  it('is the Taproot key as payment when the site chose the Taproot list', async () => {
    const { fixture, keys, given } = await setUp()
    expect(await applyChoices(fixture, SITE, new Map([['BTC_0_1', { mode: 'main', listId: 'builtin:btc-bip86' }]]), 'x')).toBe('ok')
    expect(await keys(SITE, 'BTC_0_1', [PAYMENT], true, live)).toMatchObject([{ role: 'payment', path: taproot(given).path }])
  })

  it('names no Taproot key when the Taproot list is switched off', async () => {
    const { fixture, keys, given, read } = await setUp()
    expect(fixture.integrations.change((entries) => setState(entries, { id: 'builtin:btc-bip86', key: 'BTC_0_1' }, 'off')).ok).toBe(true)
    expect(await keys(SITE, 'BTC_0_1', [taproot(given)], true, live)).toEqual([])
    expect(read).not.toHaveBeenCalled()
  })

  it('tell the network of the list without giving the site an index, and nothing where no list answers', async () => {
    const fixture = await walletFixture()
    const keys = createDoorKeys({ service: fixture.service, triage: fixture.triage, keyList: () => [] } as unknown as DoorKeyDeps)
    const before = JSON.stringify(fixture.triage.state())
    const network = { scheme: '', path: 'site:network' }
    expect(await keys(SITE, 'BTC_0_1', [network], false, live)).toMatchObject([{ role: 'network' }])
    expect(JSON.stringify(fixture.triage.state())).toBe(before)
    const none = createDoorKeys({ service: { ...fixture.service, usableLists: async () => [] }, triage: fixture.triage, keyList: () => [] } as unknown as DoorKeyDeps)
    expect(await none(SITE, 'BTC_0_1', [network], false, live)).toEqual([])
  })

  it('are asked of the Account under the signal of the call that wants them, so a page leaving ends them', async () => {
    const { keys, read } = await setUp()
    const call = new AbortController()
    await keys(SITE, 'BTC_0_1', [PAYMENT], true, call.signal)
    expect(read).toHaveBeenCalled()
    expect(read.mock.calls.every((args) => args[2]?.signal === call.signal)).toBe(true)
  })

  it('are none when no Account can answer for the site', async () => {
    const { fixture } = await setUp()
    const keys = createDoorKeys({ service: { ...fixture.service, siteAddress: async () => ({ ok: false, reason: 'no-account' }) as never }, triage: fixture.triage, keyList: () => [] } as unknown as DoorKeyDeps)
    expect(await keys(SITE, 'BTC_0_1', [PAYMENT], true, live)).toEqual([])
  })
})
