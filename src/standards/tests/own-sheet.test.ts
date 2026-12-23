// Which calls that sign or pay the browser's own wallet or payment sheet asks about, and that an AI agent is asked about every other one in every mode.
import { describe, expect, it } from 'vitest'
import { AGENT_MODES } from '../../contracts/index.js'
import { callVerdict } from '../agent-modes.js'
import { callViewOf } from '../call-view.js'
import { requiresCallConfirmation } from '../floors.js'
import type { StandardModule } from '../module-format.js'
import { OFFICIAL_MODULES } from '../official/index.js'
import { hasOwnSheet } from '../own-sheet.js'
import { createStandardRegistry } from '../registry.js'
import { moduleJson } from './module-fixture.js'

/** A module of a third party with one function, in `section` and with `effect`. */
function foreign (code: string, kind: StandardModule['kind'], section: string, effect: string): StandardModule {
  const { profiles: _, ...base } = moduleJson()
  return { ...base, code, kind, groups: { main: { ...base.groups.read, words: 'Use it', section } }, functions: { act: { ...base.functions.getBlockHeight, group: 'main', effect } }, behaviour: { text: 'act answers.', vectors: [] } } as unknown as StandardModule
}

const FOREIGN = [
  foreign('PAY_0_1@evil.example', 'network-node', 'payments', 'none'),
  foreign('SIGN_0_1@evil.example', 'network-node', 'account', 'account'),
  foreign('WRITE_0_1@evil.example', 'network-node', 'write', 'account'),
  foreign('ETH_0_1@evil.example', 'crypto', 'account', 'account')
]
const registry = createStandardRegistry([...OFFICIAL_MODULES, ...FOREIGN])

/** Every function that pays, signs or reaches an Account, with whether a sheet of the browser's own asks about it. */
const paysOrSigns = registry.list().flatMap((module) => Object.entries(module.functions).flatMap(([fn, spec]) => {
  const section = module.groups[spec.group]?.section
  return section !== undefined && requiresCallConfirmation(section, spec.effect) ? [{ code: module.code, fn, own: hasOwnSheet(module, spec.group) }] : []
}))

describe('the sheet of the browser\'s own wallet and payments', () => {
  it('asks about the coins the wallet answers and what the core answers itself, and about nothing else', () => {
    expect([...new Set(paysOrSigns.filter(({ own }) => own).map(({ code }) => code))].sort()).toEqual(['BTC_0_1', 'ETH_0_1', 'NOSTR_0_1', 'PAY_0_1'])
    expect(paysOrSigns.filter(({ own }) => !own).map(({ code, fn }) => `${code} ${fn}`)).toEqual(expect.arrayContaining(['NAMES_0_2 setRecord', 'ETHFS_0_1 uploadFile', ...FOREIGN.map(({ code }) => `${code} act`)]))
  })

  it('leaves no payment and no signature of an AI agent without a question: the sheet of its own, or the agent\'s confirmation in every mode but Plan, which refuses it', () => {
    expect(paysOrSigns.length).toBeGreaterThan(10)
    for (const { code, fn, own } of paysOrSigns) {
      const view = callViewOf(registry, code, fn)
      expect(view?.floor, `${code} ${fn}`).toBe(own ? 'own-sheet' : 'each-call')
      if (view === null || own) continue
      expect(AGENT_MODES.map((mode) => callVerdict(mode, view.floor, view.effect)), `${code} ${fn}`).toEqual(['ask', 'ask', 'refuse', 'ask'])
    }
  })
})
