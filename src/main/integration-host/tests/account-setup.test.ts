import { describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { cleanConfirmSpec } from '../../shell/confirm-sheet/confirm-spec.js'
import type { ConfirmSpec } from '../../shell/confirm-sheet/confirm-spec.js'
import { ORIGIN, cryptoDeclaration, grantFor, installed, nodeDeclaration, seeded } from '../../integrations/tests/support.js'
import { openAccountSetup, setupAccounts, setupSpecOf } from '../account-setup.js'
import type { AccountSetupDeps } from '../account-setup.js'
import { setupPanelOf } from '../account-panel.js'

type Account = Extract<Integration, { type: 'account' }>
const HASH = 'c'.repeat(64)
const ID = `${ORIGIN}#ledger`
const account = (extra: Partial<Account> = {}): Account => ({
  type: 'account', id: 'ledger', name: 'Ledger', hosting: 'page', entry: 'host.html', panel: 'panel.html',
  descriptors: [{ algorithm: { mode: 'hd-wallet', scheme: 'secp256k1-ecdsa', capabilities: ['sign'] }, key: { keyList: ['m/44\'/60\'/0\'/0/{0-*}'], held: 'device' }, context: { maxPayloadSize: 4096 } }],
  ...extra
} as Account)

function deps (entries: readonly IntegrationEntry[], extra: { privateSession?: boolean, grant?: IntegrationGrant | null, carried?: boolean } = {}) {
  const grant = extra.grant === undefined ? grantFor(account(), ORIGIN, { bundleHash: HASH }) : extra.grant
  const asked: ConfirmSpec[] = []
  const settle: Array<() => void> = []
  const finished = vi.fn()
  const ended = vi.fn()
  const value: AccountSetupDeps = {
    integrations: { entries: () => entries, grants: { get: (principal: string) => (principal === grant?.principal ? grant : undefined) }, privateSession: extra.privateSession ?? false } as unknown as AccountSetupDeps['integrations'],
    carried: () => extra.carried === true,
    ask: (_contents, spec) => {
      asked.push(spec)
      return { answer: new Promise<unknown>((resolve) => { settle.push(() => { resolve('cancelled') }) }), finish: finished }
    },
    accountsOf: async () => 3,
    ended
  }
  return { value, asked, settle, finished, ended }
}

const rows = (declaration: Integration = account(), ...others: Integration[]): readonly IntegrationEntry[] =>
  seeded(installed(declaration, 'account'), ...others.map((other) => installed(other, other.type === 'network-node' ? 'BTC_NET_0_1' : 'account')))

describe('what the sheet is asked for', () => {
  it('names the Account as the title and its panel as the body, and is a spec the sheet accepts as it stands', () => {
    const panel = setupPanelOf({ entries: () => rows(), grants: { get: () => grantFor(account(), ORIGIN, { bundleHash: HASH }) } } as never, ID, () => false)
    if (panel === null) throw new Error('no panel')
    const spec = setupSpecOf(panel)
    expect(spec).toMatchObject({ setup: true, facts: { headline: 'Ledger setup', rows: [], chips: [] }, body: { kind: 'integration', origin: ORIGIN, path: '/panel.html' }, risk: 'low' })
    expect(cleanConfirmSpec(spec)).toEqual(spec)
  })
})

describe('whether this window offers an Account\'s setup', () => {
  it('offers it for an installed Account that declares a panel, with the number of accounts it lists', async () => {
    expect(await setupAccounts(deps(rows()).value, ID)).toBe(3)
  })

  it('offers it beside a sibling that reads through an official code only where the build carries the origin', async () => {
    const reader: Integration = { type: 'crypto', id: 'c', name: 'C', codes: ['XMR_0_1'], uses: [{ code: 'ETH_NET_0_1_READONLY', why: 'Read.' }] } as Integration
    const entries = seeded(installed(account(), 'account'), installed(reader, 'XMR_0_1'))
    expect(await setupAccounts(deps(entries, { carried: true }).value, ID)).toBe(3)
    expect(await setupAccounts(deps(entries, { carried: false }).value, ID)).toBeNull()
    expect(await setupAccounts(deps(entries).value, ID)).toBeNull()
  })

  it('offers nothing for an id that is not an installed Account, one with no panel, or one whose origin holds a node or a code', async () => {
    expect(await setupAccounts(deps(rows()).value, 'builtin:orivon-mnemonic')).toBeNull()
    const { panel: _none, ...plain } = account()
    expect(await setupAccounts(deps(rows(plain as Integration)).value, ID)).toBeNull()
    expect(await setupAccounts(deps(rows(account(), nodeDeclaration('node', ['BTC_NET_0_1']))).value, ID)).toBeNull()
    const crypto: Integration = { ...cryptoDeclaration('ledger'), panel: 'panel.html' } as Integration
    expect(await setupAccounts(deps(seeded(installed(crypto, 'XMR_0_1')), { grant: grantFor(crypto, ORIGIN, { bundleHash: HASH }) }).value, ID)).toBeNull()
  })

  it('offers it in a private window only for an Account the person allowed there', async () => {
    const entries = rows()
    expect(await setupAccounts(deps(entries, { privateSession: true }).value, ID)).toBeNull()
    const allowed = entries.map((row) => ({ ...row, privateWindows: true }))
    expect(await setupAccounts(deps(allowed, { privateSession: true }).value, ID)).toBe(3)
  })
})

describe('opening a setup', () => {
  const tab = (): object => ({})

  it('asks the sheet for the Account\'s setup over the tab, once, until the sheet has ended', () => {
    const { value, asked, settle } = deps(rows())
    const here = tab()
    expect(openAccountSetup(value, here, ID)).toEqual({ ok: true })
    expect(openAccountSetup(value, here, ID)).toEqual({ ok: true })
    expect(asked).toHaveLength(1)
    expect(asked[0]?.setup).toBe(true)
    expect(settle).toHaveLength(1)
  })

  it('lets the page read the Accounts again, and asks again, once the sheet has ended', async () => {
    const { value, asked, settle, finished, ended } = deps(rows())
    const here = tab()
    openAccountSetup(value, here, ID)
    settle[0]?.()
    await new Promise((resolve) => { setTimeout(resolve, 0) })
    expect(finished).toHaveBeenCalledTimes(1)
    expect(ended).toHaveBeenCalledTimes(1)
    openAccountSetup(value, here, ID)
    expect(asked).toHaveLength(2)
  })

  it('asks over each tab on its own', () => {
    const { value, asked } = deps(rows())
    openAccountSetup(value, {}, ID)
    openAccountSetup(value, {}, ID)
    expect(asked).toHaveLength(2)
  })

  it('refuses an Account whose origin holds a node, a private window that did not allow it, and a caller that is no page, and asks the sheet nothing', () => {
    const node = deps(rows(account(), nodeDeclaration('node', ['BTC_NET_0_1'])))
    expect(openAccountSetup(node.value, tab(), ID)).toEqual({ ok: false, reason: 'unavailable' })
    const privateWindow = deps(rows(), { privateSession: true })
    expect(openAccountSetup(privateWindow.value, tab(), ID)).toEqual({ ok: false, reason: 'unavailable' })
    const plain = deps(rows())
    for (const contents of [null, undefined, 'tab']) expect(openAccountSetup(plain.value, contents, ID)).toEqual({ ok: false, reason: 'unavailable' })
    expect([node.asked, privateWindow.asked, plain.asked].flat()).toEqual([])
  })

  it('keys the Account by the registry id the page names, so another Account of the origin is not opened by it', () => {
    const other = integrationPrincipal(ORIGIN, 'second') ?? ''
    expect(other).not.toBe('')
    const { value, asked } = deps(rows())
    expect(openAccountSetup(value, tab(), `${ORIGIN}#second`)).toEqual({ ok: false, reason: 'unavailable' })
    expect(asked).toEqual([])
  })
})
