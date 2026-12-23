// What an update asks again about the capability kinds a declaration lists: a kind or a pattern the accepted declaration did not cover, a limit that
// grew, and (whatever else changed) the update of an integration that holds keys. A narrower or equal one asks nothing.
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import { createLiveRegistry } from '../../standards/live-registry.js'
import { capabilityGrantId, grantsOf, UPDATE_KEYS_GRANT_ID } from '../planned-grants.js'
import type { InstallPlan, InstallPlanDeps, PlanItem } from '../install-plan.js'
import { planUpdate } from '../update-plan.js'
import type { OfferedFiles, UpdatePlan } from '../update-plan.js'

const ORIGIN = 'https://site.example'
const standards = { view: createLiveRegistry().view }
const deps = { skipRunnableGate: true, integrations: { roomForRows: () => 100, holdsUnreadableId: () => false } } as unknown as Pick<InstallPlanDeps, 'skipRunnableGate' | 'integrations'>

const search = (capabilities: Record<string, unknown> | undefined, name = 'Site search'): Integration => ({ type: 'search', id: 'search', name, url: 'https://search.example/?q=%s', ...(capabilities === undefined ? {} : { capabilities }) }) as Integration
const account = (name = 'Signer'): Integration => ({ type: 'account', id: 'search', name, entry: 'account.html', descriptors: [], capabilities: { secrets: {} } }) as unknown as Integration
const crypto = (name = 'Coins'): Integration => ({ type: 'crypto', id: 'search', name, entry: 'crypto.html', codes: [], capabilities: { secrets: {} } }) as unknown as Integration
const tcp = (...hosts: string[]) => ({ net: { tcp: { connect: hosts } } })

function itemOf (declaration: Integration): PlanItem {
  return { id: `${ORIGIN}#${declaration.id}`, principal: integrationPrincipal(ORIGIN, declaration.id) ?? '', declaration, declarationHash: declarationHashOf(declaration), entries: [], grants: grantsOf(declaration, standards), uses: [], leftOff: [], files: [], refusals: [], asksNothing: false } as unknown as PlanItem
}

/** The plan of moving what was accepted as `installed` to `next`. */
function plan (installed: Integration, next: Integration, files?: OfferedFiles): UpdatePlan {
  const held = { id: `${ORIGIN}#${installed.id}`, principal: integrationPrincipal(ORIGIN, installed.id) ?? '', declaration: installed, declarationHash: declarationHashOf(installed) }
  return planUpdate(deps, [held], { origin: ORIGIN, items: [itemOf(next)], root: undefined } as unknown as InstallPlan, undefined, files)
}

/** The offered files as `keyFiles` reads them: the one integration of these tests ran other files before, or the same ones. */
const filesMoved = (moved: boolean): OfferedFiles => ({ root: 'sha256:new', moved: new Set(moved ? [`${ORIGIN}#search`] : []) })

describe('an update that lists capability kinds', () => {
  it('asks again for a kind the accepted declaration did not list, with the row of that kind alone', () => {
    const update = plan(search(tcp('a.example:443')), search({ ...tcp('a.example:443'), secrets: {} }))
    const [item] = update.items
    expect(item?.kind).toBe('widened')
    expect(item?.widening?.capabilities).toEqual(['secrets'])
    expect(item?.grants.map((grant) => grant.id)).toEqual([capabilityGrantId('secrets')])
    expect(update.asks).toBe(true)
  })

  it('asks again for a pattern the accepted ones do not cover, and for a higher socket count or quota', () => {
    expect(plan(search(tcp('a.example:443')), search(tcp('a.example:443', 'b.example:443'))).items[0]?.widening?.capabilities).toEqual(['tcp.connect'])
    expect(plan(search({ ...tcp('a.example:443'), net: { ...tcp('a.example:443').net, concurrentSockets: 4 } }), search({ ...tcp('a.example:443'), net: { ...tcp('a.example:443').net, concurrentSockets: 8 } })).items[0]?.widening?.capabilities).toEqual(['tcp.connect'])
    expect(plan(search({ fs: { quotaBytes: 10 } }), search({ fs: { quotaBytes: 20 } })).items[0]?.widening?.capabilities).toEqual(['fs'])
    expect(plan(search({ id: { curves: ['secp256k1'] } }), search({ id: { curves: ['secp256k1', 'ed25519'] } })).items[0]?.widening?.capabilities).toEqual(['id'])
  })

  it('asks nothing for the same kinds, a narrower pattern, a lower limit, a dropped kind, or a name that changed', () => {
    for (const [installed, next] of [
      [search(tcp('a.example:443')), search(tcp('a.example:443'))],
      [search(tcp('a.example:443', 'b.example:443')), search(tcp('a.example:443'))],
      [search({ fs: { quotaBytes: 20 } }), search({ fs: { quotaBytes: 10 } })],
      [search({ ...tcp('a.example:443'), secrets: {} }), search(tcp('a.example:443'))],
      [search(tcp('a.example:443')), search(tcp('a.example:443'), 'Renamed')]
    ] as const) {
      const update = plan(installed, next)
      expect(update.asks).toBe(false)
      expect(update.items[0]?.grants).toEqual([])
    }
  })

  it('asks for a kind a declaration with no capabilities before did not list, and nothing once it drops them all', () => {
    expect(plan(search(undefined), search({ secrets: {} })).items[0]?.kind).toBe('widened')
    expect(plan(search({ secrets: {} }), search(undefined)).asks).toBe(false)
  })
})

describe('an update of an integration that holds keys', () => {
  it('asks first in one plain row, even when the capabilities are the ones accepted', () => {
    for (const make of [account, crypto]) {
      const update = plan(make('Before'), make('After'))
      const [item] = update.items
      expect(item?.kind).toBe('widened')
      expect(update.asks).toBe(true)
      expect(item?.grants.map((grant) => grant.id)).toEqual([UPDATE_KEYS_GRANT_ID])
      expect(item?.grants[0]).toMatchObject({ optional: false, own: true })
    }
  })

  it('asks nothing when the declaration is the one accepted, and nothing of another type with the same capabilities', () => {
    expect(plan(account(), account()).asks).toBe(false)
    expect(plan(search({ secrets: {} }, 'Before'), search({ secrets: {} }, 'After')).asks).toBe(false)
  })

  it('asks in the same one row when only the files moved, for an Account and for a Crypto, whatever the declaration says', () => {
    for (const make of [account, crypto]) {
      const update = plan(make(), make(), filesMoved(true))
      const [item] = update.items
      expect(item?.kind).toBe('widened')
      expect(update.asks).toBe(true)
      expect(item?.grants.map((grant) => grant.id)).toEqual([UPDATE_KEYS_GRANT_ID])
      expect(item?.grants[0]).toMatchObject({ optional: false, own: true })
    }
  })

  it('names each name sites find a Crypto under in that row, and the ones an update that asks for more adds beside what it asks', () => {
    const found = (names: readonly string[], more: object = {}): Integration => ({ ...crypto(), codes: ['BTC_0_1'], ...(names.length === 0 ? {} : { page: names.map((name) => ({ name })) }), ...more }) as unknown as Integration
    expect(plan(found(['webln']), found(['webln', 'CoinProviders.Coin'])).items[0]?.grants[0]?.detail).toBe('Sites find it as window.webln.\nSites find it as window.CoinProviders.Coin.')
    expect(plan(found([]), found([], { name: 'After' })).items[0]?.grants[0]?.detail).toBeUndefined()
    const wider = plan(found(['webln']), found(['webln', 'CoinProviders.Coin'], { background: true })).items[0]
    expect(wider?.facts).toContain('Sites find it as window.CoinProviders.Coin.')
    expect(wider?.facts).not.toContain('Sites find it as window.webln.')
  })

  it('applies as it does today when the files are the ones accepted, whether or not they were read', () => {
    for (const make of [account, crypto]) {
      for (const files of [filesMoved(false), undefined]) {
        const update = plan(make(), make(), files)
        expect(update.items[0]?.kind).toBe('same')
        expect(update.asks).toBe(false)
      }
    }
  })

  it('asks nothing of a type that holds no keys when its files moved', () => {
    const update = plan(search({ secrets: {} }), search({ secrets: {} }), filesMoved(true))
    expect(update.items[0]?.kind).toBe('same')
    expect(update.asks).toBe(false)
  })

  it('stands for another version when the files read are others, for a site not served from content, so a version kept is not taken for the next', () => {
    const a = plan(account(), account(), filesMoved(true))
    const b = plan(account(), account(), { root: 'sha256:other', moved: new Set([`${ORIGIN}#search`]) })
    expect(a.offeredKey).not.toBe(b.offeredKey)
    expect(a.offeredKey).not.toBe(plan(account(), account()).offeredKey)
  })
})
