// What a package adds to the bug report: a section under its own name, a small object of counts and states that its main side registers and that is read each time a report is made. Core
// names no package here: a package says its name when it registers, and the report lists the sections under one key, ordered by that name. Only a package's main side, shipped code, registers a section.
//
// The guard closes keys and words. A package registers, with its reader, every key and every string value its section may hold (letters, digits, `_` and `-`, so no host, address, path or sentence can be
// declared); a key or a string that is not in that list leaves the section out. A number is a count or a measure: the guard checks only that it is finite, so a number that would identify something (a block,
// a port, a chain id) is the reader's to keep out, and a section that states one breaks the privacy notice. Beyond the words, a section is held to a few levels deep, a few dozen keys and a couple of
// kilobytes in all. A package may also say its section in sentences (`PlainWords`), built from the stated section alone, which the form and the copied text show. A section that breaks a rule, holds a noted secret, or whose reader throws is left out whole, and the log says once why (never what the section held): a report that cannot read a
// package is still a report.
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
const WORD = /^[A-Za-z0-9_-]{1,32}$/

const NOT_WITHIN = 'it is not within the limits of a section'
const NOT_DECLARED = 'it holds a key or a word its package did not declare'

/**
 * A package's section said in sentences, for the report form and "Copy as text". `lines` is shipped code that reads the section as the report states it, so it says nothing the section does not hold.
 */
export interface PlainWords {
  readonly title: string
  readonly lines: (section: ReportSection) => readonly string[]
}

/** A registered section: how to read it, every key and word it may hold, and how it reads in sentences. */
interface Registered {
  readonly read: SectionReader
  readonly words: readonly string[]
  readonly plain: PlainWords | undefined
}

const registered = new Map<string, Registered>()
/** What the log has already said about each section, so a report made again does not say it again. */
const told = new Set<string>()

function tell (name: string, why: string): void {
  if (told.has(`${name} ${why}`)) return
  told.add(`${name} ${why}`)
  console.log(`[report] the section of package ${name} is left out: ${why}`)
}

/** What `copyOf` counts and notes as it goes: the keys so far, and whether it met a key or a word that was not declared. */
interface Budget {
  keys: number
  undeclared: boolean
}

/** A copy of `value` if it is an object of the allowed shape within the limits and holds only the keys and words in `words`, or undefined. */
function copyOf (value: unknown, level: number, budget: Budget, words: readonly string[]): ReportSection | undefined {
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
    if (!words.includes(key)) {
      budget.undeclared = true
      return undefined
    }
    if (typeof entry === 'boolean' || (typeof entry === 'number' && Number.isFinite(entry))) {
      copy[key] = entry
      continue
    }
    if (typeof entry === 'string') {
      if (!WORD.test(entry) || !words.includes(entry)) {
        budget.undeclared = true
        return undefined
      }
      copy[key] = entry
      continue
    }
    const inner = copyOf(entry, level + 1, budget, words)
    if (inner === undefined) return undefined
    copy[key] = inner
  }
  return copy
}

/** The section `value` is, within the limits and the keys and words in `words`, or the words that say why it is not. */
function readingOf (value: unknown, words: readonly string[]): ReportSection | string {
  const budget: Budget = { keys: 0, undeclared: false }
  const copy = copyOf(value, 1, budget, words)
  if (copy === undefined) return budget.undeclared ? NOT_DECLARED : NOT_WITHIN
  return Buffer.byteLength(JSON.stringify(copy)) > SECTION_LIMITS.bytes ? NOT_WITHIN : copy
}

/** The section `value` is, within the limits and holding only the keys and words in `words`, or undefined. */
export function boundedSection (value: unknown, words: readonly string[]): ReportSection | undefined {
  const reading = readingOf(value, words)
  return typeof reading === 'string' ? undefined : reading
}

/**
 * `sections` as a report states them: each within the limits and the words its package registered (one that is not, or whose package registered none, is left out, and the log says why) and by package
 * name in order. A reader that knows more than a section may hold cannot put it in a report.
 */
export function statedSections (sections: Readonly<Record<string, unknown>>): Readonly<Record<string, ReportSection>> {
  const stated: Record<string, ReportSection> = {}
  for (const name of Object.keys(sections).sort()) {
    const words = registered.get(name)?.words
    if (words === undefined) {
      tell(name, 'its package registered no section')
      continue
    }
    const reading = readingOf(sections[name], words)
    if (typeof reading === 'string') tell(name, reading)
    else stated[name] = reading
  }
  return stated
}

/**
 * Registers `read` as the section of the package `name` (lower-case letters, digits and hyphens, a letter first), in place of the one it registered before. `words` is every key and every string value
 * the section may hold, each of letters, digits, `_` and `-` (at most 32): a section that holds any other is left out. Answers whether it was taken: a name that is not one, a word that is not
 * one, or a sixty-fifth package, is refused and the log says so.
 */
export function registerReportSection (name: string, read: SectionReader, words: readonly string[], plain?: PlainWords): boolean {
  if (!PACKAGE_NAME.test(name)) {
    console.log('[report] a section was refused: its package name is not one')
    return false
  }
  if (!words.every((word) => WORD.test(word))) {
    tell(name, 'a word it declares is not a plain word')
    return false
  }
  if (!registered.has(name) && registered.size >= SECTION_LIMITS.sections) {
    tell(name, 'too many packages have a section')
    return false
  }
  registered.set(name, { read, words: [...words], plain })
  return true
}

/** The sections as they stand now, by package name in order, for the `packages` key of a report. A section that cannot be read, or breaks a limit, is absent; nothing here throws. */
export function packageSections (): Readonly<Record<string, ReportSection>> {
  const sections: Record<string, ReportSection> = {}
  for (const name of [...registered.keys()].sort()) {
    const own = registered.get(name)
    if (own === undefined) continue
    let reading: ReportSection | string
    try {
      reading = readingOf(own.read(), own.words)
    } catch {
      tell(name, 'its reader threw')
      continue
    }
    if (typeof reading === 'string') {
      tell(name, reading)
      continue
    }
    if (JSON.stringify(scrubDeep(reading)) !== JSON.stringify(reading)) {
      tell(name, 'it held a noted secret')
      continue
    }
    sections[name] = reading
  }
  return sections
}

/** The sentences of each section of `stated` whose package gave some, by package name in order. A section whose sentences cannot be made has none; nothing here throws. */
export function plainSections (stated: Readonly<Record<string, ReportSection>>): ReadonlyArray<{ readonly title: string, readonly lines: readonly string[] }> {
  const said: Array<{ title: string, lines: readonly string[] }> = []
  for (const [name, section] of Object.entries(stated)) {
    const plain = registered.get(name)?.plain
    if (plain === undefined) continue
    try {
      const lines = plain.lines(section)
      if (lines.length > 0) said.push({ title: plain.title, lines: [...lines] })
    } catch {
      tell(name, 'its sentences could not be made')
    }
  }
  return said
}

/** Forgets every section and what the log said of them; for a test. */
export function clearReportSections (): void {
  registered.clear()
  told.clear()
}
