// Makes the Account's door for a site's own integrations from the parts of the browser it stands on: the wallet's Accounts and sign flow, the
// question and the notice drawn in the asking tab, and the integrations the sites run now. `account-specific-door.ts` decides; this only supplies.
import { fail } from '../../broker/errors.js'
import type { CodeGrantCaller } from '../../broker/use-contracts.js'
import type { StandardCode } from '../../contracts/index.js'
import type { CallContext } from '../../standards/call-context.js'
import type { AccountSpecificAsk, AccountSpecificPrompt } from '../consent/account-specific-prompt.js'
import type { AccountDoorSeat } from '../integration-host/channel-hub.js'
import type { ConfirmFacts } from '../shell/confirm-sheet/confirm-spec.js'
import type { ProviderContext, ServedParties } from '../standards/standard-router.js'
import { finishingAsGiven } from './answer-finish.js'
import { createAccountSpecificDoor } from './account-specific-door.js'
import type { AccountCandidate, DoorSignJob, RunningOnTheFly } from './account-specific-door.js'
import type { AccountSpecificGrants, GrantedUnder } from './account-specific-grant.js'
import { placeOf } from './asking-place.js'
import { confirmAndSign, confirmAndSignAsGiven } from './sign-flow.js'
import type { SignFlowDeps } from './sign-flow.js'
import { keyReaderOf, pinningKeys, scopeOf } from './wallet-session.js'
import type { Session } from './wallet-session.js'
import type { WalletService } from './wallet-service.js'

/** Shown for a request of a coin the wallet does not read: the person cannot check it, so the sheet says so and rates it severe. */
export const UNREADABLE_COMMUNITY_FACTS: ConfirmFacts = {
  headline: 'Orivon cannot read what this asks you to sign',
  rows: [],
  chips: [{ kind: 'danger', text: 'Nothing here can be checked' }]
}

export interface AccountSpecificNoticeAsk {
  /** The site the integration runs for, as a canonical origin. */
  readonly origin: string
  readonly caller: CodeGrantCaller
  readonly signal: AbortSignal
}

const SHOWN_HEX_CHARS = 400
const SIGN_VERB = 'sign something with your account'

export interface AccountSpecificWiringDeps {
  /** Whether the installed Cryptos alone read and check their coins (`./one-path.ts`): then a site's own coin may ask for digests alone, at no key of a coin the browser knows. */
  readonly onePath?: boolean
  readonly grants: AccountSpecificGrants
  /** The integration a site runs for itself behind `principal` now. */
  readonly running: (principal: string) => RunningOnTheFly | undefined
  readonly service: Pick<WalletService, 'sources' | 'accountOf'>
  readonly flow: SignFlowDeps
  readonly prompt: AccountSpecificPrompt
  /** Shows the wallet's notice for a window with no Account in the asking tab, and resolves once the person closed it. */
  readonly notice: (ask: AccountSpecificNoticeAsk) => Promise<void>
  readonly loadedUnder: (origin: string, tab?: number) => Promise<GrantedUnder | undefined>
  /** Asks again about a grant already held when the page of tab `tab` came over plain HTTP (`./held-account-specific.ts`); `callerOf` is read only when there is something to ask. */
  readonly confirmUse?: ((origin: string, principal: string, tab: number | undefined, callerOf: () => CodeGrantCaller, signal: AbortSignal) => Promise<boolean>) | undefined
  readonly strike: (principal: string, reason: string) => void
}

const partiesOf = (serves: CallContext): ServedParties => ({
  caller: serves.caller,
  ...(serves.onBehalfOf === undefined ? {} : { onBehalfOf: serves.onBehalfOf }),
  ...(serves.page === undefined ? {} : { page: serves.page }),
  ...(serves.sender === undefined ? {} : { sender: serves.sender })
})

const whereOf = (providerOrigin: string): string => {
  if (providerOrigin === 'builtin') return 'this computer'
  return URL.canParse(providerOrigin) ? new URL(providerOrigin).host : providerOrigin
}

const hexOf = (bytes: Uint8Array): string => {
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return hex.length > SHOWN_HEX_CHARS ? `${hex.slice(0, SHOWN_HEX_CHARS)}...` : hex
}

export function createAccountSpecificSeat (deps: AccountSpecificWiringDeps): AccountDoorSeat {
  /** The tab the chain serves, only while it is still on the site: a question about a site is never drawn anywhere else. */
  function callerFor (serves: CallContext): CodeGrantCaller {
    const place = placeOf(partiesOf(serves), deps.flow.places)
    if (place.kind !== 'tab' || !place.stillOn()) throw fail('closed', 'the page that asked has left')
    return { window: () => undefined, stillOn: () => place.stillOn(), contents: () => place.contents }
  }

  async function accounts (): Promise<readonly AccountCandidate[]> {
    const read = await deps.service.sources()
    return read.accounts.flatMap((offer): AccountCandidate[] => {
      const provider = deps.service.accountOf(offer.entryId)
      return provider === undefined ? [] : [{ entryId: offer.entryId, accountId: offer.summary.id, label: offer.summary.label, where: whereOf(offer.summary.providerOrigin), provider }]
    })
  }

  async function sign (job: DoorSignJob): Promise<Uint8Array> {
    const { account, request, serves, signal } = job
    // The chain this signature is asked in is the call's own: a context the router did not hand out is refused, so every question put to an installed Account would fail.
    const context: ProviderContext = { ...serves, signal }
    const { scope, stop } = scopeOf(context)
    const key = await account.provider.accountGetKey(account.accountId, { scheme: request.scheme, path: request.path }, scope)
    if (!key.ok) throw fail('unavailable', 'the account has no key at this path')
    const session: Session = {
      parties: partiesOf(serves),
      principal: job.principal,
      root: job.origin,
      address: { principal: job.principal, code: job.code as StandardCode, accountEntryId: account.entryId, accountId: account.accountId, listId: 'site', groupId: 'site', index: 0, path: request.path, scheme: request.scheme },
      account: account.provider,
      publicKey: key.publicKey,
      text: '',
      source: { accountId: account.accountId, path: request.path, scheme: request.scheme, address: '' },
      ...pinningKeys(keyReaderOf(account.provider, account.accountId, scope)),
      scope,
      stop
    }
    const notes = [{ label: 'Payload', value: hexOf(request.payload) }]
    if (deps.onePath === true) return await confirmAndSignAsGiven(deps.flow, { session, context, code: job.code, verb: SIGN_VERB, request, facts: UNREADABLE_COMMUNITY_FACTS, notes })
    // No decoder of a site's own coin is run at the moment of a signature, so the request is rated severe and its bytes are shown as they are.
    // The site's own code receives the answer, so the wallet judges it first: a signature of the digest by the key read above, and nothing else.
    const signature = await confirmAndSign(
      { ...deps.flow, decode: async () => ({ ok: false, reason: 'unavailable' }) },
      { session, context, code: job.code, verb: SIGN_VERB, request, style: 'sentences', finish: finishingAsGiven(request, session), unreadable: UNREADABLE_COMMUNITY_FACTS, notes }
    )
    if (!(signature instanceof Uint8Array)) throw fail('unavailable', 'no provider can answer this call now')
    return signature
  }

  const { confirmUse } = deps
  const door = createAccountSpecificDoor({
    grants: deps.grants,
    onePath: deps.onePath === true,
    facts: deps.running,
    accounts,
    ask: async (ask) => {
      const asked: AccountSpecificAsk = { origin: ask.origin, code: ask.code, accounts: ask.accounts, caller: callerFor(ask.serves), signal: ask.signal }
      return await deps.prompt(asked)
    },
    notice: async (origin, serves, signal) => { await deps.notice({ origin, caller: callerFor(serves), signal }) },
    sign,
    loadedUnder: deps.loadedUnder,
    confirmUse: confirmUse === undefined ? undefined : async (origin, principal, serves, signal) => await confirmUse(origin, principal, serves.sender, () => callerFor(serves), signal),
    strike: deps.strike
  })
  return { offers: (principal) => door.offers(principal), call: async (call) => await door.call(call) }
}
