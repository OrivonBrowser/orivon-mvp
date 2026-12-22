// `capabilities.native`: the programs a declaration may run, each described whole. Only a network node's declaration may name them
// (./integration-capabilities.ts) and no site's manifest (./capabilities.ts). Adversarial input, rejected and never repaired, as the rest of the reader.

import type { NativeCapability, NativeProgram } from '../../contracts/index.js'
import { UNSAFE_TEXT_CHARS, describeValue, extraKey, isRecord, reject } from './manifest.js'

const PROGRAM_KEYS = ['name', 'title', 'file', 'places', 'commands', 'slots', 'env', 'refuseWhile']

/** The grammar of `IntegrationBase.id`, for a program's name, a command's and a slot's. */
const NAME = /^[a-z][a-z0-9-]{0,39}$/
/** A file name: no separator, and no leading dot, so it can name neither a path nor the folder above. */
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/
/** An argument that is exactly this is filled at the connect. Braces anywhere else are the argument's own text. */
const SLOT_ARGUMENT = /^\{([a-z][a-z0-9-]{0,39})\}$/
/** A folder from the root of a disk or from the person's home. */
const PLACE = /^(?:\/|~\/|[A-Za-z]:[\\/])/

/** A folder, file or Windows registry key that is looked for: nothing relative, which would be read from wherever the browser runs. */
const REFUSAL = /^(?:\/|~\/|[A-Za-z]:[\\/]|\\\\|(?:HKLM|HKCU|HKEY_LOCAL_MACHINE|HKEY_CURRENT_USER)\\)/i

const MAX_PROGRAMS = 4
const MAX_COMMANDS = 8
const MAX_PLACES = 8
const MAX_SLOTS = 8
const MAX_ARGUMENTS = 64
const MAX_ARGUMENT_LENGTH = 4096
const MAX_ENV = 32
const MAX_REFUSALS = 16
const MAX_PATH_LENGTH = 260
const MAX_TITLE_LENGTH = 60

const record = (raw: unknown, at: string): Record<string, unknown> => isRecord(raw) ? raw : reject(`${at} must be an object, got ${describeValue(raw)}`)

const list = (raw: unknown, at: string, min: number, max: number): readonly unknown[] => {
  if (!Array.isArray(raw)) reject(`${at} must be an array, got ${describeValue(raw)}`)
  if (raw.length < min || raw.length > max) reject(`${at} must hold ${String(min)} to ${String(max)} entries, not ${String(raw.length)}`)
  return raw as readonly unknown[]
}

const matching = (raw: unknown, at: string, pattern: RegExp, what: string): string =>
  typeof raw === 'string' && pattern.test(raw) ? raw : reject(`${at} must be ${what}, got ${describeValue(raw)}`)

/** Plain text of 1 to `max` characters with nothing that hides, reorders or breaks a line. */
function plain (raw: unknown, at: string, max: number): string {
  if (typeof raw !== 'string' || raw.trim() === '' || raw.length > max || raw.search(UNSAFE_TEXT_CHARS) !== -1) {
    reject(`${at} must be plain text of 1 to ${String(max)} characters, got ${describeValue(raw)}`)
  }
  return raw as string
}

/** An object of at most `max` members, each named by the grammar of a name, each read by `read`. */
function named<T> (raw: unknown, at: string, min: number, max: number, read: (value: unknown, at: string) => T): Record<string, T> {
  const entries = Object.entries(record(raw, at))
  if (entries.length < min || entries.length > max) reject(`${at} must hold ${String(min)} to ${String(max)} members, not ${String(entries.length)}`)
  return Object.fromEntries(entries.map(([key, value]) => {
    matching(key, `${at} member name`, NAME, 'a lower-case letter, then lower-case letters, digits and hyphens')
    return [key, read(value, `${at}.${key}`)]
  }))
}

function readPlace (raw: unknown, at: string): string {
  const place = plain(raw, at, MAX_PATH_LENGTH)
  if (!PLACE.test(place) || place.split(/[\\/]/).includes('..')) reject(`${at} must be a folder from the root of a disk or from "~/", with no "..", got ${describeValue(place)}`)
  return place
}

function readRefusal (raw: unknown, at: string): string {
  const path = plain(raw, at, MAX_PATH_LENGTH)
  return REFUSAL.test(path) ? path : reject(`${at} must be an absolute path, one starting with "~/", or a Windows registry key, got ${describeValue(path)}`)
}

function readCommand (raw: unknown, at: string): readonly string[] {
  return list(raw, at, 0, MAX_ARGUMENTS).map((argument, index) =>
    typeof argument === 'string' && argument.length <= MAX_ARGUMENT_LENGTH && !argument.includes('\0')
      ? argument
      : reject(`${at}[${String(index)}] must be a text argument of at most ${String(MAX_ARGUMENT_LENGTH)} characters, got ${describeValue(argument)}`))
}

function readSlot (raw: unknown, at: string): 'word' | 'file' {
  return raw === 'word' || raw === 'file' ? raw : reject(`${at} must be "word" or "file", got ${describeValue(raw)}`)
}

function readProgram (raw: unknown, at: string): NativeProgram {
  const entry = record(raw, at)
  const extra = extraKey(entry, PROGRAM_KEYS)
  if (extra !== null) reject(`${at} has an unrecognised field: ${describeValue(extra)}`)
  const slots = entry.slots === undefined ? undefined : named(entry.slots, `${at}.slots`, 0, MAX_SLOTS, readSlot)
  const commands = named(entry.commands, `${at}.commands`, 1, MAX_COMMANDS, readCommand)
  for (const [command, argumentsOf] of Object.entries(commands)) {
    for (const argument of argumentsOf) {
      const slot = SLOT_ARGUMENT.exec(argument)?.[1]
      if (slot !== undefined && !Object.hasOwn(slots ?? {}, slot)) reject(`${at}.commands.${command} fills a slot the program does not declare: ${describeValue(argument)}`)
    }
  }
  const places = entry.places === undefined ? undefined : list(entry.places, `${at}.places`, 1, MAX_PLACES).map((place, index) => readPlace(place, `${at}.places[${String(index)}]`))
  const env = entry.env === undefined ? undefined : list(entry.env, `${at}.env`, 0, MAX_ENV).map((name, index) => matching(name, `${at}.env[${String(index)}]`, ENV_NAME, 'the name of an environment variable'))
  const refuseWhile = entry.refuseWhile === undefined ? undefined : list(entry.refuseWhile, `${at}.refuseWhile`, 0, MAX_REFUSALS).map((path, index) => readRefusal(path, `${at}.refuseWhile[${String(index)}]`))
  return {
    name: matching(entry.name, `${at}.name`, NAME, 'a lower-case letter, then lower-case letters, digits and hyphens'),
    title: plain(entry.title, `${at}.title`, MAX_TITLE_LENGTH),
    file: matching(entry.file, `${at}.file`, FILE_NAME, 'a file name and never a path'),
    ...(places === undefined ? {} : { places }),
    commands,
    ...(slots === undefined ? {} : { slots }),
    ...(env === undefined ? {} : { env }),
    ...(refuseWhile === undefined ? {} : { refuseWhile })
  }
}

export function readNative (raw: unknown, path: string): NativeCapability {
  const value = record(raw, path)
  const extra = extraKey(value, ['programs'])
  if (extra !== null) reject(`${path} has an unrecognised field: ${describeValue(extra)}`)
  const programs = list(value.programs, `${path}.programs`, 1, MAX_PROGRAMS).map((program, index) => readProgram(program, `${path}.programs[${String(index)}]`))
  if (new Set(programs.map((program) => program.name)).size !== programs.length) reject(`${path}.programs names a program twice`)
  return { programs }
}
