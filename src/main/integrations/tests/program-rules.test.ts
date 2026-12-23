// A declaration that runs a program provides only AI models, by Orivon's own codes, and the install question says which program and file the person is allowing.
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { plannedUses } from '../planned-uses.js'
import { capabilityGrantId, grantsOf } from '../planned-grants.js'
import { installReachRefusals } from '../reach-checks.js'
import { nativeWords } from '../program-words.js'
import { standardsWith } from './plan-support.js'

const { profiles: _, ...base } = moduleJson()
const moduleOf = (code: string, nodeKind: string): StandardModule => ({ ...base, code, kind: 'network-node', nodeKind } as unknown as StandardModule)
const standards = standardsWith([moduleOf('CHAT_0_1@bisq.eth', 'model'), moduleOf('CHAIN_0_1@bisq.eth', 'chain')])

const node = (codes: string[], programs = 1): Integration => ({
  type: 'network-node',
  id: 'n',
  name: 'N',
  codes,
  entry: 'index.html',
  capabilities: { native: { programs: Array.from({ length: programs }, (_unused, at) => ({ name: at === 0 ? 'claude-code' : 'other', title: at === 0 ? 'Claude Code' : 'Other', file: at === 0 ? 'claude' : 'other', commands: { run: ['--version'] } })) } }
}) as Integration

const refusalsOf = (declaration: Integration): string[] => installReachRefusals(declaration, plannedUses(declaration, standards), standards.view).map((refusal) => refusal.code)

describe('the codes of a declaration that runs a program', () => {
  it('are all Orivon\'s own code of an AI model', () => {
    expect(refusalsOf(node(['LLM_0_1']))).toEqual([])
    expect(refusalsOf(node(['IPFS_0_1']))).toContain('not-a-model')
    expect(refusalsOf(node(['LLM_0_1', 'IPFS_0_1']))).toContain('not-a-model')
  })

  it('are never a code of the integration\'s own that calls itself a model, alone or beside Orivon\'s', () => {
    expect(refusalsOf(node(['CHAT_0_1@bisq.eth']))).toContain('not-a-model')
    expect(refusalsOf(node(['LLM_0_1', 'CHAT_0_1@bisq.eth']))).toContain('not-a-model')
    expect(refusalsOf(node(['CHAIN_0_1@bisq.eth']))).toContain('not-a-model')
    // One the site defines in the same step cannot be Orivon's either, so it is refused before anything of the site is read.
    expect(refusalsOf(node(['UNKNOWN_0_1@bisq.eth']))).toContain('not-a-model')
  })
})

describe('the install row of a program', () => {
  const rowOf = (declaration: Integration): ReturnType<typeof grantsOf>[number] | undefined => grantsOf(declaration, standards).find((grant) => grant.id === capabilityGrantId('native.run'))

  it('names the program and the file, and is severe', () => {
    expect(rowOf(node(['LLM_0_1']))).toMatchObject({
      risk: 10,
      words: 'Run Claude Code, a program on this computer',
      detail: nativeWords(node(['LLM_0_1']).capabilities?.native?.programs ?? []).detail
    })
  })

  it('lists the command lines the declaration fixes', () => {
    expect(rowOf(node(['LLM_0_1']))?.detail?.split('\n').slice(1)).toEqual(["The integration's author wrote the commands it is started with:", 'claude --version'])
  })

  it('names each of two', () => {
    expect(rowOf(node(['LLM_0_1'], 2))).toMatchObject({ words: 'Run Claude Code and Other, programs on this computer' })
  })
})
