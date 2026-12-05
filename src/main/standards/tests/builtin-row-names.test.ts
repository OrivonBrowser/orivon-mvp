import { describe, expect, it } from 'vitest'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { describeBuiltins } from '../../integrations/builtins/index.js'
import { GNOSIS_LIGHT_CLIENT_ID, GNOSIS_LIGHT_CLIENT_NAME } from '../../integrations/builtins/network-nodes.js'
import { createPasswordsProvider } from '../../passwords/passwords-provider.js'
import { createWalletProviders } from '../../wallet/code-providers.js'
import { BUILTIN_ROW_PROVIDERS, WALLET_PROVIDER_BY_CODE } from '../builtin-providers/builtin-connection.js'
import { createGnosisNetProvider } from '../builtin-providers/gnosis-net.js'
import { createIpfsProvider, IPFS_PROVIDER_ID } from '../builtin-providers/ipfs.js'
import { createSwarmProvider, SWARM_PROVIDER_ID } from '../builtin-providers/swarm.js'
import type { CodeProvider } from '../standard-router.js'

/** Every provider the browser ships that answers for a row of the registry. None is called: only the name each one gives itself is read. */
function rowProviders (): readonly CodeProvider[] {
  const unused = {} as never
  return [
    createGnosisNetProvider(unused, unused),
    createPasswordsProvider({ env: unused, accounts: async () => [] })
  ]
}

/** Every provider the browser ships that answers for no row: the wallet's, for the active Crypto of a code, and the IPFS and Swarm providers, for the package's page. */
function otherProviders (): readonly CodeProvider[] {
  const unused = {} as never
  // The wallet's providers read the sheet's decoder when they are made.
  const walletDeps = { flow: { decode: () => undefined } } as never
  return [
    createIpfsProvider(unused, unused),
    createSwarmProvider(unused, unused),
    ...createWalletProviders(walletDeps)
  ]
}

const rows = describeBuiltins({ modules: OFFICIAL_MODULES })

/** The providers the browser ships that answer for no row of the build's own: the IPFS node is an installed integration's page, so its row is the installed one and core holds none. */
const WITHOUT_A_BUILTIN_ROW: readonly string[] = [IPFS_PROVIDER_ID]

describe('the name of a built-in row and of the provider that answers for it', () => {
  it('is one name: the row the person reads is the provider a question names', () => {
    const providers = rowProviders()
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

  it('binds every provider the browser ships for a row, so a new one cannot skip the check above', () => {
    expect(rowProviders().map((provider) => provider.id).sort()).toEqual(Object.values(BUILTIN_ROW_PROVIDERS).sort())
  })

  it('names as answering for an installed row no provider the build binds to a row of its own', () => {
    for (const providerId of WITHOUT_A_BUILTIN_ROW) expect(Object.values(BUILTIN_ROW_PROVIDERS), providerId).not.toContain(providerId)
  })

  it('names every provider that answers for no row too: the wallet\'s by the code it answers, the IPFS and Swarm ones by the rating they carry', () => {
    expect(otherProviders().map((provider) => provider.id).sort()).toEqual([...Object.values(WALLET_PROVIDER_BY_CODE), IPFS_PROVIDER_ID, SWARM_PROVIDER_ID].sort())
  })

  it('calls Gnosis Chain\'s light client by its own constant', () => {
    expect(rows.find((row) => row.id === GNOSIS_LIGHT_CLIENT_ID)?.name).toBe(GNOSIS_LIGHT_CLIENT_NAME)
    expect(createGnosisNetProvider({} as never, {} as never).name).toBe(GNOSIS_LIGHT_CLIENT_NAME)
  })
})
