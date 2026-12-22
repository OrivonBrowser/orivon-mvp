// A declaration that runs a program provides only AI models, and the install question says which program and file the person is allowing.
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { plannedUses } from '../planned-uses.js'
import { capabilityGrantId, grantsOf } from '../planned-grants.js'
import { installReachRefusals, programRefusals } from '../reach-checks.js'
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
  capabilities: { native: { programs: Array.from({ length: programs }, (_unused, at) => ({ name: at === 0 ? 'claude-code' : 'other', title: at === 0 ? 'Claude Code' : 'Other', file: at === 0 ? 'claude' : 'other', commands: { run: [] } })) } }
}) as Integration

const refusalsOf = (declaration: Integration): string[] => installReachRefusals(declaration, plannedUses(declaration, standards), standards.view).map((refusal) => refusal.code)

describe('the codes of a declaration that runs a program', () => {
  it('are all an AI model\'s', () => {
    expect(refusalsOf(node(['CHAT_0_1@bisq.eth']))).toEqual([])
    expect(refusalsOf(node(['CHAT_0_1@bisq.eth', 'CHAIN_0_1@bisq.eth']))).toContain('program-not-model')
    expect(refusalsOf(node(['CHAIN_0_1@bisq.eth']))).toContain('program-not-model')
    // A code the site may define in the same step is judged once its standard is read, where a code still unknown is refused.
    expect(refusalsOf(node(['UNKNOWN_0_1@bisq.eth']))).not.toContain('program-not-model')
    expect(programRefusals(node(['UNKNOWN_0_1@bisq.eth']), standards.view, true).map((each) => each.refusal.code)).toEqual(['program-not-model'])
  })
})

describe('the install row of a program', () => {
  const rowOf = (declaration: Integration): ReturnType<typeof grantsOf>[number] | undefined => grantsOf(declaration, standards).find((grant) => grant.id === capabilityGrantId('native.run'))

  it('names the program and the file, and is severe', () => {
    expect(rowOf(node(['CHAT_0_1@bisq.eth']))).toMatchObject({
      risk: 10,
      words: 'Run Claude Code, a program on this computer',
      detail: 'It runs as you, with everything you can open. Orivon starts only a file named claude that is yours.'
    })
  })

  it('names each of two', () => {
    expect(rowOf(node(['CHAT_0_1@bisq.eth'], 2))).toMatchObject({ words: 'Run Claude Code and Other, programs on this computer' })
  })
})
