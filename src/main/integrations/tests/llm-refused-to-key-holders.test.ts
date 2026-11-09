// A conversation with the person's AI model goes to a provider the person chose, and carries whatever the caller put in it. An integration that holds
// the person's keys or addresses (an Account, a Crypto, an Address list) is refused the code at install, whether it comes from a site's files or runs
// for its own site, and the type that is meant to use the model is not. This reads Orivon's own definition of the code, not a copy of it.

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

const KEY_HOLDERS: ReadonlyArray<readonly [string, Integration]> = [
  ['account', withUses({ type: 'account', id: 'acct', name: 'Account', descriptors: [] }, 'LLM_0_1')],
  ['crypto', withUses({ type: 'crypto', id: 'coin', name: 'Coin', codes: ['NOSTR_0_1'], entry: 'crypto.html' }, 'LLM_0_1')],
  ['address-list', withUses({ type: 'address-list', id: 'list', name: 'List', codes: ['ETH_0_1'], entry: 'list.html' }, 'LLM_0_1')]
]
const refusals = (declaration: Integration, context: DeclarationContext): readonly string[] =>
  checkDeclaration(declaration, context).filter((refusal) => refusal.code === 'sends-out').map((refusal) => refusal.words)

describe('LLM_0_1 is a code that sends out', () => {
  it('has a read that carries the conversation to a provider, the verdict the refusal reads', () => {
    expect(OFFICIAL_FUNCTION_REACH['LLM_0_1.respond']).toBe('sends')
    expect(createStandardRegistry(OFFICIAL_MODULES).asView().lookup('LLM_0_1')?.groups['respond']?.section).toBe('read')
  })
})

describe.each(KEY_HOLDERS)('an integration of type %s that declares LLM_0_1', (_type, declaration) => {
  it('is refused when it is installed, in words that name the model', () => {
    const words = refusals(declaration, INSTALLED)
    expect(words).toHaveLength(1)
    expect(words[0]).toMatch(/cannot use LLM_0_1, which can send what it sees out through your AI model\.$/)
  })

  it('is refused as well when a site runs it for itself', () => {
    expect(refusals(declaration, RUNNING)).toHaveLength(1)
  })

  it('is refused even when it asks for the code as optional', () => {
    const optional = { ...declaration, uses: [{ code: 'LLM_0_1', optional: true, why: 'Needed.' }] } as Integration
    expect(refusals(optional, INSTALLED)).toHaveLength(1)
  })
})

describe('the type that is meant to use the model', () => {
  it('is not refused the code by the rule about keys', () => {
    const agent = withUses({ type: 'ai-agent', id: 'helper', name: 'Helper', entry: 'agent.html', panel: 'panel.html' } as Integration, 'LLM_0_1')
    expect(refusals(agent, { ...INSTALLED, skipRunnableGate: true })).toEqual([])
  })
})
