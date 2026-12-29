// A Crypto prepares the request an Account signs, reads it for the sheet and sees the signature that comes back, and the browser checks what the Account signed against a
// payment only after that. So a Crypto that could put a transaction on a network itself, before the browser looked at it, would send what it prepared. It has two ways to: a code
// that writes (the broadcast of a transaction) and a way out of its own (`net`, `fetch`, `web`). The second is refused when the manifest is read (`loader/manifest/integration-capabilities.ts`,
// tested beside it). This reads Orivon's own definitions for the first: whichever code writes, a Crypto is refused it at install, or the code's writes are the browser's alone and the router
// answers every other caller `denied`.
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { checkDeclaration } from '../install-plan.js'
import type { DeclarationContext } from '../install-plan.js'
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

  it('is refused it as well when a site runs it for itself, and when it asks for it as optional', () => {
    expect(codesOf(crypto(code), RUNNING).includes('sends-out') || browsersAlone(code)).toBe(true)
    expect(codesOf(crypto({ code, optional: true })).includes('sends-out') || browsersAlone(code)).toBe(true)
  })
})

describe('what a Crypto may use of a chain', () => {
  it('is the profile that only reads', () => {
    expect(codesOf(crypto('BTC_NET_0_1_READONLY', 'ETH_NET_0_1_READONLY', 'BTC_PRICE_0_1'))).toEqual([])
  })

  it('never includes a code whose writes a site could ask: the broadcast of Bitcoin and of Ethereum are refused in words that name them', () => {
    const words = (code: string): string[] => checkDeclaration(crypto(code), INSTALLED).filter((refusal) => refusal.code === 'sends-out').map((refusal) => refusal.words)
    expect(words('BTC_NET_0_1')).toEqual(['A crypto cannot use BTC_NET_0_1, which can send data out through Bitcoin (broadcast).'])
    expect(words('ETH_NET_0_1')).toEqual([expect.stringContaining('Ethereum (broadcast)')])
  })
})
