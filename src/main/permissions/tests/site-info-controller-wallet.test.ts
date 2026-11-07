import { afterEach, describe, expect, it, vi } from 'vitest'
import { createBroker } from '../../../broker/index.js'
import { baseDeps } from '../../../broker/tests/index.test-helpers.js'
import type { Broker } from '../../../broker/broker-contracts.js'
import type { SubsystemContext } from '../../registry.js'
import { createStandardsService } from '../../standards/standards-service.js'
import { publishWallet } from '../../wallet/connect-hook.js'
import type { WalletSite, WalletUseRow } from '../../wallet/site-wallet.js'
import type { WalletConnect } from '../../wallet/wallet-connect.js'
import { formatOriginForDisplay } from '../../consent/grant-prompt-origin.js'
import { createSiteInfoController } from '../site-info-controller.js'
import type { SiteTrustSources } from '../site-info-controller.js'
import { mixedVerdict } from '../../../trust/score-mix.js'

// What the popover says of a site's wallet connection, over a real broker and a fake wallet: the address rows come from the wallet for the
// wallet codes the site holds, a wallet that is slow or fails leaves the page without them, a switch leaves the mark that keeps a Level 4
// site from connecting again by itself, and a change of address reaches the wallet with the origin the popover was built for.

const SITE = 'https://shop.example'
const ETH = 'ETH_0_1'
const NO_TRUST: SiteTrustSources = {
  isOriginServedFromCacheSync: () => false,
  pinCoverageFor: () => undefined,
  nameEvidenceFor: async () => undefined,
  levelOverrideFor: () => undefined,
  deliveryOverrideFor: () => undefined,
  localDdocHashFor: async () => undefined,
  providerVerdictFor: async () => mixedVerdict([{ status: 'off' }], true)
}

const ROW: WalletUseRow = { code: ETH, title: 'Ethereum address', display: 'shop.example', address: '0x9858Ef…caEda94', full: '0x9858EfFD232B4033E47d90003D41EC34EcaEda94', account: 'Main account', separate: false, main: '0x9858Ef…caEda94', own: null, listId: 'builtin:eth-metamask', lists: [] }

function fakeSite (overrides: Partial<WalletSite> = {}): { site: WalletSite, switched: Array<[string, string, string, boolean]>, chosen: unknown[] } {
  const switched: Array<[string, string, string, boolean]> = []
  const chosen: unknown[] = []
  const site: WalletSite = {
    rows: vi.fn(async (_origin, _display, codes) => codes.includes(ETH) ? [ROW] : []),
    choose: vi.fn(async (...picked) => { chosen.push(picked); return 'ok' as const }),
    switched: (origin, code, group, on) => { switched.push([origin, code, group, on]) },
    ...overrides
  }
  return { site, switched, chosen }
}

function world (site: WalletSite) {
  publishWallet({ connect: { offer: async () => undefined, marksUnknown: () => false } satisfies WalletConnect, site })
  const standards = createStandardsService()
  const broker: Broker = createBroker(baseDeps({ standards: standards.view }))
  const ctx = { broker, standards } as unknown as SubsystemContext
  return { broker, controller: createSiteInfoController(ctx, NO_TRUST) }
}

const allow = (broker: Broker, code: string, groups: readonly string[]): void => {
  broker.use.grant(SITE, broker.use.plan(SITE, [code], [...groups]), { decision: 'remembered', groups: [{ code, groups: [...groups] }] })
}

afterEach(() => { publishWallet(undefined) })

describe('the wallet rows of the site info', () => {
  it('lists an address row for a wallet code the site holds, and none for a site that holds none', async () => {
    const { site } = fakeSite()
    const { broker, controller } = world(site)
    expect((await controller.siteInfoFor(SITE)).wallet).toBeUndefined()
    allow(broker, ETH, ['addresses'])
    expect((await controller.siteInfoFor(SITE)).wallet).toEqual([ROW])
    expect(site.rows).toHaveBeenCalledWith(SITE, formatOriginForDisplay(SITE), [ETH])
  })

  it('does not ask the wallet about a code that is not a wallet code', async () => {
    const { site } = fakeSite()
    const { broker, controller } = world(site)
    allow(broker, 'IPFS_0_1', ['store'])
    expect((await controller.siteInfoFor(SITE)).wallet).toBeUndefined()
    expect(site.rows).not.toHaveBeenCalled()
  })

  it('leaves the page without them when the wallet fails, and the rest of the page is still there', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { site } = fakeSite({ rows: async () => { throw new Error('keyring locked') } })
    const { broker, controller } = world(site)
    allow(broker, ETH, ['addresses'])
    const info = await controller.siteInfoFor(SITE)
    expect(info.wallet).toBeUndefined()
    expect(info.uses.map((row) => row.code)).toEqual([ETH])
    error.mockRestore()
  })

  it('leaves the page without them when no wallet is published', async () => {
    const { broker, controller } = world(fakeSite().site)
    publishWallet(undefined)
    allow(broker, ETH, ['addresses'])
    expect((await controller.siteInfoFor(SITE)).wallet).toBeUndefined()
  })
})

describe('the mark a switch leaves', () => {
  it('marks the group switched off when it is taken back', () => {
    const { site, switched } = fakeSite()
    const { broker, controller } = world(site)
    allow(broker, ETH, ['addresses', 'sign'])
    expect(controller.useSwitch(SITE, ETH, 'addresses', false)).toBe('ok')
    expect(switched).toEqual([[SITE, ETH, 'addresses', false]])
  })

  it('takes the mark of a group away when that group is put back, and no other', () => {
    const { site, switched } = fakeSite()
    const { broker, controller } = world(site)
    allow(broker, ETH, ['addresses', 'sign'])
    controller.useSwitch(SITE, ETH, 'addresses', false)
    controller.useSwitch(SITE, ETH, 'sign', false)
    switched.length = 0
    expect(controller.useSwitch(SITE, ETH, 'addresses', true)).toBe('ok')
    expect(switched).toEqual([[SITE, ETH, 'addresses', true]])
  })

  it('marks nothing for a code that is not a wallet code', () => {
    const { site, switched } = fakeSite()
    const { broker, controller } = world(site)
    allow(broker, 'IPFS_0_1', ['store'])
    controller.useSwitch(SITE, 'IPFS_0_1', 'store', false)
    expect(switched).toEqual([])
  })
})

describe('the change of an address', () => {
  it('reaches the wallet for the popover\'s origin, named as the question names it', async () => {
    const { site, chosen } = fakeSite()
    const { controller } = world(site)
    expect(await controller.chooseAddress(SITE, ETH, { mode: 'separate', listId: 'builtin:eth-legacy' })).toBe('ok')
    expect(chosen).toEqual([[SITE, SITE, ETH, { mode: 'separate', listId: 'builtin:eth-legacy' }]])
  })

  it('is refused when the wallet refuses, and when no wallet is published', async () => {
    const { controller } = world(fakeSite({ choose: async () => 'refused' }).site)
    expect(await controller.chooseAddress(SITE, ETH, { listId: 'builtin:not-on' })).toBe('refused')
    publishWallet(undefined)
    expect(await controller.chooseAddress(SITE, ETH, { mode: 'main' })).toBe('refused')
  })
})
