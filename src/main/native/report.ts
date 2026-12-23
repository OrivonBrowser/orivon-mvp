// What a bug report states of the programs integrations run: each declared program that was asked for since the browser started, whether it runs
// now, and why the last refused start was refused. Words of the declarations and fixed codes only: no path, argument, line or site.
import type { ProgramRefusalCode } from './find-program.js'

export interface NativeProgramReading {
  readonly program: string
  readonly running: number
  /** Why the last start of it that was refused was; absent when none was. */
  readonly refused?: ProgramRefusalCode | 'denied' | 'invalid' | 'limit'
}

const running = new Map<string, number>()
const refusals = new Map<string, NonNullable<NativeProgramReading['refused']>>()

export function noteStarted (program: string): () => void {
  running.set(program, (running.get(program) ?? 0) + 1)
  let done = false
  return () => {
    if (done) return
    done = true
    running.set(program, (running.get(program) ?? 1) - 1)
  }
}

export function noteRefused (program: string, why: NonNullable<NativeProgramReading['refused']>): void {
  running.set(program, running.get(program) ?? 0)
  refusals.set(program, why)
}

export function nativeReading (): readonly NativeProgramReading[] {
  return [...running].map(([program, count]) => {
    const refused = refusals.get(program)
    return { program, running: count, ...(refused === undefined ? {} : { refused }) }
  })
}

export function forgetNativeReading (): void {
  running.clear()
  refusals.clear()
}
