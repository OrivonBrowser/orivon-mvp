import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { ORIGIN, OTHER_ORIGIN, grantFor, installed, nodeDeclaration, cryptoDeclaration, seeded } from '../../integrations/tests/support.js'
import { accountPanelOf, originAllowsPanel, setupPanelOf } from '../account-panel.js'
import { hostPartition } from '../host-partition.js'

type Account = Extract<Integration, { type: 'account' }>
const HASH = 'c'.repeat(64)
const descriptor = (held: 'here' | 'device' | 'elsewhere', transport?: string): Account['descriptors'][number] => ({
  algorithm: { mode: 'ecdsa', scheme: 'secp256k1', capabilities: ['sign'] },
  key: { keyList: ['m/44\'/60\'/0\'/0/{0-*}'], held, ...(transport === undefined ? {} : { transport }) },
  context: { chain: 'ethereum', maxPayloadSize: 4096 }
} as Account['descriptors'][number])
const account = (extra: Partial<Account> = {}): Account => ({ type: 'account', id: 'ledger', name: 'Ledger', hosting: 'page', entry: 'host.html', panel: 'panel.html', descriptors: [descriptor('device')], ...extra })
const principal = integrationPrincipal(ORIGIN, 'ledger')!
const BODY = { origin: ORIGIN, path: '/panel.html' }
/** The origin is an installed one unless a case says the build carries it. */
const allows = (kept: Account, declarations: readonly Integration[], carried = false): boolean => originAllowsPanel(kept, declarations, carried)
const installedOrigin = (): boolean => false

const grantOf = (declaration: Integration = account(), extra: Partial<IntegrationGrant> = {}): IntegrationGrant => grantFor(declaration, ORIGIN, { bundleHash: HASH, ...extra })

function panelOf (entries: readonly IntegrationEntry[], body = BODY, grant: IntegrationGrant | null = grantOf(), carried: (origin: string) => boolean = installedOrigin): ReturnType<typeof accountPanelOf> {
  const grants = { get: (asked: string) => (asked === grant?.principal ? grant : undefined) }
  return accountPanelOf({ entries: () => entries, grants } as unknown as Parameters<typeof accountPanelOf>[0], body, carried)
}

const rows = (declaration: Integration = account(), ...others: Integration[]): readonly IntegrationEntry[] =>
  seeded(installed(declaration, 'account'), ...others.map((other) => installed(other, other.type === 'network-node' ? 'BTC_NET_0_1' : other.type === 'crypto' ? 'XMR_0_1' : 'account')))

describe('the panel of the Account that signs', () => {
  it('is the declared page at the Account\'s own origin, in the session of its host', () => {
    expect(panelOf(rows())).toEqual({ principal, origin: ORIGIN, declarationId: 'ledger', name: 'Ledger', url: `${ORIGIN}/panel.html`, partition: hostPartition(ORIGIN, 'ledger') })
  })

  it('resolves the declared path as the bundle does, whatever way it is written', () => {
    expect(panelOf(rows(account({ panel: 'a/./b/../panel.html' })), { origin: ORIGIN, path: '/a/panel.html' })?.url).toBe(`${ORIGIN}/a/panel.html`)
  })

  it('is none for a path the Account did not declare, another origin, and an Account with no panel', () => {
    expect(panelOf(rows(), { origin: ORIGIN, path: '/other.html' })).toBeNull()
    expect(panelOf(rows(), { origin: OTHER_ORIGIN, path: '/panel.html' })).toBeNull()
    const { panel: _none, ...plain } = account()
    expect(panelOf(rows(plain as Integration))).toBeNull()
  })

  it('is none for an integration that is not an Account: only the Account that signs is given a body', () => {
    const crypto: Integration = { ...cryptoDeclaration('ledger'), panel: 'panel.html' } as Integration
    const [row] = seeded(installed(crypto, 'XMR_0_1'))
    expect(panelOf([row!], BODY, grantFor(crypto, ORIGIN, { bundleHash: HASH }))).toBeNull()
    expect(panelOf(rows(), BODY, null)).toBeNull()
  })

  it('is none for a row switched off, a built-in, an Account with no bundle held, and a record that is not its own', () => {
    expect(panelOf(rows().map((row) => ({ ...row, state: 'off' as const })))).toBeNull()
    expect(panelOf(rows().map((row) => ({ ...row, builtIn: true })))).toBeNull()
    const { bundleHash: _unpinned, ...unpinned } = grantOf()
    expect(panelOf(rows(), BODY, unpinned)).toBeNull()
    expect(panelOf(rows(), BODY, { ...grantOf(), principal: 'integration:https://other.example#ledger' })).toBeNull()
  })

  it('is none when two Accounts of the origin declare the same page: the sheet cannot tell whose it is', () => {
    const second = account({ id: 'second', name: 'Second' })
    expect(panelOf(rows(account(), second))).toBeNull()
  })

  it('gives each of two Accounts with distinct pages its own panel', () => {
    const second = account({ id: 'second', name: 'Second', panel: 'second.html' })
    const both = rows(account(), second)
    const grants = { get: (asked: string) => (asked === principal ? grantOf() : asked === integrationPrincipal(ORIGIN, 'second') ? grantOf(second) : undefined) }
    const registry = { entries: () => both, grants } as unknown as Parameters<typeof accountPanelOf>[0]
    expect(accountPanelOf(registry, BODY, installedOrigin)?.declarationId).toBe('ledger')
    expect(accountPanelOf(registry, { origin: ORIGIN, path: '/second.html' }, installedOrigin)?.declarationId).toBe('second')
  })
})

describe('what an Account\'s origin may hold beside a panel', () => {
  it('for keys on this computer or on a device: no network, no code used, by any declaration of the origin', () => {
    expect(allows(account(), [account()])).toBe(true)
    expect(allows(account({ descriptors: [descriptor('here')] }), [account()])).toBe(true)
    expect(allows(account(), [account(), nodeDeclaration('node', ['BTC_NET_0_1'])])).toBe(false)
    expect(allows(account(), [account({ uses: [{ code: 'BTC_NET_0_1', why: 'Read.' }] })])).toBe(false)
    expect(allows(account(), [account(), { type: 'crypto', id: 'c', name: 'C', codes: ['XMR_0_1'], uses: [{ code: 'BTC_PRICE_0_1', why: 'Price.' }] }])).toBe(false)
    expect(allows(account(), [account(), cryptoDeclaration('c')])).toBe(true)
  })

  it('for keys on this computer or on a device, at an origin the build carries: a sibling may read through an official code\'s read-only profile, and nothing else', () => {
    const reads = (code: string): Integration => ({ type: 'crypto', id: 'c', name: 'C', codes: ['XMR_0_1'], uses: [{ code, why: 'Read.' }] } as Integration)
    expect(allows(account(), [account(), reads('ETH_NET_0_1_READONLY')], true)).toBe(true)
    expect(allows(account(), [account(), reads('ETH_NET_0_1')], true)).toBe(false)
    expect(allows(account(), [account(), reads('ETH_NET_0_1_READONLY@evil.eth')], true)).toBe(false)
    expect(allows(account(), [account(), reads('ETH_NET_0_1_READONLY'), reads('BTC_PRICE_0_1')], true)).toBe(false)
    expect(allows(account(), [account(), reads('ETH_NET_0_1_READONLY'), nodeDeclaration('node', ['BTC_NET_0_1'])], true)).toBe(false)
  })

  it('for keys on this computer or on a device: the Account\'s own use of any code refuses the panel, at a carried origin as at an installed one', () => {
    const own = account({ uses: [{ code: 'ETH_NET_0_1_READONLY', why: 'Read.' }] })
    expect(allows(own, [own], true)).toBe(false)
    expect(allows(own, [own], false)).toBe(false)
    expect(allows(account({ descriptors: [descriptor('here')] }), [own], true)).toBe(false)
  })

  it('for keys on this computer or on a device, at an origin the build does not carry: a sibling that uses any code, an official read-only one too, refuses the panel', () => {
    const reads = (code: string): Integration => ({ type: 'crypto', id: 'c', name: 'C', codes: ['XMR_0_1'], uses: [{ code, why: 'Read.' }] } as Integration)
    expect(allows(account(), [account(), reads('ETH_NET_0_1_READONLY')])).toBe(false)
    expect(allows(account(), [account(), reads('ETH_NET_0_1_READONLY')], false)).toBe(false)
    expect(allows(account(), [account(), cryptoDeclaration('c')])).toBe(true)
  })

  it('for keys on this computer or on a device: a sibling may read through an official code\'s read-only profile, and nothing else', () => {
    const reads = (code: string): Integration => ({ type: 'crypto', id: 'c', name: 'C', codes: ['XMR_0_1'], uses: [{ code, why: 'Read.' }] } as Integration)
    expect(originAllowsPanel(account(), [account(), reads('ETH_NET_0_1_READONLY')])).toBe(true)
    expect(originAllowsPanel(account(), [account(), reads('ETH_NET_0_1')])).toBe(false)
    expect(originAllowsPanel(account(), [account(), reads('ETH_NET_0_1_READONLY@evil.eth')])).toBe(false)
    expect(originAllowsPanel(account(), [account(), reads('ETH_NET_0_1_READONLY'), reads('BTC_PRICE_0_1')])).toBe(false)
    expect(originAllowsPanel(account(), [account({ uses: [{ code: 'ETH_NET_0_1_READONLY', why: 'Read.' }] })])).toBe(false)
  })

  it('for keys held elsewhere: nothing beyond the one transport the Account names', () => {
    const elsewhere = account({ descriptors: [descriptor('elsewhere', 'BTC_NET_0_1')], uses: [{ code: 'BTC_NET_0_1', why: 'Reach the keys.' }] })
    expect(allows(elsewhere, [elsewhere])).toBe(true)
    expect(allows(elsewhere, [elsewhere, { ...cryptoDeclaration('c'), uses: [{ code: 'BTC_PRICE_0_1', why: 'Price.' }] } as Integration])).toBe(false)
    expect(allows(elsewhere, [{ ...elsewhere, uses: [{ code: 'BTC_NET_0_1', why: 'a' }, { code: 'BTC_PRICE_0_1', why: 'b' }] }])).toBe(false)
  })

  it('for keys held elsewhere: a node of the transport itself is the one reach allowed beside it', () => {
    const elsewhere = account({ descriptors: [descriptor('elsewhere', 'BTC_NET_0_1')] })
    expect(allows(elsewhere, [elsewhere, nodeDeclaration('node', ['BTC_NET_0_1'])])).toBe(true)
    expect(allows(elsewhere, [elsewhere, nodeDeclaration('node', ['ETH_NET_0_1'])])).toBe(false)
    expect(allows(elsewhere, [elsewhere, nodeDeclaration('node', ['BTC_NET_0_1', 'ETH_NET_0_1'])])).toBe(false)
    expect(allows(elsewhere, [elsewhere, { type: 'tunnel', id: 't', name: 'T', hosting: 'page', entry: 'h.html', kinds: ['tcp'] } as Integration])).toBe(false)
  })

  it('for keys held elsewhere: two transports across the descriptors draw no panel', () => {
    const two = account({ descriptors: [descriptor('elsewhere', 'BTC_NET_0_1'), descriptor('elsewhere', 'ETH_NET_0_1')] })
    expect(allows(two, [two])).toBe(false)
  })

  it('for keys held elsewhere with no transport named, or only some descriptors naming one: none', () => {
    expect(allows(account({ descriptors: [descriptor('elsewhere')] }), [account()])).toBe(false)
    expect(allows(account({ descriptors: [descriptor('elsewhere', 'BTC_NET_0_1'), descriptor('elsewhere')] }), [account()])).toBe(false)
  })

  it('keeps its panel beside a reading sibling only at an origin the build carries, decided by the origin asked about', () => {
    const reader: Integration = { type: 'crypto', id: 'c', name: 'C', codes: ['XMR_0_1'], uses: [{ code: 'ETH_NET_0_1_READONLY', why: 'Read.' }] } as Integration
    const asked: string[] = []
    const carriedAt = (carried: boolean) => (origin: string): boolean => { asked.push(origin); return carried }
    expect(panelOf(rows(account(), reader), BODY, grantOf(), carriedAt(true))).not.toBeNull()
    expect(asked).toEqual([ORIGIN])
    expect(panelOf(rows(account(), reader), BODY, grantOf(), carriedAt(false))).toBeNull()
    expect(panelOf(rows(account(), reader))).toBeNull()
    const own = account({ uses: [{ code: 'ETH_NET_0_1_READONLY', why: 'Read.' }] })
    expect(panelOf(rows(own), BODY, grantOf(own), carriedAt(true))).toBeNull()
  })

  it('draws no panel for an Account whose origin holds a network node, but does for the same Account alone', () => {
    expect(panelOf(rows())).not.toBeNull()
    expect(panelOf(rows(account(), nodeDeclaration('node', ['BTC_NET_0_1'])))).toBeNull()
  })
})

describe('the panel of an Account the person opens to set it up', () => {
  const setupOf = (entries: readonly IntegrationEntry[], id: string = `${ORIGIN}#ledger`, grant: IntegrationGrant | null = grantOf(), carried: (origin: string) => boolean = installedOrigin): ReturnType<typeof setupPanelOf> => {
    const grants = { get: (asked: string) => (asked === grant?.principal ? grant : undefined) }
    return setupPanelOf({ entries: () => entries, grants } as unknown as Parameters<typeof setupPanelOf>[0], id, carried)
  }

  it('is the same panel a signature would draw, found by the Account\'s id', () => {
    expect(setupOf(rows())).toEqual(panelOf(rows()))
    expect(setupOf(rows())?.url).toBe(`${ORIGIN}/panel.html`)
  })

  it('is offered beside a reading sibling only at a carried origin: an installed origin with the same declarations is none, and so is an unknown list', () => {
    const reader: Integration = { type: 'crypto', id: 'c', name: 'C', codes: ['XMR_0_1'], uses: [{ code: 'ETH_NET_0_1_READONLY', why: 'Read.' }] } as Integration
    expect(setupOf(rows(account(), reader), `${ORIGIN}#ledger`, grantOf(), (origin) => origin === ORIGIN)?.url).toBe(`${ORIGIN}/panel.html`)
    expect(setupOf(rows(account(), reader), `${ORIGIN}#ledger`, grantOf(), (origin) => origin === OTHER_ORIGIN)).toBeNull()
    expect(setupOf(rows(account(), reader))).toBeNull()
  })

  it('is none for an id the registry does not hold, a built-in, an Account with no panel and an integration that is not an Account', () => {
    expect(setupOf(rows(), `${OTHER_ORIGIN}#ledger`)).toBeNull()
    expect(setupOf(rows().map((row) => ({ ...row, builtIn: true })))).toBeNull()
    const { panel: _none, ...plain } = account()
    expect(setupOf(rows(plain as Integration))).toBeNull()
    const crypto: Integration = { ...cryptoDeclaration('ledger'), panel: 'panel.html' } as Integration
    expect(setupOf(seeded(installed(crypto, 'XMR_0_1')), `${ORIGIN}#ledger`, grantFor(crypto, ORIGIN, { bundleHash: HASH }))).toBeNull()
  })

  it('is none for an Account whose origin holds a node, a code it uses or a second reach, as it is for a signature', () => {
    expect(setupOf(rows(account(), nodeDeclaration('node', ['BTC_NET_0_1'])))).toBeNull()
    expect(setupOf(rows(account({ uses: [{ code: 'BTC_NET_0_1', why: 'Read.' }] })), `${ORIGIN}#ledger`, grantOf(account({ uses: [{ code: 'BTC_NET_0_1', why: 'Read.' }] })))).toBeNull()
    expect(setupOf(rows(account(), { type: 'crypto', id: 'c', name: 'C', codes: ['XMR_0_1'], uses: [{ code: 'BTC_PRICE_0_1', why: 'Price.' }] }))).toBeNull()
  })

  it('is none for an Account that is switched off, has no bundle held, or shares its page with another Account', () => {
    expect(setupOf(rows().map((row) => ({ ...row, state: 'off' as const })))).toBeNull()
    const { bundleHash: _unpinned, ...unpinned } = grantOf()
    expect(setupOf(rows(), `${ORIGIN}#ledger`, unpinned)).toBeNull()
    expect(setupOf(rows(account(), account({ id: 'second', name: 'Second' })))).toBeNull()
  })
})
