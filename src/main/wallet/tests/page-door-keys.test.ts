// The keys a door's `keys` step is told: by role for the address the site was given, by path for one more of the site's own, and nothing else.
import { describe, expect, it, vi } from 'vitest'
import { createDoorKeys } from '../page-door-keys.js'
import type { DoorKeyDeps } from '../page-door-keys.js'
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
