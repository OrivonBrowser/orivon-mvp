// test:changed reads src/main/integrations/ src/main/standards/
import { describe, expect, it } from 'vitest'
import { providesOf } from '../../../integrations/dependency-graph.js'
import { networkNodesSource } from '../../../main/integrations/builtins/network-nodes.js'
import { BUILTIN_PACKAGES, builtinPackageNamed } from '../../../main/integrations/builtins/packages.js'
import { createEthNetProvider } from '../../../main/standards/builtin-providers/eth-net.js'
import { PREINSTALLED_PACKETS } from '../../preinstalled.js'
import { HELIOS_DECLARATION } from '../integration/declaration.js'
import { HELIOS_PACKET } from '../main/index.js'

/** The codes and read-only profiles the browser's own light client row answered before the package took them over. */
const FORMERLY_ANSWERED = ['ETH_NET_0_1_READONLY', 'ETH_NET_0_1', 'SEPOLIA_NET_0_1_READONLY', 'SEPOLIA_NET_0_1', 'HOODI_NET_0_1_READONLY', 'HOODI_NET_0_1']

describe('the Ethereum light client is a package', () => {
  it('is listed among the packets the build pre-installs', () => {
    expect(PREINSTALLED_PACKETS).toContain(HELIOS_PACKET)
  })

  it('is no built-in row: no row of the browser provides an Ethereum read code', () => {
    const provided = networkNodesSource().flatMap((row) => row.provides ?? [])
    expect(provided.filter((code) => /^(?:ETH|SEPOLIA|HOODI)_NET_/.test(code))).toEqual([])
  })

  it('has no card of its own among the built-in packages, and the web3:// load row is filed under the package that holds web3://', () => {
    expect(builtinPackageNamed('orivon.ethereum')).toBeUndefined()
    expect(builtinPackageNamed('orivon.web3')?.rows).toEqual(['builtin:load-web3'])
    expect(BUILTIN_PACKAGES.flatMap((each) => each.rows)).not.toContain('builtin:helios')
  })

  it('answers, as an installed row of its declaration, every code the built-in row did (the read-only profile of each is the standard\'s own)', () => {
    expect([...providesOf(HELIOS_DECLARATION)].sort()).toEqual(FORMERLY_ANSWERED.filter((code) => !code.endsWith('_READONLY')).sort())
  })

  it('leaves the browser no provider of its own for these codes: only the test-build stand-in keeps the functions', () => {
    const stand = createEthNetProvider({ verifierEthRpc: async () => { throw new Error('not asked') } }, {} as never)
    expect(stand.id).not.toBe('builtin-ethereum')
    expect(stand.name).not.toMatch(/helios/i)
  })
})
