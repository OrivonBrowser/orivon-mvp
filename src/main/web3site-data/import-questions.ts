// The words of the questions an import asks, as data for `askQuestion`. A question names the site by its domain and the
// folder by its name only, never by its path.
import type { CodeGrantPlan, PlanCode } from '../../broker/use-contracts.js'
import { describeCodeGrant } from '../consent/code-grant-words.js'
import type { CodeGrantRow, FactsOf } from '../consent/code-grant-words.js'
import { needsDoublePress } from '../consent/risk-scale.js'
import type { RiskLevel, SofteningFacts } from '../consent/risk-scale.js'
import type { QuestionChoice, QuestionSpec } from '../shell/question/question-spec.js'
import type { ArchivedCodeGrant } from './site-archive.js'

const KIB = 1024

/** A size a person reads: bytes up to a kilobyte, then one decimal below ten and none above. The Settings page words the same sizes alike. */
export function sizeWords (bytes: number): string {
  if (bytes < KIB) return `${String(bytes)} bytes`
  const units = ['KB', 'MB', 'GB']
  let value = bytes / KIB
  let unit = 0
  while (unit < units.length - 1 && Number(value.toFixed(value < 10 ? 1 : 0)) >= KIB) {
    value /= KIB
    unit += 1
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit] ?? 'GB'}`
}

/** "1 file" or "214 files". */
export const fileCountWords = (count: number): string => `${String(count)} ${count === 1 ? 'file' : 'files'}`

/** Replace the files of `domain` by the folder: the browser storage and permissions are not asked about because they are not touched. */
export function folderReplaceQuestion (domain: string, folderName: string, count: number, size: number): QuestionSpec {
  return {
    kind: 'confirm',
    warning: true,
    title: `Replace the files of ${domain}?`,
    message: `Its files are replaced by the ${fileCountWords(count)} (${sizeWords(size)}) in ${folderName}.`,
    detail: 'Its browser storage and permissions stay as they are. Browser storage from another app, such as a desktop app\'s own database, is not imported.',
    buttons: ['Replace', 'Cancel'],
    cancelId: 1,
    guarded: [0],
    focus: 'dialog'
  }
}

/** What an import may bring in: asked first, so the person says which of the two shapes they hold. */
export function importChoiceQuestion (domain: string): QuestionSpec {
  return {
    kind: 'confirm',
    title: `Import into ${domain}`,
    message: 'What do you want to import?',
    detail: 'An export made by Orivon brings back its files, browser storage and permissions. A folder replaces only its files, such as the data folder of the site\'s desktop app; browser storage from another app is not imported.',
    buttons: ['Export file...', 'Folder...', 'Cancel'],
    cancelId: 2,
    guarded: [0, 1],
    focus: 'dialog'
  }
}

/** What an archive holds, for the question that asks before it replaces what the site keeps. */
export interface ArchiveSummary {
  readonly fileName: string
  readonly files: number
  readonly fileBytes: number
  /** Null when the export carries no browser storage. */
  readonly storage: { readonly cookies: number, readonly databases: number, readonly localStorageItems: number } | null
  /** The ISO time the manifest names; shown as a date when it is one. */
  readonly exportedAt: string
}

const plural = (count: number, one: string, many: string): string => `${String(count)} ${count === 1 ? one : many}`

function dateWords (iso: string): string | undefined {
  const time = Date.parse(iso)
  return Number.isNaN(time) ? undefined : new Date(time).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
}

export function archiveReplaceQuestion (domain: string, archive: ArchiveSummary): QuestionSpec {
  const storage = archive.storage === null
    ? 'Browser storage: not in this export'
    : `Browser storage: ${plural(archive.storage.cookies, 'cookie', 'cookies')}, ${plural(archive.storage.databases, 'database', 'databases')}, ${plural(archive.storage.localStorageItems, 'item', 'items')}`
  const exported = dateWords(archive.exportedAt)
  return {
    kind: 'confirm',
    warning: true,
    title: `Replace what ${domain} keeps?`,
    message: 'Its files and browser storage are replaced by the ones in this export. What it keeps now is lost.',
    detail: [archive.fileName, `Files: ${String(archive.files)} (${sizeWords(archive.fileBytes)})`, storage, ...(exported === undefined ? [] : [`Exported ${exported}`])].join('\n'),
    buttons: ['Replace', 'Cancel'],
    cancelId: 1,
    guarded: [0],
    focus: 'dialog'
  }
}

/** One permission the export held that the site's current version still asks for. */
export interface OfferedPermission {
  readonly capability: string
  /** The words of the key popup's row for it. */
  readonly message: string
  readonly warning: boolean
  readonly risk: RiskLevel
  readonly detail?: string
}

export interface PermissionsOffer {
  readonly rows: readonly OfferedPermission[]
  /** The rows for the code groups the export held, as `archivedCodeOffer` words them; they follow the permission rows. */
  readonly codeChoices?: readonly QuestionChoice[]
  /** The archived codes this browser does not describe: named, with no switch. */
  readonly undescribedCodes?: readonly string[]
  /** How many archived permissions the current version does not ask for. */
  readonly notOffered: number
  /** The kinds of link the site was chosen to open; they are not restored. */
  readonly linkSchemes: readonly string[]
}

/** The most codes named one by one among those this browser does not describe. */
const MAX_UNDESCRIBED_NAMED = 5

const undescribedLines = (codes: readonly string[]): string[] => [
  ...codes.slice(0, MAX_UNDESCRIBED_NAMED).map((code) => `${code} · not described by this browser`),
  ...(codes.length > MAX_UNDESCRIBED_NAMED ? [`${String(codes.length - MAX_UNDESCRIBED_NAMED)} more · not described by this browser`] : [])
]

/** The scores of the sites never lower what a restore shows: anyone can write an export, so it is no sign the person gave these before. */
const NO_SOFTENING: SofteningFacts = { enabled: false, firstPriorityLevel4: false, anyWarning: false }

export interface ArchivedCodeOffer {
  /** The switches, on, in the words of the code prompt: `choices[n]` stands for `rows[n]`. */
  readonly choices: readonly QuestionChoice[]
  readonly rows: readonly CodeGrantRow[]
  /** Archived codes that give no row: the registry defines none of what the archive held of them. */
  readonly undescribed: readonly string[]
}

/**
 * The code groups an archive held that can be given back now: those of its entries which the registry defines, which the site
 * does not hold already and which the registry still has, at most `room` of them. The archive is untrusted, so `plan` (the
 * broker's, for these codes) decides what is real, and only groups the archive named are offered.
 */
export function archivedCodeOffer (archived: readonly ArchivedCodeGrant[], plan: CodeGrantPlan, factsOf: FactsOf, room: number): ArchivedCodeOffer {
  const named = new Map(archived.map((entry) => [entry.code, new Set(entry.groups)]))
  const offered: PlanCode[] = []
  const undescribed: string[] = []
  for (const entry of plan.codes) {
    const wanted = named.get(entry.code)
    if (wanted === undefined) continue
    const groups = entry.groups.filter((candidate) => wanted.has(candidate.id))
    if (!entry.known || groups.length === 0 || factsOf(entry.code) === undefined) {
      undescribed.push(entry.code)
      continue
    }
    const left = groups.filter((candidate) => !candidate.alreadyGranted)
    if (left.length > 0) offered.push({ ...entry, groups: left, declined: false })
  }
  const described = describeCodeGrant(plan.origin, { origin: plan.origin, codes: offered, unasked: true }, factsOf, NO_SOFTENING)
  return { choices: described.choices.slice(0, Math.max(0, room)), rows: described.rows.slice(0, Math.max(0, room)), undescribed }
}

/** A high or severe row is the person's own to switch on: what a file lists is not what the person gave. */
const startsOn = (choice: QuestionChoice): QuestionChoice => choice.fixed !== true && choice.risk !== undefined && needsDoublePress([choice.risk]) ? { ...choice, on: false } : choice

export function permissionsQuestion (domain: string, offer: PermissionsOffer): QuestionSpec {
  const codeChoices = offer.codeChoices ?? []
  const notes = [
    ...(offer.notOffered > 0 ? [`Not offered: ${plural(offer.notOffered, 'permission', 'permissions')} this version does not ask for.`] : []),
    ...undescribedLines(offer.undescribedCodes ?? []),
    ...(offer.linkSchemes.length > 0 ? [`Not restored: the kinds of link it opened (${offer.linkSchemes.join(', ')}); it asks again when it needs them.`] : [])
  ]
  return {
    kind: 'consent',
    warning: offer.rows.some((row) => row.warning),
    title: domain,
    message: `Give ${domain} the permissions this export lists?`,
    ...(notes.length === 0 ? {} : { detail: notes.join('\n') }),
    choices: [...offer.rows.map((row): QuestionChoice => ({ id: row.capability, icon: row.capability, message: row.message, warning: row.warning, risk: row.risk, ...(row.detail === undefined ? {} : { detail: row.detail }), on: true })), ...codeChoices].map(startsOn),
    buttons: ['Give', 'Not now'],
    cancelId: 1,
    guarded: [0, 1],
    // The rows carry the table's level; Give waits for a second press while a high or severe one is on.
    doublePressWhenRisky: [0],
    focus: 'dialog'
  }
}
