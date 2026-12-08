// What telemetry keeps of the integration packages a person added through a site the browser lists as Featured: which are
// installed now, and on which days of the month each was used. A package is "used" on a UTC day when one of its integrations
// answered a call the browser asked of it (a page's use of a code, or the address of a protocol the integration serves), or its
// package page opened that day; the main process says when (`src/main/integrations/package-use.ts`), this file only keeps the days.
// Pure: no clock of its own, no I/O. Kept with the rest of a profile's local statistics (store.ts) and erased with them.
import { isPackageName, isReservedPackageName } from '../integrations/package-name.js'
import { periodOf, type Period } from './accounting.js'

/** The server refuses a report naming more packages than this. */
export const MAX_REPORTED_PACKAGES = 200

/** One package in one month: whether it is installed, and the UTC days of the month it was used on (1 to 31, ascending, each once). */
export interface PackageMonth {
  readonly installed: boolean
  readonly days: readonly number[]
}

/** By period, then by package name. */
export type PackageUse = Readonly<Record<Period, Readonly<Record<string, PackageMonth>>>>

export const initialPackageUse: PackageUse = {}

/** A name the server accepts: a package name, and never one of the browser's own. */
export function isReportableName (name: string): boolean {
  return isPackageName(name) && !isReservedPackageName(name)
}

function withMonth (use: PackageUse, period: Period, month: Readonly<Record<string, PackageMonth>>): PackageUse {
  return { ...use, [period]: month }
}

/** Whether `name` already holds the UTC day of `atMs`: the common case of a busy package, answered with no further look. */
export function usedToday (use: PackageUse, name: string, atMs: number): boolean {
  return use[periodOf(atMs)]?.[name]?.days.includes(new Date(atMs).getUTCDate()) === true
}

/** Notes that `name` was used on the UTC day of `atMs`, once per day. A new name is refused once the month holds the most the server takes. The same object when nothing changes. */
export function noteUsed (use: PackageUse, name: string, atMs: number): PackageUse {
  if (!isReportableName(name)) return use
  const period = periodOf(atMs)
  const day = new Date(atMs).getUTCDate()
  const month = use[period] ?? {}
  const held = month[name]
  if (held === undefined && Object.keys(month).length >= MAX_REPORTED_PACKAGES) return use
  if (held !== undefined && held.installed && held.days.includes(day)) return use
  const days = held === undefined || !held.days.includes(day) ? [...held?.days ?? [], day].sort((a, b) => a - b) : held.days
  // A package used now is installed now: whoever calls checked that.
  return withMonth(use, period, { ...month, [name]: { installed: true, days } })
}

/**
 * Brings the running month in line with what is installed: a package that is, is listed (with no days yet when it was never used), and one that
 * is not any more stays listed as not installed with the days it had, for the rest of the month. A later month starts with the installed ones only.
 * The same object when nothing changes.
 */
export function syncInstalled (use: PackageUse, installed: readonly string[], atMs: number): PackageUse {
  const period = periodOf(atMs)
  const month = use[period] ?? {}
  const now = new Set(installed.filter(isReportableName))
  let next = month
  for (const [name, held] of Object.entries(month)) {
    if (held.installed !== now.has(name)) next = { ...next, [name]: { ...held, installed: now.has(name) } }
  }
  for (const name of [...now].sort()) {
    if (month[name] !== undefined || Object.keys(next).length >= MAX_REPORTED_PACKAGES) continue
    next = { ...next, [name]: { installed: true, days: [] } }
  }
  return next === month ? use : withMonth(use, period, next)
}

/** The newest `keep` periods: an older month has been reported and is not needed again. */
export function prunePackagePeriods (use: PackageUse, keep: number): PackageUse {
  const periods = Object.keys(use).sort()
  if (periods.length <= keep) return use
  const kept: Record<Period, Readonly<Record<string, PackageMonth>>> = {}
  for (const period of periods.slice(periods.length - keep)) kept[period] = use[period] ?? {}
  return kept
}

/** Whether `period` names any package. A report with none says nothing, so none is sent. */
export function hasPackageData (use: PackageUse, period: Period): boolean {
  return Object.keys(use[period] ?? {}).length > 0
}

const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/

function isRecord (value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function monthOf (raw: unknown): Readonly<Record<string, PackageMonth>> {
  if (!isRecord(raw)) return {}
  const month: Record<string, PackageMonth> = {}
  for (const [name, entry] of Object.entries(raw)) {
    if (Object.keys(month).length >= MAX_REPORTED_PACKAGES) break
    if (!isReportableName(name) || !isRecord(entry) || typeof entry['installed'] !== 'boolean' || !Array.isArray(entry['days'])) continue
    const days = [...new Set(entry['days'].filter((day): day is number => Number.isInteger(day) && day >= 1 && day <= 31))].sort((a, b) => a - b)
    month[name] = { installed: entry['installed'], days }
  }
  return month
}

/** What a stored file says, read as strictly as it is written: whatever does not read is dropped, never the whole file's reason to fail. */
export function parsePackageUse (raw: unknown): PackageUse {
  if (!isRecord(raw)) return initialPackageUse
  const use: Record<Period, Readonly<Record<string, PackageMonth>>> = {}
  for (const [period, month] of Object.entries(raw)) {
    if (PERIOD.test(period)) use[period] = monthOf(month)
  }
  return use
}
