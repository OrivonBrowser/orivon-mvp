import { describe, expect, it } from 'vitest'
import { OFFICIAL_MODULES } from '../official/index.js'
import { validateModule } from '../validate-module.js'
import { moduleJson } from './module-fixture.js'

type Json = Record<string, any>

function read (sends: unknown): ReturnType<typeof validateModule> {
  const module = moduleJson() as Json
  module.functions.broadcastTransaction.args = [{ name: 'url', type: { kind: 'string', maxLength: 10 } }, { name: 'count', type: { kind: 'integer', min: 0, max: 1 } }]
  module.behaviour.vectors = []
  module.functions.broadcastTransaction.sends = sends
  return validateModule(module)
}

const errorsOf = (sends: unknown): string => {
  const result = read(sends)
  return result.ok ? '' : result.errors.join('\n')
}

describe('a function\'s sends', () => {
  it('names the text argument that holds the address and who receives it', () => {
    expect(errorsOf({ address: 'url', to: 'the website' })).not.toContain('.sends')
    expect(errorsOf({ address: 'url', path: 'url', scheme: 'ipfs', to: 'the IPFS network' })).not.toContain('.sends')
  })

  it.each([
    ['an address that is no argument', { address: 'cid', to: 'x' }, 'sends.address'],
    ['an address that is no text', { address: 'count', to: 'x' }, 'sends.address'],
    ['a path that is no argument', { address: 'url', path: 'sub', to: 'x' }, 'sends.path'],
    ['a scheme that is no scheme', { address: 'url', scheme: 'IPFS://', to: 'x' }, 'sends.scheme'],
    ['nobody to receive it', { address: 'url' }, 'sends'],
    ['a member it does not know', { address: 'url', to: 'x', also: 1 }, 'sends']
  ])('refuses %s', (_what, sends, named) => {
    expect(errorsOf(sends)).toContain(`functions.broadcastTransaction.${named}`)
  })

  it('is stated by every official function that reads an address, and each such module still validates', () => {
    const stated: string[] = []
    for (const module of Object.values(OFFICIAL_MODULES)) {
      expect(validateModule(module).ok, module.code).toBe(true)
      for (const [name, fn] of Object.entries(module.functions)) if (fn.sends !== undefined) stated.push(`${module.code}.${name}`)
    }
    expect(stated.sort()).toEqual([
      'DATA_GATHERING_0_1.fetch',
      'IPFS_0_1.get', 'IPFS_0_1.stat', 'IPFS_0_2.get', 'IPFS_0_2.stat', 'IPFS_0_3.block', 'IPFS_0_3.get', 'IPFS_0_3.nameGet', 'IPFS_0_3.nameRecord', 'IPFS_0_3.providers', 'IPFS_0_3.resolve', 'IPFS_0_3.stat',
      'NAMES_0_1.resolve', 'NAMES_0_2.resolve', 'NAMES_0_3.resolve', 'NAMES_OWNER_0_1.owner', 'NAMES_PAY_0_1.payTo',
      'SWARM_0_1.get', 'SWARM_0_2.get', 'SWARM_0_3.feedGet', 'SWARM_0_3.get', 'SWARM_0_4.feedGet', 'SWARM_0_4.get', 'WEB_FETCH_0_1.fetchText'
    ])
  })
})
