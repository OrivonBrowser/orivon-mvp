import { describe, expect, it } from 'vitest'
import type { AccountProvider, CallScope } from '../../../wallet/account.js'
import { createSiteBitcoin } from '../bitcoin-site-addresses.js'
import { setState } from '../../../integrations/registry-edit.js'
import { applyChoices } from '../site-choice.js'
import { BTC_ADDRESS_0, OTHER_SITE, SITE, walletFixture } from './wallet-fixture.js'

const CODE = 'BTC_0_1'

async function siteOf () {
  const fixture = await walletFixture()
  return { ...fixture, site: createSiteBitcoin({ service: fixture.service, triage: fixture.triage }) }
}

describe('the questions put to the Account for what a site was given', () => {
  it('are asked under the signal of the call that wants the addresses, so the page leaving ends them', async () => {
    const fixture = await walletFixture()
    const scopes: Array<CallScope | undefined> = []
    const watched = (entryId: string): AccountProvider | undefined => {
      const real = fixture.service.accountOf(entryId)
      return real === undefined ? undefined : { ...real, accountGetKey: async (id, request, scope) => { scopes.push(scope); return await real.accountGetKey(id, request, scope) } }
    }
    const site = createSiteBitcoin({ service: { siteAddress: fixture.service.siteAddress, sources: fixture.service.sources, usableLists: fixture.service.usableLists, accountOf: watched }, triage: fixture.triage })
    const call = new AbortController()
    expect(await site.given(SITE, call.signal)).not.toBeNull()
    expect(scopes.length).toBeGreaterThan(1)
    expect(scopes.every((scope) => scope?.signal === call.signal)).toBe(true)
  })
})

describe('what a site was given', () => {
  it('is the native SegWit address at its index as payment, and the Taproot address at the same index as ordinals', async () => {
    const { site } = await siteOf()
    const given = await site.given(SITE)

    expect(given?.network).toBe('mainnet')
    expect(given?.addresses.map((entry) => entry.purpose)).toEqual(['payment', 'ordinals'])
    expect(given?.addresses[0]).toMatchObject({ address: BTC_ADDRESS_0, addressType: 'p2wpkh' })
    expect(given?.addresses[0]?.publicKey).toMatch(/^0[23][0-9a-f]{64}$/)
    expect(given?.addresses[1]?.address).toMatch(/^bc1p[0-9a-z]{58}$/)
    expect(given?.addresses[1]).toMatchObject({ addressType: 'p2tr' })
    expect(given?.addresses[1]?.publicKey).toMatch(/^[0-9a-f]{64}$/)
  })

  it('names where each key is, and lets the signer sign for the payment address only', async () => {
    const { site } = await siteOf()
    const given = await site.given(SITE)

    expect(given?.scripts.map((script) => script.address)).toEqual(given?.addresses.map((entry) => entry.address))
    expect(given?.scripts.map((script) => script.signs)).toEqual([true, false])
    expect(given?.scripts[0]?.path).toBe("m/84'/0'/0'/0/0")
    expect(given?.scripts[1]?.path).toBe("m/86'/0'/0'/0/0")
    expect(given?.scripts[0]?.script).toHaveLength(22)
    expect(given?.scripts[1]?.script).toHaveLength(34)
  })

  it('is stable for a site, and a site in the main group is given the same pair', async () => {
    const { site } = await siteOf()
    const first = await site.given(SITE)
    const again = await site.given(SITE)
    const other = await site.given(OTHER_SITE)

    expect(again).toEqual(first)
    expect(other).toEqual(first)
  })

  it('moves both addresses when the site is given a separate one, and the payment address then is not the main one', async () => {
    const { site, service, triage } = await siteOf()
    const main = await site.given(SITE)
    expect(await applyChoices({ service, triage }, SITE, new Map([[CODE, { mode: 'separate' }]]), 'Separate for shop')).toBe('ok')
    const separate = await site.given(SITE)

    expect(separate?.addresses[0]?.address).not.toBe(main?.addresses[0]?.address)
    expect(separate?.addresses[1]?.address).not.toBe(main?.addresses[1]?.address)
    expect(separate?.scripts[0]?.path.startsWith("m/84'")).toBe(true)
    expect(separate?.scripts[1]?.path.startsWith("m/86'")).toBe(true)
    expect(separate?.scripts[0]?.path.split('/').at(-1)).toBe(separate?.scripts[1]?.path.split('/').at(-1))
    expect(await site.given(OTHER_SITE)).toEqual(main)
  })

  it('is the Taproot address alone, signed for, when the site chose the Taproot list', async () => {
    const { site, service, triage } = await siteOf()
    await site.given(SITE)
    expect(await applyChoices({ service, triage }, SITE, new Map([[CODE, { mode: 'main', listId: 'builtin:btc-bip86' }]]), 'x')).toBe('ok')
    const given = await site.given(SITE)

    expect(given?.addresses.map((entry) => entry.purpose)).toEqual(['payment', 'ordinals'])
    expect(given?.addresses[0]?.address).toBe(given?.addresses[1]?.address)
    expect(given?.addresses[0]).toMatchObject({ addressType: 'p2tr' })
    expect(given?.scripts.map((script) => script.signs)).toEqual([true, true])
  })

  it('is the payment address alone when the Taproot list is switched off', async () => {
    const { site, integrations } = await siteOf()
    expect(integrations.change((entries) => setState(entries, { id: 'builtin:btc-bip86', key: CODE }, 'off')).ok).toBe(true)
    const given = await site.given(SITE)

    expect(given?.addresses.map((entry) => entry.purpose)).toEqual(['payment'])
    expect(given?.scripts).toHaveLength(1)
  })

  it('reads the network of the list without giving the site an index, and is null when no list answers', async () => {
    const { site, service, triage } = await siteOf()
    const before = JSON.stringify(triage.state())
    expect(await site.network(SITE)).toBe('mainnet')
    expect(JSON.stringify(triage.state())).toBe(before)
    const none = createSiteBitcoin({ service: { ...service, usableLists: async () => [] }, triage })
    expect(await none.network(SITE)).toBeNull()
  })

  it('is null when no Account can answer for the site', async () => {
    const { site, service } = await siteOf()
    const silent = createSiteBitcoin({ service: { ...service, siteAddress: async () => ({ ok: false, reason: 'no-account' }) as never }, triage: { state: () => ({ choices: [], groups: [] }) as never } })
    expect(await silent.given(SITE)).toBeNull()
    expect(await site.given(SITE)).not.toBeNull()
  })
})
