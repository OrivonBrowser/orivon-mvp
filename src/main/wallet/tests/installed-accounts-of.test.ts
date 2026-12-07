import { describe, expect, it, vi } from 'vitest'
import type { AccountDescriptor, AccountIntegration } from '../../../contracts/index.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { SubsystemContext } from '../../registry.js'
import { accountName } from '../address-views.js'
import { installedAccountsOf } from '../installed-accounts.js'

// The keys an Account answered are held on disk by the real pins; this file asks for neither.
vi.mock('../account-key-pins.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../account-key-pins.js')>()
  return { ...real, accountKeyPinsOf: () => real.createAccountKeyPins({ log: () => {} }) }
})

const CARRIED = 'https://wallet.orivon.eth'
const descriptors: readonly AccountDescriptor[] = [{ algorithm: { mode: 'hd-wallet', scheme: 'secp256k1-ecdsa', capabilities: ['sign'] }, key: { keyList: ['m/9\'/0\'/0\'/{*}'], held: 'here' }, context: { maxPayloadSize: 1024 } }]
const declaration: AccountIntegration = { type: 'account', id: 'account', name: 'account', descriptors }
const row = { id: `${CARRIED}#account`, principal: `integration:${CARRIED}#account`, type: 'account', key: 'account', origin: CARRIED, builtIn: false, name: 'account', scope: 'browser', state: 'on', order: 0, declaration, declarationHash: 'hash', installedAt: 1 } as IntegrationEntry
const listed = [{ id: 'one', type: 'test', label: 'Main account', createdAt: 5, backedUp: true, state: 'ready' }]

/** The context of a build whose own list pairs `CARRIED` with a package it carries, and whose Account at `CARRIED` calls its account `Main account`. */
const ctx = {
  standards: { router: { callInternal: async (_caller: string, _code: string, fn: string) => fn === 'accountList' ? listed : undefined } },
  integrations: { entries: () => [row], revocationOf: () => undefined },
  integrationInstall: { packageNames: { of: () => ({ name: 'orivon.wallet' }), paired: () => true } }
} as unknown as SubsystemContext

describe('the Accounts the person installed, as the wallet makes them', () => {
  it('names the Account of a package the build carries as it names any Account added: a label of its own, never the browser\'s, and where it comes from', async () => {
    const [source] = installedAccountsOf(ctx).sources()
    const accounts = await source?.provider.accountList()
    expect(accounts).toEqual([{ id: 'one', providerOrigin: CARRIED, type: 'test', label: 'Account', createdAt: 5, backedUp: true, state: 'ready' }])
    expect(accountName(accounts?.[0] ?? { label: '', providerOrigin: '' })).toBe('Account from wallet.orivon.eth')
  })
})
