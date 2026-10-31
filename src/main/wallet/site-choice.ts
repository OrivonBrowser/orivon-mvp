// The person's choice of address for one caller: the main group's address or an address of its own for the site, and which list
// of the code it comes from. Written to the triage and nowhere else (`triage-store.ts`). The one caller is named by main, from the
// origin the question or the popover was built for; a choice carries a word and a list id and never a group or a caller, so a
// page that could send one still cannot hand a site another site's address.
import { allocateGroup, choiceFor, groupOf, MAIN_GROUP_ID, setSiteChoice } from '../../wallet/address-groups.js'
import type { SiteChoice, TriageEdit, TriageState } from '../../wallet/address-groups.js'
import { compatibleAccounts, listsFor } from '../../wallet/triage.js'
import { isWalletConnectCode } from '../../wallet/policy/connect-policy.js'
import { ownGroupOf } from './address-views.js'
import type { AddressDeps } from './address-views.js'
import type { TriageStore } from './triage-store.js'

/** The group the caller is given, and the list its address comes from. Absent leaves what the caller holds. */
export interface AddressPick {
  readonly mode?: 'main' | 'separate'
  readonly listId?: string
  /** The account that answers, named by its registry row and its own id. Only an account that can serve the code is taken. */
  readonly account?: { readonly entryId: string, readonly accountId: string }
  /** Set by `applyChoices` when the list the caller holds is not one the picked account derives, so the account's own default list is used. */
  readonly dropList?: true
}

export interface ChoiceDeps extends AddressDeps {
  readonly triage: Pick<TriageStore, 'state' | 'edit'>
}

const MAX_LABEL = 60

/** The label of a site's group: what the person reads in the list of groups. */
export function groupLabel (display: string): string {
  const text = `Separate for ${display}`
  return [...text].length <= MAX_LABEL ? text : `${[...text].slice(0, MAX_LABEL - 3).join('')}...`
}

/** A group id no group holds. Never an earlier site's, even one that was forgotten: a forgotten group stays in the state, with its indexes spent. */
function freshGroupId (state: TriageState): string {
  let n = state.groups.length
  while (groupOf(state, `site-${String(n)}`) !== undefined) n += 1
  return `site-${String(n)}`
}

/** The lists of `code` the caller may be given, as the account that would answer can derive them. */
async function allowedLists (deps: ChoiceDeps, principal: string, code: string, picked?: AddressPick['account']): Promise<ReadonlySet<string>> {
  const read = await deps.service.sources()
  const held = choiceFor(deps.triage.state(), principal, code)
  const accounts = compatibleAccounts(read, code)
  const named = picked ?? (held?.accountId === undefined || held.accountEntryId === undefined ? undefined : { entryId: held.accountEntryId, accountId: held.accountId })
  const account = named === undefined ? accounts[0] : accounts.find((candidate) => candidate.offer.entryId === named.entryId && candidate.offer.summary.id === named.accountId)
  return new Set(listsFor(read, code, account).map((list) => list.id))
}

/**
 * One edit for every code: the caller's group (its own when it is to be separate, the one it holds already when it has one,
 * else main) and the list. A caller moved to its own group takes one group for all its codes, with an index for each.
 */
function chosen (state: TriageState, principal: string, picks: ReadonlyMap<string, AddressPick>, label: string): TriageEdit {
  let current = state
  let own = ownGroupOf(current, principal)
  for (const [code, pick] of picks) {
    const held = choiceFor(current, principal, code)
    const wantsOwn = pick.mode === 'separate' || (pick.mode === undefined && held !== undefined && held.groupId !== MAIN_GROUP_ID)
    let groupId = MAIN_GROUP_ID
    if (wantsOwn) {
      if (own === undefined) {
        const made = allocateGroup(current, { id: freshGroupId(current), label, codes: [code] })
        if (!made.ok) return made
        current = made.state
        own = made.group.id
      }
      groupId = own
    }
    const listId = pick.listId ?? (pick.dropList === true ? undefined : held?.listId)
    const account = pick.account ?? (held?.accountId === undefined || held.accountEntryId === undefined ? undefined : { entryId: held.accountEntryId, accountId: held.accountId })
    const next: SiteChoice = {
      principal,
      code,
      groupId,
      ...(listId === undefined ? {} : { listId }),
      ...(groupId === MAIN_GROUP_ID && own !== undefined ? { ownGroupId: own } : {}),
      ...(account === undefined ? {} : { accountEntryId: account.entryId, accountId: account.accountId })
    }
    const edit = setSiteChoice(current, next)
    if (!edit.ok) return edit
    current = edit.state
  }
  return { ok: true, state: current }
}

/** Applies what the person chose for `principal` to each code, in one kept edit. A list that is not one the caller may be given, or an account that cannot serve the code, is refused, and nothing changes. */
export async function applyChoices (deps: ChoiceDeps, principal: string, picks: ReadonlyMap<string, AddressPick>, label: string): Promise<'ok' | 'refused'> {
  const resolved = new Map<string, AddressPick>()
  for (const [code, pick] of picks) {
    if (!isWalletConnectCode(code)) return 'refused'
    if (pick.dropList !== undefined) return 'refused'
    if (pick.account !== undefined) {
      const { entryId, accountId } = pick.account
      const read = await deps.service.sources()
      if (!compatibleAccounts(read, code).some((candidate) => candidate.offer.entryId === entryId && candidate.offer.summary.id === accountId)) return 'refused'
    }
    const lists = await allowedLists(deps, principal, code, pick.account)
    if (pick.listId !== undefined && !lists.has(pick.listId)) return 'refused'
    const held = choiceFor(deps.triage.state(), principal, code)?.listId
    resolved.set(code, pick.account !== undefined && pick.listId === undefined && held !== undefined && !lists.has(held) ? { ...pick, dropList: true } : pick)
  }
  return deps.triage.edit((state) => chosen(state, principal, resolved, label)).ok ? 'ok' : 'refused'
}
