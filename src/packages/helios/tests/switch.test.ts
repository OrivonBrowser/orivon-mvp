// test:changed reads src/main/integrations/ src/main/standards/
import { describe, expect, it } from 'vitest'
import { providesOf } from '../../../integrations/dependency-graph.js'
import { BUILTIN_SOURCES } from '../../../main/integrations/builtins/index.js'
import { networkNodesSource } from '../../../main/integrations/builtins/network-nodes.js'
import { BUILTIN_PACKAGES, builtinPackageNamed } from '../../../main/integrations/builtins/packages.js'
import { createEthNetProvider } from '../../../main/standards/builtin-providers/eth-net.js'
import { PREINSTALLED_PACKETS } from '../../preinstalled.js'
import { HELIOS_DECLARATION } from '../integration/declaration.js'
import { HELIOS_PACKET } from '../main/index.js'

/** The codes and read-only profiles the browser's own light client rows answered before the package took them over: Ethereum's, the test networks' and Gnosis Chain's. */
const FORMERLY_ANSWERED = ['ETH_NET_0_1_READONLY', 'ETH_NET_0_1', 'SEPOLIA_NET_0_1_READONLY', 'SEPOLIA_NET_0_1', 'HOODI_NET_0_1_READONLY', 'HOODI_NET_0_1', 'GNOSIS_NET_0_1_READONLY', 'GNOSIS_NET_0_1']

describe('the Ethereum and Gnosis Chain light clients are a package', () => {
  it('is listed among the packets the build pre-installs', () => {
    expect(PREINSTALLED_PACKETS).toContain(HELIOS_PACKET)
  })

  it('is no built-in row: the browser registers no row for a light client, and describes none of an Ethereum or Gnosis Chain read code', () => {
    expect(BUILTIN_SOURCES).not.toContain(networkNodesSource)
    const provided = BUILTIN_SOURCES.flatMap((source) => source({ modules: [] }, []).flatMap((row) => row.provides ?? []))
    expect(provided.filter((code) => /^(?:ETH|SEPOLIA|HOODI|GNOSIS)_NET_/.test(code))).toEqual([])
  })

  it('has no card of its own among the built-in packages, and the web3:// row is its own package\'s, not the table\'s', () => {
    expect(builtinPackageNamed('orivon.ethereum')).toBeUndefined()
    expect(builtinPackageNamed('orivon.web3')).toBeUndefined()
    expect(BUILTIN_PACKAGES.flatMap((each) => each.rows)).not.toContain('builtin:helios')
    expect(BUILTIN_PACKAGES.flatMap((each) => each.rows)).not.toContain('builtin:gnosis-light-client')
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
