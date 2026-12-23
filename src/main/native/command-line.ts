// What a connect asks for, held to the declaration: only a declared program and a declared command of it. A command is a fixed list of arguments, so
// nothing a host sends becomes one. Checked here, in the browser's own process, whatever the preload did.
import { fail } from '../../broker/errors.js'
import type { NativeProgram } from '../../contracts/index.js'

export interface CommandLine {
  readonly program: NativeProgram
  readonly args: readonly string[]
}

const refuse = (message: string): never => { throw fail('invalid', message) }

export function readCommandLine (programs: readonly NativeProgram[], payload: unknown): CommandLine {
  const asked = payload as { program?: unknown, command?: unknown } | null
  const program = programs.find((each) => each.name === asked?.program)
  if (program === undefined) return refuse('the declaration names no such program')
  const command = asked?.command
  if (typeof command !== 'string' || !Object.hasOwn(program.commands, command)) return refuse('the declaration names no such command')
  return { program, args: program.commands[command] as readonly string[] }
}
