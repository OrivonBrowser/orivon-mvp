// `capabilities.native`: the programs a page-hosted integration may run, each described whole. Same stance as manifest.ts: THE INPUT IS
// ADVERSARIAL, every check REJECTS rather than repairs, and every rejection reason is developer-facing. Only an integration's declaration may
// name it (`./capabilities.ts`); what the running browser allows is `src/main/native/`'s.

import type { NativeCapability, NativeProgram } from '../../contracts/index.js'
import { ownProperty } from '../../broker/policy/own-property.js'
import { describeValue, extraKey, isAny, isRecord, reject } from './manifest.js'

/** The parity guard (scripts/guards/manifest-parity.mjs) reads these lists against the contract's interfaces. */
const NATIVE_CAPABILITY_KEYS = ['programs']
const NATIVE_PROGRAM_KEYS = ['name', 'title', 'file', 'places', 'commands', 'slots', 'env', 'refuseWhile']

const NAME = /^[a-z][a-z0-9-]{0,63}$/
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_()]{0,127}$/
const ABSOLUTE = /^(\/|~\/|[A-Za-z]:\\|\\\\)/
const REGISTRY = /^(HKLM|HKCU|HKEY_LOCAL_MACHINE|HKEY_CURRENT_USER)\\/i
const SLOT = /^\{([^{}]+)\}$/
const MAX_PROGRAMS = 4
const MAX_PLACES = 8
const MAX_COMMANDS = 8
const MAX_ARGS = 64
const MAX_NAMES = 64
const MAX_TEXT = 4096

/** Whether `value` holds a control character, a direction mark or a zero byte, none of which a title, a file or a path is written with. */
const unprintable = (value: string): boolean => /[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/.test(value)

function text (value: unknown, path: string, max: number): string {
  if (typeof value !== 'string' || value === '' || value.length > max || unprintable(value)) {
    reject(`${path} must be plain text of 1 to ${String(max)} characters, got ${describeValue(value)}`)
  }
  return value as string
}

function record (value: unknown, path: string, max: number, name: RegExp): Array<[string, unknown]> {
  if (!isRecord(value)) reject(`${path} must be an object, got ${describeValue(value)}`)
  const entries = Object.entries(value as Record<string, unknown>)
  if (entries.length === 0 || entries.length > max) reject(`${path} must name 1 to ${String(max)} entries`)
  for (const [key] of entries) if (!name.test(key)) reject(`${path} has a name that is not lower-case letters, digits and hyphens: ${describeValue(key)}`)
  return entries
}

function list (value: unknown, path: string, max: number, each: (item: unknown, at: string) => string, min = 0): string[] {
  if (!Array.isArray(value)) reject(`${path} must be an array, got ${describeValue(value)}`)
  const items = value as unknown[]
  if (items.length < min || items.length > max) reject(`${path} must hold ${String(min)} to ${String(max)} entries`)
  return items.map((item, index) => each(item, `${path}[${String(index)}]`))
}

function readProgram (raw: unknown, path: string): NativeProgram {
  if (!isRecord(raw)) reject(`${path} must be an object, got ${describeValue(raw)}`)
  const given = raw as Record<string, unknown>
  const extra = extraKey(given, NATIVE_PROGRAM_KEYS)
  if (extra !== null) reject(`${path} has an unrecognised field: ${describeValue(extra)}`)
  const field = (key: string): unknown => ownProperty(given, key, isAny)

  const name = text(field('name'), `${path}.name`, 64)
  if (!NAME.test(name)) reject(`${path}.name must be lower-case letters, digits and hyphens, starting with a letter: ${describeValue(name)}`)
  const file = text(field('file'), `${path}.file`, 255)
  // A file name, never a path: a `-` first would read as an option to whatever lists it.
  if (/[/\\:]/.test(file) || file === '.' || file === '..' || file.startsWith('-')) reject(`${path}.file must be a file name, never a path: ${describeValue(file)}`)

  const slotsRaw = field('slots')
  const slots = slotsRaw === undefined
    ? undefined
    : Object.fromEntries(record(slotsRaw, `${path}.slots`, MAX_NAMES, NAME).map(([slot, kind]) => {
      if (kind !== 'word' && kind !== 'file') reject(`${path}.slots.${slot} must be "word" or "file", got ${describeValue(kind)}`)
      return [slot, kind as 'word' | 'file']
    }))

  const commands = Object.fromEntries(record(field('commands'), `${path}.commands`, MAX_COMMANDS, NAME).map(([command, args]) => [
    command,
    list(args, `${path}.commands.${command}`, MAX_ARGS, (item, at) => {
      if (typeof item !== 'string' || item.length > MAX_TEXT || item.includes('\0')) reject(`${at} must be an argument of at most ${String(MAX_TEXT)} characters`)
      const slot = SLOT.exec(item as string)?.[1]
      if (slot !== undefined && (slots === undefined || !Object.hasOwn(slots, slot))) reject(`${at} names a slot that slots does not declare: ${describeValue(item)}`)
      return item as string
    })
  ]))

  const folder = (item: unknown, at: string): string => {
    const value = text(item, at, MAX_TEXT)
    if (!ABSOLUTE.test(value)) reject(`${at} must be an absolute folder, or start with ~/: ${describeValue(value)}`)
    return value
  }
  const places = field('places')
  const env = field('env')
  const refuseWhile = field('refuseWhile')
  return {
    name,
    title: text(field('title'), `${path}.title`, 60),
    file,
    ...(places === undefined ? {} : { places: list(places, `${path}.places`, MAX_PLACES, folder, 1) }),
    commands,
    ...(slots === undefined ? {} : { slots }),
    ...(env === undefined ? {} : { env: list(env, `${path}.env`, MAX_NAMES, (item, at) => {
      if (typeof item !== 'string' || !ENV_NAME.test(item)) reject(`${at} must be the name of an environment variable, got ${describeValue(item)}`)
      return item as string
    }) }),
    ...(refuseWhile === undefined ? {} : { refuseWhile: list(refuseWhile, `${path}.refuseWhile`, MAX_NAMES, (item, at) => {
      const value = text(item, at, MAX_TEXT)
      if (!ABSOLUTE.test(value) && !REGISTRY.test(value)) reject(`${at} must be an absolute path, one starting with ~/, or a Windows registry key: ${describeValue(value)}`)
      return value
    }) })
  }
}

export function readNative (raw: unknown, path: string): NativeCapability {
  if (!isRecord(raw)) reject(`${path} must be an object, got ${describeValue(raw)}`)
  const given = raw as Record<string, unknown>
  const extra = extraKey(given, NATIVE_CAPABILITY_KEYS)
  if (extra !== null) reject(`${path} has an unrecognised field: ${describeValue(extra)}`)
  const programs = ownProperty(given, 'programs', isAny)
  if (!Array.isArray(programs) || programs.length === 0 || programs.length > MAX_PROGRAMS) reject(`${path}.programs must name 1 to ${String(MAX_PROGRAMS)} programs`)
  const read = (programs as unknown[]).map((program, index) => readProgram(program, `${path}.programs[${String(index)}]`))
  if (new Set(read.map((program) => program.name)).size !== read.length) reject(`${path}.programs names a program twice`)
  return { programs: read }
}
