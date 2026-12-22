// What a connect asks for, held to the declaration: only a declared program, a declared command of it, and a value for each slot of that command
// and no other. A value is one whole argument and never begins an option. Checked here, in the browser's own process, whatever the preload did.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fail } from '../../broker/errors.js'
import type { NativeProgram } from '../../contracts/index.js'
import { MAX_LINE_BYTES } from './limits.js'

const WORD = /^[A-Za-z0-9._:/@[\]-]{1,128}$/
const SLOT = /^\{([^{}]+)\}$/

export interface CommandLine {
  readonly program: NativeProgram
  /** The arguments, each slot still in place. */
  readonly args: readonly string[]
  /** The value of each slot the command names. */
  readonly values: ReadonlyMap<string, { readonly kind: 'word' | 'file', readonly value: string }>
}

const refuse = (message: string): never => { throw fail('invalid', message) }

export function readCommandLine (programs: readonly NativeProgram[], payload: unknown): CommandLine {
  const asked = payload as { program?: unknown, command?: unknown, slots?: unknown } | null
  const program = programs.find((each) => each.name === asked?.program)
  if (program === undefined) return refuse('the declaration names no such program')
  const command = asked?.command
  if (typeof command !== 'string' || !Object.hasOwn(program.commands, command)) return refuse('the declaration names no such command')
  const args = program.commands[command] as readonly string[]
  const given = asked?.slots === undefined ? {} : asked.slots
  if (typeof given !== 'object' || given === null || Array.isArray(given)) return refuse('slots must be an object')
  const named = new Set(args.flatMap((arg) => SLOT.exec(arg)?.[1] ?? []))
  for (const name of Object.keys(given)) if (!named.has(name)) return refuse(`the command has no slot "${name.slice(0, 64)}"`)
  const values = new Map<string, { kind: 'word' | 'file', value: string }>()
  for (const name of named) {
    const kind = program.slots !== undefined && Object.hasOwn(program.slots, name) ? program.slots[name] : undefined
    const value = Object.hasOwn(given, name) ? (given as Record<string, unknown>)[name] : undefined
    if (kind === undefined || typeof value !== 'string') return refuse(`the slot "${name}" needs a value`)
    if (kind === 'word' ? !WORD.test(value) || value.startsWith('-') : Buffer.byteLength(value) > MAX_LINE_BYTES) return refuse(`the value of the slot "${name}" is not allowed`)
    values.set(name, { kind, value })
  }
  return { program, args, values }
}

/** The arguments to start with: each word in place, and each `file` value written to a file of its own in `dir`, whose path is the argument. */
export function fillArguments (line: CommandLine, dir: string): string[] {
  let written = 0
  return line.args.map((arg) => {
    const slot = SLOT.exec(arg)?.[1]
    const value = slot === undefined ? undefined : line.values.get(slot)
    if (value === undefined) return arg
    if (value.kind === 'word') return value.value
    const path = join(dir, `slot-${String(written += 1)}`)
    writeFileSync(path, value.value, { mode: 0o600, flag: 'wx' })
    return path
  })
}
