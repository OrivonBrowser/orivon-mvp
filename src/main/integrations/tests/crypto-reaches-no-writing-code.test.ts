// A Crypto prepares the request an Account signs, reads it for the sheet and sees the signature that comes back. It signs nothing and holds no key, so what it can put on a network of a chain is what
// the person signed: the broadcast of a chain's own node code is allowed to it as a use it can do without, which the install question draws as a row of its own and the person can turn off. Every other
// way out stays shut. A way out of its own (`net`, `fetch`, `web`) is refused when the manifest is read (`loader/manifest/integration-capabilities.ts`, tested beside it). This reads Orivon's own
// definitions for the codes: whichever code writes, a Crypto is refused it at install, or it is the broadcast of a chain and optional, or the code's writes are the browser's alone and the router
// answers every other caller `denied`.
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { checkDeclaration } from '../install-plan.js'
import type { DeclarationContext } from '../install-plan.js'
import { judgeUses } from '../left-off-uses.js'
import { plannedUses } from '../planned-uses.js'
import { installReachRefusals } from '../reach-checks.js'
import { OFFICIAL_FUNCTION_REACH } from '../reach-tables.js'
import { standardsWith, withUses } from './plan-support.js'
import { ORIGIN } from './support.js'

const INSTALLED: DeclarationContext = { origin: ORIGIN, entries: [], standards: standardsWith(), revocationFor: () => undefined }
const RUNNING: DeclarationContext = { ...INSTALLED, skipRunnableGate: true, onTheFly: true }
const view = createStandardRegistry(OFFICIAL_MODULES).asView()

const crypto = (...uses: Array<string | { code: string, optional?: boolean }>): Integration => withUses<Integration>({ type: 'crypto', id: 'coin', name: 'Coin', codes: ['BTC_0_1'], entry: 'crypto.html' }, ...uses)
const codesOf = (declaration: Integration, context = INSTALLED): readonly string[] => checkDeclaration(declaration, context).filter((refusal) => refusal.code !== 'not-runnable').map((refusal) => refusal.code)

const WRITES = Object.entries(OFFICIAL_FUNCTION_REACH).filter(([, reach]) => reach === 'writes').map(([name]) => ({ code: name.slice(0, name.indexOf('.')), fn: name.slice(name.indexOf('.') + 1) }))
/** The codes of Orivon's own that have a function that writes: the broadcast of a transaction, a series or plan the wallet sends, an upload, a publish. */
const WRITING = [...new Set(WRITES.map((write) => write.code))]
/** The codes of a chain's nodes: the one place a Crypto may send what the person signed. */
const CHAINS = ['BTC_NET_0_1', 'ETH_NET_0_1', 'GNOSIS_NET_0_1', 'HOODI_NET_0_1', 'SEPOLIA_NET_0_1']
/** Whether every function of `code` that writes is in a group only the browser asks. */
const browsersAlone = (code: string): boolean => WRITES.filter((write) => write.code === code).every((write) => view.isBrowserOnly(code, view.lookup(code)?.functions[write.fn]?.group ?? ''))

describe('the codes that write', () => {
  it('include the broadcast of a transaction on each chain a Crypto prepares for', () => {
    expect(WRITING).toEqual(expect.arrayContaining(['BTC_NET_0_1', 'ETH_NET_0_1']))
    expect(OFFICIAL_FUNCTION_REACH['BTC_NET_0_1.broadcastTransaction']).toBe('writes')
    expect(OFFICIAL_FUNCTION_REACH['ETH_NET_0_1.sendRawTransaction']).toBe('writes')
  })

  it('are classified in the one table the refusal reads: every one has a definition and a group the browser holds', () => {
    for (const { code, fn } of WRITES) expect(view.lookup(code)?.functions[fn]?.group, `${code}.${fn}`).toBeDefined()
  })
})

describe.each(WRITING)('a Crypto that uses %s', (code) => {
  it('is refused it at install, unless its writes are the browser\'s alone', () => {
    expect(codesOf(crypto(code)).includes('sends-out') || browsersAlone(code)).toBe(true)
  })

  it('is refused it as well when a site runs it for itself', () => {
    expect(codesOf(crypto(code), RUNNING).includes('sends-out') || browsersAlone(code)).toBe(true)
  })

  it('is refused it as an optional use too, but for the broadcast of a chain', () => {
    for (const context of [INSTALLED, RUNNING]) {
      const refused = codesOf(crypto({ code, optional: true }), context).includes('sends-out')
      expect(CHAINS.includes(code) ? !refused : refused || browsersAlone(code)).toBe(true)
    }
  })
})

describe('what a Crypto may use of a chain', () => {
  it('is the profile that only reads', () => {
    expect(codesOf(crypto('BTC_NET_0_1_READONLY', 'ETH_NET_0_1_READONLY', 'BTC_PRICE_0_1'))).toEqual([])
  })

  it('is the broadcast as a use it can do without, on each chain, whoever made the Crypto', () => {
    const uses = CHAINS.map((code) => ({ code, optional: true }))
    expect(codesOf(crypto(...uses))).toEqual([])
    const declaration = crypto('BTC_NET_0_1_READONLY', ...uses)
    const planned = plannedUses(declaration, INSTALLED.standards)
    expect(judgeUses(declaration, planned, (considered) => installReachRefusals(declaration, considered, view))).toEqual({ uses: planned, leftOff: [], refusals: [] })
  })

  it('never includes a broadcast it cannot do without: those of Bitcoin and of Ethereum are refused in words that name them', () => {
    const words = (code: string): string[] => checkDeclaration(crypto(code), INSTALLED).filter((refusal) => refusal.code === 'sends-out').map((refusal) => refusal.words)
    expect(words('BTC_NET_0_1')).toEqual(['A crypto cannot use BTC_NET_0_1, which can send data out through Bitcoin (broadcast).'])
    expect(words('ETH_NET_0_1')).toEqual([expect.stringContaining('Ethereum (broadcast)')])
  })

  it('is drawn at install in a row of its own that says it, which the person can turn off', () => {
    const declaration = crypto({ code: 'BTC_NET_0_1', optional: true })
    const row = plannedUses(declaration, INSTALLED.standards)[0]
    expect(row?.optional).toBe(true)
    expect(row?.flags).toEqual(['Can send data out through Bitcoin (broadcast)'])
  })
})

describe('an Account and an address list', () => {
  it.each([
    ['an Account', { type: 'account', id: 'a', name: 'A', descriptors: [] }],
    ['an address list', { type: 'address-list', id: 'l', name: 'L', codes: ['BTC_0_1'] }]
  ])('%s is refused the broadcast of a chain, optional or not', (_who, declaration) => {
    for (const optional of [true, false]) {
      expect(codesOf(withUses(declaration as unknown as Integration, { code: 'BTC_NET_0_1', optional }))).toContain('sends-out')
    }
  })
})
