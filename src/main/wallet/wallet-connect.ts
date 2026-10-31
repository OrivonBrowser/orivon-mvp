// What the wallet adds to the question `orivon.use` asks for a wallet code, and what it keeps when the question is answered. It
// decides one thing before the question is drawn: whether the question is drawn at all (`connectDecision`). Everything else here is
// computed in main from the triage and the Account's public keys, so the page that asked learns none of it.
import type { CodeGrantAnswer } from '../../broker/use-contracts.js'
import { connectDecision, isWalletConnectCode, onlyWalletRows } from '../../wallet/policy/connect-policy.js'
import type { AskedRow } from '../../wallet/policy/connect-policy.js'
import { CODE_TITLES, shortAddress, viewFor } from './address-views.js'
import type { AddressView } from './address-views.js'
import { applyChoices, groupLabel } from './site-choice.js'
import type { AddressPick, ChoiceDeps } from './site-choice.js'
import type { ConnectionHow, Connections } from './connections.js'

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

/** What the person answered: the codes allowed, whether the site is to have an address of its own, the list picked, and the answer's decision with the groups it left on. */
export interface ConnectAnswer {
  readonly codes: readonly string[]
  readonly separate: boolean
  readonly listId?: string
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
  /** Records the answer: the codes the person allowed, whether they asked for an address of its own, and the list they picked. Throws when the choice could not be kept. */
  readonly settle: (how: ConnectionHow, answer: ConnectAnswer) => Promise<void>
}

export interface WalletConnect {
  /** The offer for a question whose rows are `rows`, or undefined when the wallet has nothing to add: no wallet code among the rows, or no Account that could answer one. */
  readonly offer: (principal: string, display: string, rows: readonly AskedRow[], facts: ConnectFacts) => Promise<ConnectOffer | undefined>
}

export interface WalletConnectDeps extends ChoiceDeps {
  readonly connections: Connections
}

const SEPARATE_LABEL = 'Use a separate address for this site'

/** `Address: 0x9858…aEda94 (Main account)`; with several codes each line names its own: `Ethereum address: …`. */
function lineOf (view: AddressView, alone: boolean): string {
  const label = alone ? 'Address' : CODE_TITLES[view.code] ?? view.code
  return `${label}: ${shortAddress(view.text)} (${view.accountLabel})`
}

export function createWalletConnect (deps: WalletConnectDeps): WalletConnect {
  return {
    async offer (principal, display, rows, facts) {
      const codes = [...new Set(rows.filter((row) => isWalletConnectCode(row.code)).map((row) => row.code))]
      if (codes.length === 0) return undefined
      const views: AddressView[] = []
      for (const code of codes) {
        const view = await viewFor(deps, principal, code)
        if (view === undefined) return undefined
        views.push(view)
      }
      const switchedOff = rows.some((row) => row.group !== undefined && deps.connections.isSwitchedOff(principal, row.code, row.group))
      const silent = onlyWalletRows(rows) && connectDecision({ ...facts, existing: { switchedOff } }) === 'silent'
      const [only] = views
      const lists = views.length === 1 && only !== undefined && only.lists.length > 1
        ? { code: only.code, offers: only.lists.map((list): ListOffer => ({ id: list.id, label: list.label, address: list.text === null ? null : shortAddress(list.text) })), selected: only.listId }
        : undefined
      return {
        silent,
        lines: views.map((view) => lineOf(view, views.length === 1)),
        separateLabel: SEPARATE_LABEL,
        ...(lists === undefined ? {} : { lists }),
        async settle (how, answer) {
          const allowed = answer.codes.filter((code) => codes.includes(code))
          if (allowed.length === 0) return
          const picks = new Map<string, AddressPick>(allowed.map((code) => [code, {
            ...(answer.separate ? { mode: 'separate' as const } : {}),
            ...(code === lists?.code && answer.listId !== undefined && answer.listId !== lists.selected ? { listId: answer.listId } : {})
          }]))
          const wanted = answer.separate || [...picks.values()].some((pick) => pick.listId !== undefined)
          if (wanted && await applyChoices(deps, principal, picks, groupLabel(display)) === 'refused') throw new Error('the address choice could not be kept')
          deps.connections.connected(principal, allowed, how)
          if (answer.decision === 'remembered') for (const entry of answer.groups ?? []) if (allowed.includes(entry.code)) for (const group of entry.groups) deps.connections.switchOn(principal, entry.code, group)
        }
      }
    }
  }
}
