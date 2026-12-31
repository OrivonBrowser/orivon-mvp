// The consent a person gave, kept once per computer user (consent.json in the telemetry home), not
// once per profile: one switch for every profile and for source and installed runs alike. Pure; the
// file read and write live in system-store.ts.
import type { ConsentState } from './disclosure.js'

/**
 * Bump on any change to what telemetry sends or to what the notice says about it: the person is asked
 * again, and what was added waits for the answer (`REPORTS_NOTICE_VERSION` says what goes on meanwhile). The
 * notice's bug-report section is not under it: a report is agreed to one at a time, in full view.
 */
export const NOTICE_VERSION = 7

/**
 * The oldest notice whose acceptance still covers every report sent: a notice after it added something apart from the reports, which a person can refuse and keep the rest. An acceptance
 * from here on goes on counting until the person withdraws it, whatever they answer to what was added. Raise it to `NOTICE_VERSION` with any change to what a report holds.
 */
export const REPORTS_NOTICE_VERSION = 6

/** The notice that added the statistics of the sites the default profile lets read whether telemetry is on (`../../resources/default-profile/site-permissions.json`): they follow an acceptance of it, or of a later one. */
export const SITES_NOTICE_VERSION = 7

export type ConsentSource = 'welcome' | 'settings'

export interface ConsentRecord {
  readonly state: ConsentState
  readonly atMs: number
  readonly noticeVersion: number
  readonly source: ConsentSource
  /** Whether the person ever accepted: only then can anything have been sent under an install ID, and so be deleted. */
  readonly everAccepted: boolean
  /** When "Delete my data" was last asked: every profile forgets what it counted before reading on. Absent until then. */
  readonly erasedAtMs?: number
  /** The newest notice the person refused while an earlier acceptance went on counting: what it added is off, and it is not asked again. */
  readonly refusedNotice?: number
}

export const UNDECIDED: ConsentRecord = { state: 'undecided', atMs: 0, noticeVersion: 0, source: 'welcome', everAccepted: false }

/** After a refusal, no surface asks again for this long. */
export const NO_REASK_MS = 183 * 24 * 60 * 60 * 1000

/** Reads consent.json's text; anything unreadable or malformed is no choice at all. */
export function parseConsentRecord (raw: string | undefined): ConsentRecord {
  if (raw === undefined) return UNDECIDED
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return UNDECIDED
  }
  if (typeof data !== 'object' || data === null) return UNDECIDED
  const obj = data as Record<string, unknown>
  if (obj['state'] !== 'accepted' && obj['state'] !== 'declined') return UNDECIDED
  if (typeof obj['atMs'] !== 'number' || !Number.isFinite(obj['atMs'])) return UNDECIDED
  if (typeof obj['noticeVersion'] !== 'number') return UNDECIDED
  const source: ConsentSource = obj['source'] === 'settings' ? 'settings' : 'welcome'
  const everAccepted = obj['state'] === 'accepted' || obj['everAccepted'] === true
  const erasedAtMs = typeof obj['erasedAtMs'] === 'number' && Number.isFinite(obj['erasedAtMs']) ? obj['erasedAtMs'] : undefined
  const refusedNotice = typeof obj['refusedNotice'] === 'number' && Number.isFinite(obj['refusedNotice']) ? obj['refusedNotice'] : undefined
  return { state: obj['state'], atMs: obj['atMs'], noticeVersion: obj['noticeVersion'], source, everAccepted, ...(erasedAtMs === undefined ? {} : { erasedAtMs }), ...(refusedNotice === undefined ? {} : { refusedNotice }) }
}

export function serializeConsentRecord (record: ConsentRecord): string {
  return JSON.stringify(record, null, 2)
}

/** What counts now, for the reports: an acceptance given under a notice that does not cover them, or under one this build does not know, reads as no choice. */
export function effectiveConsent (record: ConsentRecord, noticeVersion: number = NOTICE_VERSION, reportsVersion: number = REPORTS_NOTICE_VERSION): ConsentState {
  if (record.state === 'accepted' && (record.noticeVersion < reportsVersion || record.noticeVersion > noticeVersion)) return 'undecided'
  return record.state
}

/** Whether the person's live acceptance is of `noticeVersion` or a later one, so that it covers what that notice added. */
export function acceptedNotice (record: ConsentRecord, noticeVersion: number): boolean {
  return effectiveConsent(record) === 'accepted' && record.noticeVersion >= noticeVersion
}

/** The record after a No to a changed notice: an earlier acceptance that covers the reports goes on, with the new notice refused. Undefined when there is none, so the No is one to everything. */
export function refuseUpdate (record: ConsentRecord, noticeVersion: number = NOTICE_VERSION): ConsentRecord | undefined {
  if (effectiveConsent(record, noticeVersion) !== 'accepted' || record.noticeVersion >= noticeVersion) return undefined
  return { ...record, refusedNotice: noticeVersion }
}

export function recordChoice (state: 'accepted' | 'declined', atMs: number, source: ConsentSource, noticeVersion: number = NOTICE_VERSION, previous: ConsentRecord = UNDECIDED): ConsentRecord {
  return { state, atMs, noticeVersion, source, everAccepted: state === 'accepted' || previous.everAccepted, ...(previous.erasedAtMs === undefined ? {} : { erasedAtMs: previous.erasedAtMs }) }
}

/** Whether any surface may put the question to the person now. */
export function mayAskAgain (record: ConsentRecord, nowMs: number, noticeVersion: number = NOTICE_VERSION): boolean {
  const state = effectiveConsent(record, noticeVersion)
  if (state === 'undecided') return true
  if (state === 'accepted') return false
  return nowMs - record.atMs >= NO_REASK_MS
}

/** The welcome screen's box: shown only while the system consent is open and no refusal is recent. */
export function shouldOfferAtWelcome (record: ConsentRecord, nowMs: number, noticeVersion: number = NOTICE_VERSION): boolean {
  return effectiveConsent(record, noticeVersion) === 'undecided' && mayAskAgain(record, nowMs, noticeVersion)
}

/** One plain sentence for each notice version that changed what is sent, shown to a person who agreed to an older one. */
export const NOTICE_CHANGES: Readonly<Record<number, string>> = {
  4: 'The usage report names your country, from your time zone, instead of EU, US or other, and both reports are also sent when Orivon starts.',
  5: 'The usage report also names the app your installer was named for, if it was named for one, such as freetube.',
  6: 'A new packages report names the integration packages you added through a Featured site, whether each is still installed, and on how many days of the month you used it. A site you allow can also get an id for this computer, made from your install ID and different for every site.',
  7: 'Orivon Search (search.orivon.eth), our search engine, also turns its own statistics on: the words searched there, the results it showed and the ones opened, under a random number and never under your install ID. You can turn them off on its page.'
}

/** Said with the changes when a No would leave an earlier acceptance as it is (`refuseUpdate`). */
export const REFUSAL_KEEPS_EARLIER = 'If you deny, only this is refused: what you agreed to before goes on as it is, until you turn it off in Settings.'

/**
 * An acceptance given under an older notice is asked again at the next start, once for each notice; a refusal waits out its six months.
 * One given under a newer notice (a newer build shares this file) is left alone: this build sends nothing under it.
 */
export function renewalDue (record: ConsentRecord, noticeVersion: number = NOTICE_VERSION): boolean {
  return record.state === 'accepted' && Math.max(record.noticeVersion, record.refusedNotice ?? 0) < noticeVersion
}

/** The sentences for the versions after the one the person agreed to, up to the current one, oldest first. */
export function changesSince (record: ConsentRecord, noticeVersion: number = NOTICE_VERSION, changes: Readonly<Record<number, string>> = NOTICE_CHANGES): string[] {
  const lines: string[] = []
  for (let version = record.noticeVersion + 1; version <= noticeVersion; version++) {
    const line = changes[version]
    if (line !== undefined) lines.push(line)
  }
  return lines
}
