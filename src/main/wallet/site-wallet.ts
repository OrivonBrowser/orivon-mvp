// What the site-info popover says of a site's wallet connection, and the choices it makes there: the address row of the Uses page
// and the page that changes it. The popover asks about the origin it was built for; a choice names a code, a word and a list id,
// and main takes the caller from that origin (`site-choice.ts`).
import { isWalletConnectCode } from '../../wallet/policy/connect-policy.js'
import { shortAddress, viewFor } from './address-views.js'
import { applyChoices, groupLabel } from './site-choice.js'
import type { AddressPick } from './site-choice.js'
import type { WalletConnectDeps } from './wallet-connect.js'
import type { ConnectionHow } from './connections.js'

/** One wallet code the site holds, as the Uses page draws its address row and the page that changes it. Addresses are cut for a row; `full` is the whole one. */
export interface WalletUseRow {
  readonly code: string
  readonly title: string
  /** The site as the popover names it, for the title of the page that changes its address. */
  readonly display: string
  readonly address: string
  readonly full: string
  /** Whose Account holds the key. */
  readonly account: string
  /** How the connection was made, when the wallet remembers; absent for a grant made another way (the site's first visit, a switch put back). */
  readonly how?: ConnectionHow
  readonly separate: boolean
  readonly main: string | null
  readonly own: string | null
  readonly listId: string
  readonly lists: ReadonlyArray<{ readonly id: string, readonly label: string, readonly selected: boolean, readonly address: string | null }>
}

export interface WalletSite {
  /** A row for each wallet code among `codes` that an Account can answer for. */
  readonly rows: (origin: string, display: string, codes: readonly string[]) => Promise<readonly WalletUseRow[]>
  /** Moves the origin's address for `code`: refused for a code that is not a wallet code and a list that is not on for it. */
  readonly choose: (origin: string, display: string, code: string, pick: AddressPick) => Promise<'ok' | 'refused'>
  /** The person took `group` of `code` back from the origin, or put it back on. */
  readonly switched: (origin: string, code: string, group: string, on: boolean) => void
}

export function createWalletSite (deps: WalletConnectDeps): WalletSite {
  return {
    async rows (origin, display, codes) {
      const rows: WalletUseRow[] = []
      for (const code of [...new Set(codes)].filter(isWalletConnectCode)) {
        const view = await viewFor(deps, origin, code)
        if (view === undefined) continue
        const how = deps.connections.get(origin, code)?.how
        rows.push({
          code,
          title: view.title,
          display,
          address: shortAddress(view.text),
          full: view.text,
          account: view.accountLabel,
          ...(how === undefined ? {} : { how }),
          separate: view.separate,
          main: view.mainText === null ? null : shortAddress(view.mainText),
          own: view.separateText === null ? null : shortAddress(view.separateText),
          listId: view.listId,
          lists: view.lists.map((list) => ({ id: list.id, label: list.label, selected: list.selected, address: list.text === null ? null : shortAddress(list.text) }))
        })
      }
      return rows
    },
    async choose (origin, display, code, pick) {
      return await applyChoices(deps, origin, new Map([[code, pick]]), groupLabel(display))
    },
    switched (origin, code, group, on) {
      if (!isWalletConnectCode(code)) return
      if (on) deps.connections.switchOn(origin, code, group)
      else deps.connections.switchOff(origin, code, group)
    }
  }
}
