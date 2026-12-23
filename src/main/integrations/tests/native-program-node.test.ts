// A program runs for an AI model only: a network node that declares `native` is refused unless every code it provides is Orivon's own code of a model.
import { describe, expect, it } from 'vitest'
import type { Integration, StandardCode } from '../../../contracts/index.js'
import { checkDeclaration } from '../install-plan.js'
import { capabilityGrantId, capabilityRowsOf } from '../planned-grants.js'
import { nativeWords } from '../program-words.js'
import { standardsWith } from './plan-support.js'

const node = (codes: readonly string[], native = true): Integration => ({
  type: 'network-node',
  id: 'node',
  name: 'Node',
  hosting: 'page',
  entry: 'node.html',
  codes: codes as readonly StandardCode[],
  ...(native ? { capabilities: { native: { programs: [{ name: 'tool', title: 'Tool', file: 'tool', commands: { run: [] } }] } } } : {})
})

const refusals = (declaration: Integration): readonly string[] =>
  checkDeclaration(declaration, { origin: 'https://node.eth', entries: [], standards: standardsWith([]), revocationFor: () => undefined, skipRunnableGate: true }).map((refusal) => refusal.code)

describe('a node that runs a program', () => {
  it('is accepted when every code it provides is Orivon\'s code of an AI model', () => {
    expect(refusals(node(['LLM_0_1']))).toEqual([])
  })

  it.each([['another kind of node', ['IPFS_0_1']], ['a model beside another', ['LLM_0_1', 'IPFS_0_1']], ['a code nobody defines', ['NOPE_0_1']], ['a code of its own that it says is a model\'s', ['CHAT_0_1@node.eth']]])('is refused for %s', (_what, codes) => {
    expect(refusals(node(codes))).toContain('not-a-model')
  })

  it('leaves a node that runs no program alone', () => {
    expect(refusals(node(['IPFS_0_1'], false))).not.toContain('not-a-model')
  })
})

describe('the install row of a program', () => {
  it('names the program and its file, at the top of the risk scale', () => {
    expect(capabilityRowsOf(node(['LLM_0_1']))).toEqual([{
      id: capabilityGrantId('native.run'),
      risk: 10,
      words: 'Run Tool, a program on this computer',
      detail: nativeWords([{ name: 'tool', title: 'Tool', file: 'tool', commands: { run: [] } }]).detail,
      optional: false,
      own: true,
      capability: 'native.run'
    }])
  })
})
