// What the wallet adds to the question `orivon.use` asks for a wallet code, and what it keeps when the question is answered. It
// decides one thing before the question is drawn: whether the question is drawn at all (`connectDecision`). Everything else here is
// computed in main from the triage and the Account's public keys, so the page that asked learns none of it.
import { providerNameShown } from '../../trust/provider-name.js'
import { createHash } from 'node:crypto'
import type { CodeGrantAnswer } from '../../broker/use-contracts.js'
import { connectDecision, isWalletConnectCode, onlyWalletRows } from '../../wallet/policy/connect-policy.js'
import type { AskedRow } from '../../wallet/policy/connect-policy.js'
import { accountViewsFor, CODE_TITLES, shortAddress, viewFor } from './address-views.js'
import type { AddressDeps } from './address-views.js'
import type { TriageState } from '../../wallet/address-groups.js'
import type { AccountView, AddressView } from './address-views.js'
import { applyChoices, groupLabel } from './site-choice.js'
import type { AddressPick, ChoiceDeps } from './site-choice.js'
import type { ConnectionHow, Connections } from './connections.js'
import { compatibleAccounts } from '../../wallet/triage.js'
import type { DoorAlso } from './page-door-also.js'

/** What the score says of the asking site, as the question read it. */
export interface ConnectFacts {
  readonly unlock: boolean
  readonly autoConnectOn: boolean
}

/** One list of the code the person may take the address from, with the address it gives. */
export interface ListOffer {
  readonly id: string
  readonly label: string
  readonly address: string | null
}

/** One account the person may choose to answer for the code, with where it is kept and the address it would give. */
export interface AccountChoice {
  /** A word of this offer that names the same account in every offer made for it, so a pick survives an Account joining the list; never the Account's own id (`choiceIdOf`). */
  readonly id: string
  readonly label: string
  /** `this computer`, or the host of the origin an installed Account came from. */
  readonly where: string
  readonly address: string | null
}

/** What the person answered: the codes allowed, whether the site is to have an address of its own, the list picked, and the answer's decision with the groups it left on. */
export interface ConnectAnswer {
  readonly codes: readonly string[]
  readonly separate: boolean
  readonly listId?: string
  /** The account picked, an id of `ConnectOffer.accounts`. */
  readonly account?: string
  /** Only a `remembered` answer ends the switch-off of the groups it left on; this time only, and an answer that names none, end nothing. */
  readonly decision?: CodeGrantAnswer['decision']
  readonly groups?: CodeGrantAnswer['groups']
}

export interface ConnectOffer {
  /** The question is answered without being drawn: the site rates Level 4 and every row is a wallet code. */
  readonly silent: boolean
  /** The lines under the message: the address the site would be given, and whose Account holds it. */
  readonly lines: readonly string[]
  /** The words of the switch that gives the site an address of its own. */
  readonly separateLabel: string
  /** The code whose list the person may choose, when exactly one wallet code is asked and more than one list is on for it. */
  readonly lists?: { readonly code: string, readonly offers: readonly ListOffer[], readonly selected: string }
  /** The account that answers, when exactly one wallet code is asked and more than one account could answer it. The question draws these in place of the lists, and the lines under the message, which name the default account only, are left out. */
  readonly accounts?: { readonly code: string, readonly offers: readonly AccountChoice[], readonly selected: string }
  /** Records the answer: the codes the person allowed, whether they asked for an address of its own, the list they picked or the account they picked (an id of `accounts`). Throws when the choice could not be kept. */
  readonly settle: (how: ConnectionHow, answer: ConnectAnswer) => Promise<void>
}

export interface WalletConnect {
  /**
   * Calls `listener` when an installed Account's list of accounts changes, a first answer that came late included: what an offer names may be different now. Returns the removal.
   * Only a question that is open listens, and while it does the wallet reads again an Account whose first list failed, so the listener is not one to keep. Absent, nothing is announced.
   */
  readonly onAccountsChange?: (listener: () => void) => () => void
  /**
   * Resolves once the first list of each installed Account whose first list is being read now, and whose first read has never failed, has ended, as far as that read's own deadline, and is undefined when none is: the question
   * about a wallet code waits for it before it is drawn, so the person is shown every Account that can answer. An Account that failed once is never waited for again. Never rejects. Absent, no question waits for an Account.
   */
  readonly firstListsEnd?: () => Promise<void> | undefined
  /** The offer for a question whose rows are `rows`, or undefined when the wallet has nothing to add: no wallet code among the rows, or no Account that could answer one. */
  readonly offer: (principal: string, display: string, rows: readonly AskedRow[], facts: ConnectFacts) => Promise<ConnectOffer | undefined>
  /** What the person switched off for `principal` is not known (`Connections.marksUnknown`): the question has no answer that remembers, whether or not an offer comes, and nothing is answered unasked. */
  readonly marksUnknown: (principal: string) => boolean
}

export interface WalletConnectDeps extends ChoiceDeps {
  readonly connections: Connections
  /** The network codes a coin may be asked for with at a silent connect, from what the active Cryptos use; the fixed list of `connect-policy.ts` when left out. */
  readonly readOnlyNetworks?: () => ReadonlyMap<string, string>
  /** What a page door's `ask` step adds to the question, under its Crypto's name. */
  readonly also?: Pick<DoorAlso, 'lines'>
  /** Says when an installed Account's list of accounts changed, and reads again the one whose first list failed while it is listened to (`WalletConnect.onAccountsChange`). */
  readonly accountsChanged?: (listener: () => void) => () => void
  /** Whether the first list of an installed Account that has never failed is being read now, and the end of those reads (`InstalledAccounts.coldReadsOnTheirWay`, `coldReadsEnd`): what `WalletConnect.firstListsEnd` is made from. */
  readonly firstLists?: { readonly onTheirWay: () => boolean, readonly end: () => Promise<void> }
}

const SEPARATE_LABEL = 'Use a separate address for this site'

/** The word an account is offered under: `a` and a digest of the registry row and the account's id, so the same account has the same word in every offer, whichever Accounts have listed by then. */
const choiceIdOf = (view: Pick<AccountView, 'entryId' | 'accountId'>): string => `a${createHash('sha256').update(`${view.entryId}\n${view.accountId}`).digest('hex').slice(0, 16)}`

/** `Address: 0x9858…aEda94 (Main account)`; with several codes each line names its own: `Ethereum address: …`. */
function lineOf (view: AddressView, alone: boolean): string {
  const label = alone ? 'Address' : CODE_TITLES[view.code] ?? view.code
  return `${label}: ${shortAddress(view.text)} (${view.accountLabel})`
}

/** The codes of `codes` whose chosen Account is not installed any more while another could answer. */
async function goneChoices (deps: ChoiceDeps, principal: string, codes: readonly string[]): Promise<ReadonlySet<string>> {
  const held = deps.triage.state().choices.filter((choice) => choice.principal === principal && codes.includes(choice.code) && choice.accountEntryId !== undefined)
  if (held.length === 0) return new Set()
  const read = await deps.service.sources()
  return new Set(held.filter((choice) => !read.entries.some((entry) => entry.id === choice.accountEntryId) && compatibleAccounts(read, choice.code).length > 0).map((choice) => choice.code))
}

/** `state` with no account chosen by `principal` for the codes in `gone`. */
function withoutAccounts (state: TriageState, principal: string, gone: ReadonlySet<string>): TriageState {
  return {
    ...state,
    choices: state.choices.map((choice) => {
      if (choice.principal !== principal || !gone.has(choice.code)) return choice
      const { accountEntryId: _entry, accountId: _account, ...rest } = choice
      return rest
    })
  }
}

/** What the question is drawn from: the choices as they will read if the person allows it. Nothing is stored, so a question closed or refused keeps them. */
function asOffered (deps: ChoiceDeps, principal: string, gone: ReadonlySet<string>): AddressDeps {
  if (gone.size === 0) return deps
  const { service, triage } = deps
  return {
    service: { sources: service.sources, accountOf: service.accountOf, speller: service.speller, siteAddress: async (asker, code) => await service.siteAddress(asker, code, gone.has(code) ? { anyAccount: true as const } : {}) },
    triage: { state: () => withoutAccounts(triage.state(), principal, gone) }
  }
}

export function createWalletConnect (deps: WalletConnectDeps): WalletConnect {
  const { firstLists } = deps
  return {
    ...(deps.accountsChanged === undefined ? {} : { onAccountsChange: deps.accountsChanged }),
    ...(firstLists === undefined ? {} : { firstListsEnd: () => firstLists.onTheirWay() ? firstLists.end() : undefined }),
    marksUnknown: (principal) => deps.connections.marksUnknown(principal),
    async offer (principal, display, rows, facts) {
      const codes = [...new Set(rows.filter((row) => isWalletConnectCode(row.code)).map((row) => row.code))]
      if (codes.length === 0) return undefined
      // A choice of an Account that is not installed any more answers for nothing: the question offers the Accounts that are there.
      const gone = await goneChoices(deps, principal, codes)
      const shown = asOffered(deps, principal, gone)
      const views: AddressView[] = []
      for (const code of codes) {
        const view = await viewFor(shown, principal, code)
        if (view === undefined) return undefined
        views.push(view)
      }
      const switchedOff = rows.some((row) => row.group !== undefined && deps.connections.isSwitchedOff(principal, row.code, row.group))
      const silent = gone.size === 0 && onlyWalletRows(rows, deps.readOnlyNetworks?.()) && connectDecision({ ...facts, existing: { switchedOff, unknown: deps.connections.marksUnknown(principal) } }) === 'silent'
      const [only] = views
      const accountViews = views.length === 1 && only !== undefined ? await accountViewsFor(shown, principal, only.code) : []
      const selectedView = accountViews.find((view) => view.selected) ?? accountViews[0]
      const accounts = only !== undefined && selectedView !== undefined && accountViews.length > 1
        ? {
            code: only.code,
            offers: accountViews.map((view): AccountChoice => ({ id: choiceIdOf(view), label: view.label, where: view.where, address: view.text === null ? null : shortAddress(view.text) })),
            selected: choiceIdOf(selectedView)
          }
        : undefined
      const lists = accounts === undefined && views.length === 1 && only !== undefined && only.lists.length > 1
        ? { code: only.code, offers: only.lists.map((list): ListOffer => ({ id: list.id, label: list.label, address: list.text === null ? null : shortAddress(list.text) })), selected: only.listId }
        : undefined
      return {
        silent,
        // The account rows stand in for the address lines. An address a door adds is the one of whichever account is picked, so it is named without one.
        lines: [
          ...(accounts === undefined ? views.map((view) => lineOf(view, views.length === 1)) : []),
          ...views.flatMap((view) => (deps.also?.lines(principal, view.code) ?? []).map((line) => accounts === undefined
            ? `${providerNameShown(line.by, [])} adds ${line.label}: ${shortAddress(line.address)}`
            : `${providerNameShown(line.by, [])} also gives the ${line.label} of the account picked`))
        ],
        separateLabel: SEPARATE_LABEL,
        ...(lists === undefined ? {} : { lists }),
        ...(accounts === undefined ? {} : { accounts }),
        async settle (how, answer) {
          const allowed = answer.codes.filter((code) => codes.includes(code))
          if (allowed.length === 0) return
          // A choice of an Account that is gone is let go only now that the person allowed the site with the Accounts that are there.
          const lost = new Set(allowed.filter((code) => gone.has(code)))
          if (lost.size > 0 && !deps.triage.edit((state) => ({ ok: true, state: withoutAccounts(state, principal, lost) })).ok) throw new Error('the address choice could not be kept')
          // The account the person was shown is kept as the one that answers, so a later change of the order of Accounts never moves the site's address.
          const view = accounts === undefined || answer.account === undefined ? undefined : accountViews[accounts.offers.findIndex((offer) => offer.id === answer.account)]
          if (answer.account !== undefined && view === undefined) throw new Error('the account is not one that was offered')
          const picks = new Map<string, AddressPick>(allowed.map((code) => [code, {
            ...(answer.separate ? { mode: 'separate' as const } : {}),
            ...(code === lists?.code && answer.listId !== undefined && answer.listId !== lists.selected ? { listId: answer.listId } : {}),
            ...(code === accounts?.code && view !== undefined ? { account: { entryId: view.entryId, accountId: view.accountId } } : {})
          }]))
          const wanted = answer.separate || [...picks.values()].some((pick) => pick.listId !== undefined || pick.account !== undefined)
          if (wanted && await applyChoices(deps, principal, picks, groupLabel(display)) === 'refused') throw new Error('the address choice could not be kept')
          deps.connections.connected(principal, allowed, how)
          if (answer.decision === 'remembered') for (const entry of answer.groups ?? []) if (allowed.includes(entry.code)) for (const group of entry.groups) deps.connections.switchOn(principal, entry.code, group)
        }
      }
    }
  }
}
