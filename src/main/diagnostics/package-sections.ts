// What a package adds to the bug report: a section under its own name, a small object of counts and states that its main side registers and that is read each time a report is made. Core
// names no package here: a package says its name when it registers, and the report lists the sections under one key, ordered by that name.
//
// A section is the package's own reading and is held to the rules of every value of a report: only finite numbers, switches and short fixed words (letters, digits, `.`, `_` and `-`, so no address,
// path, name with a scheme or sentence can be one), a few levels deep, a few dozen keys and a couple of kilobytes in all. A section that breaks a rule or whose reader throws is left out, and the log says
// once why (never what the section held): a report that cannot read a package is still a report. What stays is scrubbed of every noted secret, as every value of a report is.
import { scrubDeep } from './secret-scrub.js'

/** A value of a section: a count or a measure, a switch, or a fixed word. Never a list: a report states what the package counted, not what a site asked. */
export type SectionValue = number | boolean | string | { readonly [key: string]: SectionValue }

/** One package's section: groups of counts and states. */
export interface ReportSection {
  readonly [key: string]: SectionValue
}

/** Reads the section as it stands now. It may throw: the section is then left out of the report. */
export type SectionReader = () => ReportSection

/** What a section may hold; a section over any of these is left out whole, never cut. */
export const SECTION_LIMITS = {
  /** Packages that may have a section at once. */
  sections: 64,
  /** Levels of objects in a section, the section itself the first. */
  depth: 4,
  keysPerObject: 24,
  /** Keys in all, at every level. */
  keys: 64,
  /** The longest key, and the longest word. */
  keyText: 32,
  text: 32,
  /** The section as JSON. */
  bytes: 2048
} as const

const PACKAGE_NAME = /^[a-z][a-z0-9-]{0,31}$/
const KEY = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/
const WORD = /^[A-Za-z0-9._-]{1,32}$/

const readers = new Map<string, SectionReader>()
/** What the log has already said about each section, so a report made again does not say it again. */
const told = new Set<string>()

function tell (name: string, why: string): void {
  if (told.has(`${name} ${why}`)) return
  told.add(`${name} ${why}`)
  console.log(`[report] the section of package ${name} is left out: ${why}`)
}

/** A copy of `value` if it is an object of the allowed shape within the limits, or undefined. */
function copyOf (value: unknown, level: number, budget: { keys: number }): ReportSection | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value) || level > SECTION_LIMITS.depth) return undefined
  const proto: unknown = Object.getPrototypeOf(value)
  if (proto !== Object.prototype && proto !== null) return undefined
  const entries = Object.entries(value)
  if (entries.length > SECTION_LIMITS.keysPerObject) return undefined
  budget.keys += entries.length
  if (budget.keys > SECTION_LIMITS.keys) return undefined
  const copy: Record<string, SectionValue> = {}
  for (const [key, entry] of entries) {
    if (!KEY.test(key)) return undefined
    if (typeof entry === 'boolean' || (typeof entry === 'number' && Number.isFinite(entry)) || (typeof entry === 'string' && WORD.test(entry))) {
      copy[key] = entry
      continue
    }
    const inner = copyOf(entry, level + 1, budget)
    if (inner === undefined) return undefined
    copy[key] = inner
  }
  return copy
}

/** The section `value` is, within the limits, or undefined. */
export function boundedSection (value: unknown): ReportSection | undefined {
  const copy = copyOf(value, 1, { keys: 0 })
  return copy === undefined || Buffer.byteLength(JSON.stringify(copy)) > SECTION_LIMITS.bytes ? undefined : copy
}

/** `sections` as a report states them: each within the limits (one that is not is left out) and by package name in order. A reader that knows more than a section may hold cannot put it in a report. */
export function statedSections (sections: Readonly<Record<string, unknown>>): Readonly<Record<string, ReportSection>> {
  const stated: Record<string, ReportSection> = {}
  for (const name of Object.keys(sections).sort()) {
    const section = boundedSection(sections[name])
    if (section !== undefined) stated[name] = section
  }
  return stated
}

/**
 * Registers `read` as the section of the package `name` (lower-case letters, digits and hyphens, a letter first), in place of the one it registered before. Answers whether it was taken: a name that
 * is not one, or a sixty-fifth package, is refused and the log says so.
 */
export function registerReportSection (name: string, read: SectionReader): boolean {
  if (!PACKAGE_NAME.test(name)) {
    console.log('[report] a section was refused: its package name is not one')
    return false
  }
  if (!readers.has(name) && readers.size >= SECTION_LIMITS.sections) {
    tell(name, 'too many packages have a section')
    return false
  }
  readers.set(name, read)
  return true
}

/** The sections as they stand now, by package name in order, for the `packages` key of a report. A section that cannot be read, or breaks a limit, is absent; nothing here throws. */
export function packageSections (): Readonly<Record<string, ReportSection>> {
  const sections: Record<string, ReportSection> = {}
  for (const name of [...readers.keys()].sort()) {
    const read = readers.get(name)
    if (read === undefined) continue
    let section: ReportSection | undefined
    try {
      section = boundedSection(read())
    } catch {
      tell(name, 'its reader threw')
      continue
    }
    if (section === undefined) tell(name, 'it is not within the limits of a section')
    else sections[name] = scrubDeep(section)
  }
  return sections
}

/** Forgets every section and what the log said of them; for a test. */
export function clearReportSections (): void {
  readers.clear()
  told.clear()
}
