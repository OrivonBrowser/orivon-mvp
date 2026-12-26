// Making an installed Crypto the one that answers a coin. A Crypto decides what the person signs for every site that uses the coin, so
// it takes the place of the active one only on the person's answer, a second press, and only when every site already connected to the
// coin would keep its address (compared with the Crypto it replaces). The Crypto it replaces stays installed and idle, one click back. Going back to the build's own Crypto
// asks nothing: it is the one the person already trusts.
import { offeringSite } from '../../integrations/claimed-schemes.js'
import type { IsOwn } from '../../integrations/claim-order.js'
import { INSTALLABLE_CRYPTO_CODES } from '../../integrations/dependency-graph.js'
import { replaceActive } from '../../integrations/registry-edit.js'
import { findEntry } from '../../integrations/registry-model.js'
import type { EntryRef, IntegrationEntry } from '../../integrations/registry-model.js'
import type { AddressProblem } from './crypto-address-check.js'
import type { connectedAddresses } from './crypto-address-check.js'
import type { AddressesKept } from './carried-addresses.js'
import { providerNameShown } from '../../trust/provider-name.js'
import { CRYPTO_SEES } from '../integrations/door-words.js'
import type { DomainReply } from '../integrations/integrations-domain.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import type { QuestionResult, QuestionSpec } from '../shell/question/question-spec.js'

const KEEP = 0
const REPLACE = 1

/** What the coin of a code is called in the question. */
const COIN_WORDS: Readonly<Record<string, string>> = { ETH_0_1: 'Ethereum', BTC_0_1: 'Bitcoin', NOSTR_0_1: 'Nostr' }

/** Asks `spec` where the person is looking, and answers what they pressed. */
export type Ask = (spec: QuestionSpec) => Promise<QuestionResult>

export interface CryptoReplaceDeps {
  readonly service: Pick<IntegrationsService, 'entries' | 'change' | 'privateSession' | 'wouldRefuse' | 'own'>
  /** Why Orivon turned a row off, if it did. */
  readonly turnedOff: (entry: IntegrationEntry) => boolean
  /** Whether every site connected to the coin keeps its address under the Crypto of `row`: the site that would not or could not be checked, or undefined. */
  readonly changesAddressOf: (row: IntegrationEntry) => Promise<AddressProblem | undefined>
  /** The installed Crypto alone reads and checks its coin: an address that would move is told against the Crypto being replaced. */
  readonly addressesKept: AddressesKept
  readonly addressesHeld: ReturnType<typeof connectedAddresses>
}

/** Whether the wallet asks the Crypto of this row: one installed for a coin the build runs. A row for any other coin has no rules of the browser's to hold it to, and making it the default asks nothing. */
const isAsked = (row: IntegrationEntry): boolean => !row.builtIn && INSTALLABLE_CRYPTO_CODES.includes(row.key)

/** A Crypto's name as the person reads it: a site chooses it, so one the browser did not bring is never taken for the browser's own words. */
const nameOf = (row: IntegrationEntry, own: IsOwn): string => own(row) ? row.name : providerNameShown(row.name, [])

/** The name with where the Crypto came from, which tells apart two that call themselves alike. */
function withSource (row: IntegrationEntry, own: IsOwn): string {
  if (row.builtIn) return `${row.name} (built in)`
  const site = own(row) ? undefined : offeringSite(row)
  return site === undefined ? nameOf(row, own) : `${nameOf(row, own)} from ${site}`
}

/** The question: whose coin, which Crypto it leaves and which it takes, answered by a second press. Nothing changes by the first. */
export function replaceQuestion (next: IntegrationEntry, current: IntegrationEntry, own: IsOwn): QuestionSpec {
  const coin = COIN_WORDS[next.key] ?? next.key
  const to = nameOf(next, own)
  const from = nameOf(current, own)
  return {
    kind: 'consent',
    title: `Replace your ${coin} support from ${withSource(current, own)} with ${withSource(next, own)}?`,
    message: `${from} stays installed but idle, so you can go back in one click (Integrations > Crypto).`,
    detail: `${to} would decide what your account is asked to sign for every site that uses ${coin}, and would write what the signing sheet says about each request. Orivon does not check those words: a dishonest one could have you sign away your funds. ${CRYPTO_SEES}`,
    warning: true,
    risk: 'high',
    buttons: [`Keep ${from}`, 'Replace'],
    cancelId: KEEP,
    doublePress: [REPLACE],
    doublePressNote: `Press Replace twice: ${to} would decide what your account is asked to sign.`,
    focus: KEEP
  }
}

export interface CryptoReplace {
  /** Spells the addresses of the connected sites before a move of the Crypto's files that asks the person nothing; what it answers spells them again after it (`addressKeeper`). */
  readonly addressesKept: CryptoReplaceDeps['addressesKept']
  /** The address each connected site has under the Crypto of a row now: what an update of its files is held to before it is written. */
  readonly addressesHeld: CryptoReplaceDeps['addressesHeld']
  /** Makes the Crypto of `ref` the one that answers its coin, asking first when it is an installed one. */
  readonly use: (ref: EntryRef, ask: Ask) => Promise<DomainReply>
  /** Asks about each coin the installed items could answer, once they are added and idle beside the one that answers now. */
  readonly offer: (rows: readonly EntryRef[], ask: Ask) => Promise<void>
}

export function createCryptoReplace (deps: CryptoReplaceDeps): CryptoReplace {
  async function use (ref: EntryRef, ask: Ask): Promise<DomainReply> {
    const row = findEntry(deps.service.entries(), ref)
    if (row === undefined || row.type !== 'crypto') return { ok: false, reason: 'unknown-entry' }
    if (deps.turnedOff(row)) return { ok: false, reason: 'turned-off' }
    if (deps.service.privateSession) return { ok: false, reason: 'private-session' }
    // Refused before the question: the answer to a change that cannot be made would be given for nothing.
    const dry = replaceActive(deps.service.entries(), ref)
    if (!dry.ok) return { ok: false, reason: dry.reason }
    const refusal = deps.service.wouldRefuse((entries) => replaceActive(entries, ref))
    if (refusal !== undefined) return { ok: false, reason: refusal }
    const { replaced } = dry
    if (isAsked(row) && replaced !== undefined) {
      // Ask first: the Crypto sees the sites' public keys only once the person chose it.
      const answer = await ask(replaceQuestion(row, replaced, deps.service.own))
      if (answer.clicked !== true || answer.response !== REPLACE) return { ok: false, reason: 'declined', detail: `${replaced.name} stays as it was: you did not replace it.` }
      const problem = await deps.changesAddressOf(row)
      if (problem?.kind === 'unchecked') return { ok: false, reason: 'failed', detail: `Orivon could not check the address of ${problem.site}; unlock your wallet and try again. ${replaced.name} stays.` }
      if (problem !== undefined) return { ok: false, reason: 'failed', detail: `${row.name} spells the address of ${problem.site} differently from ${replaced.name}, so ${replaced.name} stays.` }
    }
    const changed = deps.service.change((entries) => replaceActive(entries, ref))
    return changed.ok ? { ok: true } : { ok: false, reason: changed.reason }
  }

  return {
    addressesKept: deps.addressesKept,
    addressesHeld: deps.addressesHeld,
    use,
    async offer (rows, ask) {
      for (const ref of rows) {
        const row = findEntry(deps.service.entries(), ref)
        if (row === undefined || row.type !== 'crypto' || row.state !== 'idle' || !isAsked(row)) continue
        try {
          const reply = await use(ref, ask)
          if (!reply.ok && reply.reason === 'failed' && reply.detail !== undefined) await ask({ kind: 'notice', title: 'Not replaced', message: reply.detail, buttons: ['OK'], cancelId: 0 })
        } catch (error) {
          console.warn(`[integrations] the offer to replace a Crypto could not be shown: ${String(error)}`)
        }
      }
    }
  }
}
