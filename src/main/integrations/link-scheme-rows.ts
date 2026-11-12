// Which app a scheme's links go to, as rows of the registry's 'link-scheme' type. A scheme is an exclusive key: the active
// row takes the link, and the scheme's first built-in ('Ask each time', or the payment sheet for `bitcoin:`) is active while the person has chosen nobody. An app the person
// chose that only lists the scheme in its manifest has a row of its own making, a choice row; an integration the person
// installed that declares the scheme has the row it was installed with. Pure over the entries: nothing here reads a file
// or the clock.
import type { Integration } from '../../contracts/index.js'
import { add, backToBuiltIn, remove, replaceActive } from '../../integrations/registry-edit.js'
import type { RegistryEdit, RegistryReplacement } from '../../integrations/registry-edit.js'
import { entriesOf } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { CHOICE_ROW_ID_PREFIX, declarationHashOf, readIntegrations } from '../../loader/manifest/integrations.js'
import { askEachTimeRow } from './builtins/link-schemes.js'

const TYPE = 'link-scheme'
const MAX_NAME_LENGTH = 60

/** What a person who chose an app is reading: the app's own address, never a name it gave itself. */
export interface Handler {
  readonly origin: string
  readonly name: string
}

/**
 * The declaration a choice row is pinned with. Its id is derived from the scheme, so a scheme the app was chosen for has
 * one row, and a character a declaration's id may not hold ('+', '.') becomes a hyphen.
 */
function choiceDeclaration (scheme: string, name: string): Integration {
  return { type: TYPE, id: `${CHOICE_ROW_ID_PREFIX}${scheme.replace(/[+.]/gu, '-')}`, name: name.slice(0, MAX_NAME_LENGTH), schemes: [scheme] }
}

/**
 * Whether `entry` is the row the browser made for the app the person chose, as opposed to an integration they installed. The id
 * decides: a manifest's link-scheme entry cannot carry the choice rows' prefix (the loader skips it), so no installed integration
 * passes for a choice row.
 */
export function isChoiceRow (entry: IntegrationEntry): boolean {
  const declaration = entry.declaration
  if (entry.builtIn || declaration?.type !== TYPE || declaration.schemes.length !== 1 || entry.key !== declaration.schemes[0]) return false
  return declaration.id === choiceDeclaration(entry.key, declaration.name).id && entry.id === `${entry.origin ?? ''}#${declaration.id}`
}

/** The row that takes `scheme`'s links now, when it is an app's; the built-in 'Ask each time' being active, or no row, is no choice. */
export function chosenRow (entries: readonly IntegrationEntry[], scheme: string): IntegrationEntry | undefined {
  return entriesOf(entries, TYPE, scheme).find((row) => !row.builtIn && row.state === 'on' && row.origin !== undefined)
}

/** The origin of the app chosen for `scheme`. */
export const chosenOrigin = (entries: readonly IntegrationEntry[], scheme: string): string | undefined => chosenRow(entries, scheme)?.origin

/** Every scheme the app at `origin` was chosen for. */
export function schemesChosenFor (entries: readonly IntegrationEntry[], origin: string): string[] {
  const schemes = new Set(entries.filter((row) => row.type === TYPE && !row.builtIn && row.state === 'on' && row.origin === origin).map((row) => row.key))
  return [...schemes].filter((scheme) => chosenOrigin(entries, scheme) === origin)
}

/** Every scheme `origin` was chosen for by a row the browser made to remember the choice: not one an installed integration of it is the active row of. */
export function choiceSchemesFor (entries: readonly IntegrationEntry[], origin: string): string[] {
  return schemesChosenFor(entries, origin).filter((scheme) => { const row = chosenRow(entries, scheme); return row !== undefined && isChoiceRow(row) })
}

/** A line per scheme that has an app chosen, to tell whether the choices changed. */
export function choicesSignature (entries: readonly IntegrationEntry[]): string {
  return entries.filter((row) => row.type === TYPE && chosenRow(entries, row.key) === row).map((row) => `${row.key}=${row.origin ?? ''}`).sort().join('\n')
}

/** Why Orivon turned an integration off, or undefined: the registry's `revocationOf`. */
type RevocationOf = (entry: IntegrationEntry) => string | undefined

const notRevoked: RevocationOf = () => undefined

/** An installed integration's row that offers its site to take links: not a built-in, not a row made to remember a choice, not switched off, not revoked. */
const isOffered = (row: IntegrationEntry, revocationOf: RevocationOf): boolean => row.type === TYPE && !row.builtIn && row.state !== 'off' && row.origin !== undefined && !isChoiceRow(row) && revocationOf(row) === undefined

/** The integrations the person installed that declare `scheme` and are neither switched off nor revoked: apps that offer to take its links. A choice row is not one, as it only remembers a choice. */
export function declaredHandlers (entries: readonly IntegrationEntry[], scheme: string, revocationOf: RevocationOf = notRevoked): Handler[] {
  return entriesOf(entries, TYPE, scheme).filter((row) => isOffered(row, revocationOf)).map((row) => ({ origin: row.origin ?? '', name: row.name }))
}

/**
 * Whether the site at `origin` holds a row `declaredHandlers` would offer, for `scheme` or, with none, for any scheme. Installing
 * the row is the person's consent to take links of that scheme, so for that scheme the site needs no capability grant.
 */
export function declaresLinkScheme (entries: readonly IntegrationEntry[], origin: string, scheme: string | undefined, revocationOf: RevocationOf = notRevoked): boolean {
  return entries.some((row) => row.origin === origin && (scheme === undefined || row.key === scheme) && isOffered(row, revocationOf))
}

/** Whether a declaration reads as exactly one integration, by the loader's own reader. */
function reads (declaration: Integration): boolean {
  try {
    return readIntegrations({ integrations: [declaration] }, true).integrations?.length === 1
  } catch {
    return false
  }
}

/**
 * Makes the app at `origin` the one `scheme`'s links go to. The scheme keeps a built-in 'Ask each time' beside it, so the
 * way back is there; an app that has a row already takes the active place, and one that has none gets a choice row.
 */
export function chooseHandler (entries: readonly IntegrationEntry[], choice: { readonly scheme: string, readonly origin: string, readonly name: string, readonly now: number }): RegistryEdit | RegistryReplacement {
  const { scheme, origin, name, now } = choice
  const asking = withAskEachTime(entries, scheme)
  if (!asking.ok) return asking
  const current = asking.entries
  const own = entriesOf(current, TYPE, scheme).filter((row) => row.origin === origin).sort((a, b) => Number(isChoiceRow(a)) - Number(isChoiceRow(b)))[0]
  let replaced: RegistryReplacement
  if (own !== undefined) {
    replaced = replaceActive(current, { id: own.id, key: scheme })
  } else {
    const declaration = choiceDeclaration(scheme, name)
    if (!reads(declaration)) return { ok: false, reason: 'invalid-entry' }
    const id = `${origin}#${declaration.id}`
    if (current.some((row) => row.id === id)) return { ok: false, reason: 'duplicate' }
    const added = add(current, { builtIn: false, origin, declaration, declarationHash: declarationHashOf(declaration), key: scheme, installedAt: now })
    if (!added.ok) return added
    replaced = replaceActive(added.entries, { id, key: scheme })
  }
  if (!replaced.ok) return replaced
  const swept = sweepIdleChoices(replaced.entries, scheme)
  return swept.ok ? { ok: true, entries: swept.entries, replaced: replaced.replaced } : swept
}

/** Adds the built-in 'Ask each time' row to a scheme that has none, so an app arriving never becomes the only member of its key. */
export function withAskEachTime (entries: readonly IntegrationEntry[], scheme: string): RegistryEdit {
  if (entriesOf(entries, TYPE, scheme).some((row) => row.builtIn)) return { ok: true, entries }
  return add(entries, askEachTimeRow(scheme))
}

/** Removes the rows the browser made to remember a choice that is no longer the active one, so they outlive nothing. */
export function sweepIdleChoices (entries: readonly IntegrationEntry[], scheme: string): RegistryEdit {
  let current = entries
  for (const row of entriesOf(entries, TYPE, scheme)) {
    if (row.state === 'on' || !isChoiceRow(row)) continue
    const removed = remove(current, { id: row.id, key: scheme })
    if (!removed.ok) return removed
    current = removed.entries
  }
  return { ok: true, entries: current }
}

/**
 * Back to the first built-in. The row of an app that was only chosen goes, as it stood for nothing else; one the person
 * installed stays installed and idle, one click back.
 */
export function forgetHandler (entries: readonly IntegrationEntry[], scheme: string): RegistryEdit {
  const row = chosenRow(entries, scheme)
  if (row === undefined) return backToBuiltIn(entries, TYPE, scheme)
  return isChoiceRow(row) ? remove(entries, { id: row.id, key: scheme }) : backToBuiltIn(entries, TYPE, scheme)
}
