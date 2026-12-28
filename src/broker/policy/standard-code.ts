// The standard-code grammar and the rules that follow from it: what a code
// names, which provided code serves which requested one, and who may define
// one. The grammar is documented in docs/architecture/capability-api.md
// (section `orivon.use`); governance in docs/architecture/standard-boundary-module.md.

/** A code taken apart. `profile` and `definer` are absent when the code has none. */
export interface ParsedStandardCode {
  readonly name: string
  readonly major: number
  readonly minor: number
  readonly profile?: string
  readonly definer?: string
}

/** Who is installing a module: Orivon's own registry, or a third party at an address. */
export interface CodeInstaller {
  readonly official: boolean
  /** The origin the module is installed from (`https://bisq.eth`), when it has one. */
  readonly host?: string
}

const MAX_CODE_LENGTH = 96
const NAME_SEGMENT = /^[A-Z][A-Z0-9]*$/
const PROFILE = /^[A-Z][A-Z0-9]*$/
const NUMBER_SEGMENT = /^(?:0|[1-9][0-9]{0,2})$/
const ALL_DIGITS = /^[0-9]+$/
const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/
const GROUP_ID = /^[a-z][a-z0-9-]{0,31}$/

/** How many codes are kept read. A profile meets a few hundred; past this the record starts again, so nothing a site sends can grow it. */
const KEPT_CODES = 2000
const kept = new Map<string, ParsedStandardCode | null>()

/** Splits `NAME_MAJOR_MINOR[_PROFILE][@definer]`; null for anything else. A start asks about the same few codes thousands of times, so an answer is kept. */
export function parseStandardCode (text: string): ParsedStandardCode | null {
  if (typeof text !== 'string' || text.length === 0 || text.length > MAX_CODE_LENGTH) return null
  const known = kept.get(text)
  if (known !== undefined) return known
  const parsed = readCode(text)
  if (parsed !== null) Object.freeze(parsed)
  if (kept.size >= KEPT_CODES) kept.clear()
  kept.set(text, parsed)
  return parsed
}

function readCode (text: string): ParsedStandardCode | null {
  const at = text.indexOf('@')
  const base = at === -1 ? text : text.slice(0, at)
  const definer = at === -1 ? undefined : text.slice(at + 1)
  if (definer !== undefined && !isDefiner(definer)) return null

  const segments = base.split('_')
  const first = segments.findIndex((segment) => ALL_DIGITS.test(segment))
  if (first < 1) return null
  const nameSegments = segments.slice(0, first)
  if (!nameSegments.every((segment) => NAME_SEGMENT.test(segment))) return null
  const [majorText, minorText, profile, ...rest] = segments.slice(first)
  if (majorText === undefined || minorText === undefined || rest.length > 0) return null
  if (!NUMBER_SEGMENT.test(majorText) || !NUMBER_SEGMENT.test(minorText)) return null
  if (profile !== undefined && !PROFILE.test(profile)) return null

  return {
    name: nameSegments.join('_'),
    major: Number(majorText),
    minor: Number(minorText),
    ...(profile === undefined ? {} : { profile }),
    ...(definer === undefined ? {} : { definer })
  }
}

/** The canonical text of a parsed code; `parseStandardCode(formatStandardCode(p))` gives `p` back. */
export function formatStandardCode (code: ParsedStandardCode): string {
  const profile = code.profile === undefined ? '' : `_${code.profile}`
  const definer = code.definer === undefined ? '' : `@${code.definer}`
  return `${code.name}_${code.major}_${code.minor}${profile}${definer}`
}

/** The module a code belongs to: the code without the profile a row may list, or undefined when it is not a code. */
export function moduleCodeOf (code: string): string | undefined {
  const parsed = parseStandardCode(code)
  if (parsed === null) return undefined
  return formatStandardCode({ name: parsed.name, major: parsed.major, minor: parsed.minor, ...(parsed.definer === undefined ? {} : { definer: parsed.definer }) })
}

/** True for the shape of a group name; a module may still not use a reserved one (`validate-module.ts`). */
export function isGroupId (text: string): boolean {
  return typeof text === 'string' && GROUP_ID.test(text)
}

/** True for a well-formed code with no definer: the codes only Orivon's registry defines. */
export function isOfficialCode (text: string): boolean {
  const code = parseStandardCode(text)
  return code !== null && code.definer === undefined
}

/**
 * Whether an integration providing `provided` serves a site that asked for
 * `requested`: same name and definer, same MAJOR; at MAJOR 0 the same MINOR,
 * above it a MINOR at least as high. A code with no profile serves the codes
 * that name one of its profiles; a profile serves only itself.
 */
export function satisfiesCode (provided: string, requested: string): boolean {
  const have = parseStandardCode(provided)
  const want = parseStandardCode(requested)
  if (have === null || want === null) return false
  if (have.name !== want.name || have.definer !== want.definer || have.major !== want.major) return false
  if (have.profile !== undefined && have.profile !== want.profile) return false
  return have.major === 0 ? have.minor === want.minor : have.minor >= want.minor
}

/**
 * Governance: a bare code only from Orivon's registry, and `CODE@definer` only
 * from an installer whose https origin is the definer itself. A subdomain, a
 * port, another scheme or a content address never matches.
 */
export function mayDefine (text: string, installer: CodeInstaller): boolean {
  const code = parseStandardCode(text)
  if (code === null) return false
  if (code.definer === undefined) return installer.official
  if (installer.host === undefined) return false
  let url: URL
  try {
    url = new URL(installer.host)
  } catch {
    return false
  }
  return url.protocol === 'https:' && url.port === '' && url.hostname === code.definer
}

function isDefiner (text: string): boolean {
  const labels = text.split('.')
  if (labels.length < 2 || !labels.every((label) => label.length <= 63 && DNS_LABEL.test(label))) return false
  return !ALL_DIGITS.test(labels[labels.length - 1] ?? '')
}
