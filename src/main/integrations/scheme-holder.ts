// Who opens the links of a scheme now, outside the browser's own addresses: an app the person chose for it, the browser asking
// each time, or the program the operating system hands it to. A protocol integration that serves the scheme takes those links into
// the browser, so the person is asked before it does. The system is read before the registry changes, never inside the change.
import type { NewEntry } from '../../integrations/registry-edit.js'
import { entriesOf } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { formatOriginForDisplay } from '../consent/grant-prompt-origin.js'
import { askEachTimeId } from './builtins/link-schemes.js'
import { chosenRow, linkChoiceOf } from './link-scheme-rows.js'

/**
 * Whether the build's own pre-install adds a protocol row for `scheme` from the declaration `declarationId` of the site `origin`: the packet it carries lists that scheme for that declaration.
 * What the build adds from its own files is the browser's own, so such a row is not held back for what the system does with the scheme's links (`startedBy` below); a row a person adds,
 * an update's new row, and a scheme the packet does not list are not the build's.
 */
export type AddedByBuild = (origin: string, declarationId: string, scheme: string) => boolean

/** What a question calls a program the system hands links to when the system could not be asked or gave no name to show. */
export const AN_APP_ON_THIS_COMPUTER = 'an app on this computer'

/** What a question calls the browser asking each time, as the place links would open in. */
const ASKING_WORDS = 'the app you choose each time'

/** The longest the system is given to name a scheme's program: a system that does not answer in that time is read as one that cannot. */
const READ_DEADLINE_MS = 5000

/**
 * The name of the program the system hands the links of `scheme` to, or undefined when it hands them to none. A reader that cannot say
 * throws or rejects; it may answer at once or later.
 */
export type SystemApp = (scheme: string) => string | undefined | Promise<string | undefined>

/** What the system said for each scheme it was asked about: the program's name, absent for a scheme nobody opens. */
export type SystemApps = ReadonlyMap<string, string>

/** The one that opens a scheme's links: an app the person chose, with the site it came from, a program of the system, or the browser asking each time. */
export type SchemeHolder =
  | { readonly kind: 'chosen', readonly name: string, readonly site: string }
  | { readonly kind: 'system', readonly name: string }
  | { readonly kind: 'asks', readonly name: string }

/** `read`'s answer for one scheme: its program's name, nothing, or an app on this computer when it could not say. */
async function readOne (read: SystemApp, scheme: string, deadlineMs: number): Promise<string | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const late = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => { reject(new Error('the system did not answer')) }, deadlineMs) })
    const name = (await Promise.race([Promise.resolve(read(scheme)), late]))?.trim()
    return name === undefined || name === '' ? undefined : name
  } catch {
    return AN_APP_ON_THIS_COMPUTER
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Asks the system which program opens each of `schemes`, once each and at the same time. A system that cannot answer, or does not in time,
 * counts as an app on this computer opening the scheme: a row the person did not ask to take its links waits to be asked, so a missing tool
 * or a sandbox never lets it take them in silence. No reader reads nothing.
 */
export async function readSystemApps (read: SystemApp | undefined, schemes: readonly string[], deadlineMs = READ_DEADLINE_MS): Promise<SystemApps> {
  const apps = new Map<string, string>()
  if (read === undefined) return apps
  await Promise.all([...new Set(schemes)].map(async (scheme) => {
    const name = await readOne(read, scheme, deadlineMs)
    if (name !== undefined) apps.set(scheme, name)
  }))
  return apps
}

/** Whether the person has the browser ask which app opens the links of `scheme`: its row of that name is the one in use. */
function asksEachTime (entries: readonly IntegrationEntry[], scheme: string): boolean {
  return entriesOf(entries, 'link-scheme', scheme).some((row) => row.builtIn && row.id === askEachTimeId(scheme) && row.state === 'on')
}

/** Who opens the links of `scheme` now, or undefined when nobody does and they only ask. A scheme the system was not read for has no program of the system. */
export function schemeHolder (entries: readonly IntegrationEntry[], scheme: string, apps: SystemApps | undefined): SchemeHolder | undefined {
  const chosen = chosenRow(entries, scheme)
  if (chosen?.origin !== undefined) return { kind: 'chosen', name: chosen.name, site: formatOriginForDisplay(chosen.origin) }
  const name = apps?.get(scheme)?.trim()
  if (name !== undefined && name !== '') return { kind: 'system', name }
  // The person sent the links to the system's app: that is who opens them, whether or not the system could name its program.
  if (linkChoiceOf(entries, scheme) === 'system') return { kind: 'system', name: AN_APP_ON_THIS_COMPUTER }
  return asksEachTime(entries, scheme) ? { kind: 'asks', name: ASKING_WORDS } : undefined
}

/** The words that say where a held scheme's links go now. */
export const holderWords = (holder: SchemeHolder): string =>
  holder.kind === 'chosen' ? `${holder.name} (from ${holder.site})` : holder.name

/** The schemes among `schemes` whose links someone opens now: a protocol row added for one waits to take them until the person says so. */
export const heldSchemes = (entries: readonly IntegrationEntry[], schemes: readonly string[], apps: SystemApps | undefined): readonly string[] =>
  schemes.filter((scheme) => schemeHolder(entries, scheme, apps) !== undefined)

/**
 * `heldSchemes` for a protocol row, by who adds it. A row the build's own pre-install adds (`own`) is the browser's own reader of its schemes: the program the system hands their links to does not hold them,
 * because the row serves them inside the browser whatever the system does and a link some program is handed outside the browser stays with it. What the person chose in the browser still holds (an
 * app, the system's app, the browser asking each time; asking each time is the browser's default for the schemes it routes, so a row for one of those starts idle too). Any other row waits for every holder.
 */
export const heldSchemesOfRow = (entries: readonly IntegrationEntry[], schemes: readonly string[], apps: SystemApps | undefined, own: boolean): readonly string[] =>
  heldSchemes(entries, schemes, own ? undefined : apps)

/** `input`, added idle when it is a protocol row for a scheme an app opens the links of now, or the browser asks about each time: it takes them only once the person says so (a row the build adds itself, not for the system's program). */
export function startedBy (entries: readonly IntegrationEntry[], input: NewEntry, apps: SystemApps, addedByBuild: AddedByBuild | undefined): NewEntry {
  if (input.builtIn) return input
  if (input.declaration.type !== 'protocol' || input.row !== undefined || heldSchemesOfRow(entries, [input.key], apps, addedByBuild?.(input.origin, input.declaration.id, input.key) === true).length === 0) return input
  return { ...input, idle: true }
}
