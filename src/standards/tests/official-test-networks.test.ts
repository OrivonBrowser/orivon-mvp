import { describe, expect, it } from 'vitest'
import { createOfficialRegistry, OFFICIAL_MODULES } from '../official/index.js'

const registry = createOfficialRegistry()
const byCode = (code: string) => OFFICIAL_MODULES.find((module) => module.code === code)
const NETWORKS = [['SEPOLIA_NET_0_1', 'Sepolia', 11155111], ['HOODI_NET_0_1', 'Hoodi', 560048]] as const

describe.each(NETWORKS)('%s', (code, name, chainId) => {
  const module = byCode(code)
  const ethNet = byCode('ETH_NET_0_1')

  it('is a chain node only the browser itself asks: a site is answered as for a code nothing defines', () => {
    expect(module).toMatchObject({ kind: 'network-node', nodeKind: 'chain', title: `${name} network`, waitWords: `your ${name} node`, browserOnly: true })
    expect(registry.isBrowserOnly(code)).toBe(true)
    for (const group of registry.groupsFor(code)) expect(registry.isBrowserOnly(code, group), group).toBe(true)
    expect(registry.isCoreAnswered(code)).toBe(false)
  })

  it('holds the functions, groups and risks of ETH_NET_0_1, in the words of the network', () => {
    expect(module?.functions).toEqual(ethNet?.functions)
    expect(module?.profiles).toEqual(ethNet?.profiles)
    for (const id of ['read', 'broadcast']) {
      expect(module?.groups[id], id).toMatchObject({ risk: ethNet?.groups[id]?.risk, section: ethNet?.groups[id]?.section })
      expect(module?.groups[id]?.words, id).toMatch(new RegExp(name))
    }
    expect(JSON.stringify(module)).not.toMatch(/Ethereum/)
  })

  it(`says its chain id, ${chainId}, as the one live vector of chainId`, () => {
    expect(module?.behaviour.vectors.find((entry) => entry.fn === 'chainId')).toEqual({ fn: 'chainId', args: [], expect: { kind: 'equals', value: chainId }, live: true })
    expect(module?.behaviour.text).toContain(`chainId answers ${chainId}`)
  })

  it('answers a call with exactly one of data, revert and offchainLookup, as ETH_NET_0_1 does', () => {
    expect(registry.checkResult(code, 'call', { data: new Uint8Array(1), revert: null, offchainLookup: null }).ok).toBe(true)
    expect(registry.checkResult(code, 'call', { data: null, revert: new Uint8Array(1), offchainLookup: null }).ok).toBe(true)
  })
})
