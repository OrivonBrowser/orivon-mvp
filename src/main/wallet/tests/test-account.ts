// The Account a core test signs with: the wallet package's own provider over an in-memory store, holding one account whose phrase is a published test vector, wrapped
// to the shape the registry calls an Account in. Every key and signature is the one a person's Account makes, so a test of the sheet, the checks and the connections reads
// real answers. Not a stand-in for a real Account's host: no `secrets`, no storage, nothing sealed.
import { AccountSigner } from '../../../packages/wallet/account/signer.js'
import type { AccountProvider, AccountSummary } from '../../../wallet/account.js'
import { ACCOUNT_DECLARATION, ACCOUNT_DESCRIPTORS } from '../../../packages/wallet/integration/declaration.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import type { IntegrationsService } from '../../integrations/integrations-service.js'
import { rig } from '../../../packages/wallet/tests/harness.js'

/** The registry id of the Account the fixtures hold. */
export const FIXTURE_ACCOUNT_ID = 'https://accounts.example#account'
/** Installs the Account the fixtures hold as any installed Account is: a row of the registry with the wallet package's declaration. */
export function installFixtureAccount (integrations: Pick<IntegrationsService, 'install'>): void {
  const done = integrations.install({ builtIn: false, origin: 'https://accounts.example', declaration: ACCOUNT_DECLARATION, declarationHash: declarationHashOf(ACCOUNT_DECLARATION), key: 'account', installedAt: 1 })
  if (!done.ok) throw new Error(`the fixture Account was not installed: ${done.reason}`)
}

/** What reached the signer, as the kind of request and its fields, in order. */
export type SignedJob = { readonly kind: 'sign', readonly ownIndexes?: readonly number[] } | { readonly kind: 'get-key' } | { readonly kind: 'nip44' }

export function fixtureAccount (phrase: string, label = 'Main account'): { readonly account: AccountProvider, readonly accountId: string, readonly jobs: SignedJob[], readonly add: (phrase: string, label: string) => string } {
  const made = rig()
  const accountId = made.provider.keepInMemory(phrase, label)
  if (accountId === null) throw new Error('the fixture phrase is not a phrase')
  const jobs: SignedJob[] = []
  const signer: AccountSigner = made.signer
  const sign = signer.sign.bind(signer)
  signer.sign = async (id, request) => { jobs.push({ kind: 'sign', ...(request.ownIndexes === undefined || request.ownIndexes.length === 0 ? {} : { ownIndexes: request.ownIndexes }) }); return await sign(id, request) }
  const cipher = signer.cipher.bind(signer)
  signer.cipher = (id, path, request) => { jobs.push({ kind: 'nip44' }); return cipher(id, path, request) }
  const call = async (name: string, ...args: unknown[]): Promise<any> => await (made.provider.implementation[name] as (...all: unknown[]) => Promise<unknown>)({}, ...args)
  const account: AccountProvider = {
    accountTypes: async () => await call('accountTypes'),
    accountList: async () => ((await call('accountList')) as AccountSummary[]).map((each) => ({ ...each, providerOrigin: 'builtin' })),
    getAccountDescriptor: async (id) => id === accountId ? ACCOUNT_DESCRIPTORS : [],
    accountGetKey: async (id, request) => await call('accountGetKey', id, request),
    accountOperate: async (id, request) => await call('accountOperate', id, request),
    accountCipher: async (id, request) => await call('accountCipher', id, request),
    removeAccount: async () => ({ ok: false, reason: 'not-removable' })
  }
  const add = (more: string, name: string): string => {
    const id = made.provider.keepInMemory(more, name)
    if (id === null) throw new Error('the fixture phrase is not a phrase')
    return id
  }
  return { account, accountId, jobs, add }
}
