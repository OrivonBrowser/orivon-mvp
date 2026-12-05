import { describe, expect, it } from 'vitest'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { describeBuiltins } from '../../integrations/builtins/index.js'
import { ENS_ID, ENS_NAME } from '../../integrations/builtins/name-resolution.js'
import { GNOSIS_LIGHT_CLIENT_ID, GNOSIS_LIGHT_CLIENT_NAME, HELIOS_ID, HELIOS_NAME } from '../../integrations/builtins/network-nodes.js'
import { createPasswordsProvider } from '../../passwords/passwords-provider.js'
import { createWalletProviders } from '../../wallet/code-providers.js'
import { BUILTIN_ROW_PROVIDERS } from '../builtin-providers/builtin-connection.js'
import { createEthNetProvider } from '../builtin-providers/eth-net.js'
import { createGnosisNetProvider } from '../builtin-providers/gnosis-net.js'
import { IPFS_PROVIDER_ID, createIpfsProvider } from '../builtin-providers/ipfs.js'
import { createEnsNamesProvider } from '../builtin-providers/names.js'
import { createSwarmProvider } from '../builtin-providers/swarm.js'
import type { CodeProvider } from '../standard-router.js'

/** Every provider the browser ships for a row of the registry. None is called: only the name each one gives itself is read. */
function shippedProviders (): readonly CodeProvider[] {
  const unused = {} as never
  return [
    createEthNetProvider(unused, unused),
    createGnosisNetProvider(unused, unused),
    createEnsNamesProvider(unused, unused),
    createIpfsProvider(unused, unused),
    createSwarmProvider(unused, unused),
    createPasswordsProvider({ env: unused, accounts: async () => [] }),
    ...createWalletProviders({ flow: { decode: unused } } as never)
  ]
}

const rows = describeBuiltins({ modules: OFFICIAL_MODULES })

/** The providers the browser ships that answer for no row of the build's own: the IPFS node is an installed integration's page, so its row is the installed one and core holds none. */
const WITHOUT_A_BUILTIN_ROW: readonly string[] = [IPFS_PROVIDER_ID]

describe('the name of a built-in row and of the provider that answers for it', () => {
  it('is one name: the row the person reads is the provider a question names', () => {
    const providers = shippedProviders()
    const bound = Object.entries(BUILTIN_ROW_PROVIDERS)
    expect(bound.length).toBeGreaterThan(0)
    for (const [rowId, providerId] of bound) {
      const row = rows.find((candidate) => candidate.id === rowId)
      const provider = providers.find((candidate) => candidate.id === providerId)
      expect(row, `the row ${rowId}`).toBeDefined()
      expect(provider, `the provider ${providerId}`).toBeDefined()
      expect(row?.name, `the name of ${rowId}`).toBe(provider?.name)
    }
  })

  it('binds every provider the browser ships for a row, or names it as answering for an installed one, so a new one cannot skip the check above', () => {
    expect(shippedProviders().map((provider) => provider.id).sort()).toEqual([...Object.values(BUILTIN_ROW_PROVIDERS), ...WITHOUT_A_BUILTIN_ROW].sort())
  })

  it('names as answering for an installed row no provider the build binds to a row of its own', () => {
    for (const providerId of WITHOUT_A_BUILTIN_ROW) expect(Object.values(BUILTIN_ROW_PROVIDERS), providerId).not.toContain(providerId)
  })

  it('calls the Ethereum light client Helios, Gnosis Chain\'s by its own constant, and the ENS resolver by the constant both of its sides read', () => {
    expect(rows.find((row) => row.id === HELIOS_ID)?.name).toBe('Helios')
    expect(createEthNetProvider({} as never, {} as never).name).toBe(HELIOS_NAME)
    expect(rows.find((row) => row.id === GNOSIS_LIGHT_CLIENT_ID)?.name).toBe(GNOSIS_LIGHT_CLIENT_NAME)
    expect(createGnosisNetProvider({} as never, {} as never).name).toBe(GNOSIS_LIGHT_CLIENT_NAME)
    expect(rows.find((row) => row.id === ENS_ID)?.name).toBe(ENS_NAME)
  })
})
