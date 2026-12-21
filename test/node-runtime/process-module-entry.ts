// Bundled against the shim by ./e2e-node-assert-timers-process.test.ts into the fixture app's page script: the parts of
// `process` and `tty` a program counts on besides `argv`, `env` and `platform`. `hrtime` and `hrtime.bigint` (the type, the
// order and the refusals, never a clock value), `emitWarning` reaching a `'warning'` listener, `stdout.write` with a
// callback, the shapes of `cpuUsage`, `resourceUsage` and `memoryUsage`, the user and group ids, `getBuiltinModule`,
// `exitCode`, and the error `tty.WriteStream` and `tty.ReadStream` throw for a descriptor that is no terminal. Run under Node
// 24 itself this file gives the same answers to every case but the ones marked Orivon's below, so the expected values in the
// spec are Node's own.

import path from 'path'
import process from 'process'
import * as nodeModule from 'module'
import * as tty from 'tty'
import { inspect } from 'util'

/** What a step answered, or why it threw: `String(error)` carries the error's name and message. */
type Outcome<T> = T | { error: string }

/** What a refused call threw, as far as a program tells one failure from another. */
interface Failure {
  readonly name: string
  readonly code: string | undefined
  readonly message: string
}

/** A warning as a `'warning'` listener gets it. */
interface Warning {
  readonly name: string
  readonly message: string
  readonly code: string | undefined
  readonly detail: string | undefined
  readonly isError: boolean
}

/** The members of `process` the cases call that its type declarations leave out or type for one kind of caller. */
interface ProcessFunctions {
  threadCpuUsage: (previous?: { user: number, system: number }) => { user: number, system: number }
  availableMemory: () => number
  constrainedMemory: () => number
  getBuiltinModule: (id: unknown) => unknown
  setegid: (id: unknown) => void
  seteuid: (id: unknown) => void
  setuid: (id: unknown) => void
  setgid: (id: unknown) => void
  setgroups: (groups: unknown) => void
}

const extra = process as unknown as ProcessFunctions

/** The counts of one second as a bigint, to turn an `hrtime` pair into the number `hrtime.bigint()` gives. */
const SECOND = 1_000_000_000n

const asBigint = (time: [number, number]): bigint => BigInt(time[0]) * SECOND + BigInt(time[1])

/** The one answer `getuid`, `geteuid`, `getgid` and `getegid` give, and what each setter does with it. */
export interface IdResults {
  readonly getters: { uid: number, euid: number, gid: number, egid: number, groups: number[] }
  readonly sameIdChangesNothing: string[]
  readonly refused: { setuidOther: Failure, setgidOther: Failure, seteuidOther: Failure, setegidOther: Failure, setgroups: Failure, unknownName: Failure, notAnId: Failure, negative: Failure, fraction: Failure }
}

export interface ProcessResults {
  /** `hrtime` and `hrtime.bigint`: the types, the order of readings taken one after another, the difference form and the refusals. */
  readonly hrtime?: Outcome<{
    bigintType: string
    pair: { isArray: boolean, length: number, integers: boolean, nanosecondsInRange: boolean }
    ordered: boolean
    monotonic: boolean
    difference: { length: number, secondsNotNegative: boolean, nanosecondsInRange: boolean, integers: boolean }
    wrongLength: Failure
    notAnArray: Failure
  }>
  /** `emitWarning` in each of its forms reaching a `'warning'` listener, and what it refuses. */
  readonly warnings?: Outcome<{ heard: Warning[], notAWarning: Failure, badType: Failure }>
  /** `stdout.write` and `stderr.write` with a callback and without, a Buffer, and a chunk of the wrong type. */
  readonly stdio?: Outcome<{
    stdout: { callbackCalls: number, callbackFailed: boolean, returned: boolean, fd: number, isTTY: string, writable: boolean }
    stderr: { callbackCalls: number, callbackFailed: boolean, returned: boolean, fd: number }
    buffer: { callbackCalls: number, returned: boolean }
    badChunk: Failure
    hasWriteStreamMethods: boolean
  }>
  /** The shapes `cpuUsage`, `threadCpuUsage`, `resourceUsage`, `memoryUsage` and the memory functions answer in, and what they refuse. */
  readonly usage?: Outcome<{
    cpu: { keys: string[], allNumbers: boolean, notNegative: boolean }
    difference: { keys: string[], notNegative: boolean }
    thread: { keys: string[], notNegative: boolean }
    resource: { keys: string[], allNotNegative: boolean }
    memory: { keys: string[], allNotNegative: boolean, rssIsFunction: boolean, rssIsNumber: boolean }
    availableMemory: string
    constrainedMemory: string
    refused: { notAnObject: Failure, negative: Failure, missingKey: Failure }
  }>
  /** The user and group ids: what the getters answer, that setting the one that is held changes nothing, and what any other id or a bad argument does. */
  readonly ids?: Outcome<IdResults>
  /** `getBuiltinModule` for a module the bundle holds, with and without the `node:` prefix, for one that does not exist, and a bad argument. */
  readonly builtin?: Outcome<{ path: boolean, pathWithoutPrefix: boolean, util: boolean, missing: string, noPrefixNeeded: string, notAString: Failure, modulesListPath: boolean }>
  /** `exitCode` as it is set, read back, cleared and refused. */
  readonly exitCode?: Outcome<{ initial: string, integer: number, afterClear: string, refusedText: Failure, refusedFraction: Failure, stringOfDigits: string }>
  /** `tty.isatty`, and what the `tty` classes throw for a descriptor that is no terminal, called with and without `new`. */
  readonly tty?: Outcome<{
    isatty: boolean[]
    writeStream: { integer: Failure, withoutNew: Failure, notInteger: Failure, negative: Failure }
    readStream: { integer: Failure, withoutNew: Failure, notInteger: Failure, negative: Failure }
    writeMembers: string[]
    readMembers: string[]
  }>
  readonly error?: string
}

async function attempt<T> (step: () => T | Promise<T>): Promise<Outcome<T>> {
  try { return await step() } catch (error) { return { error: String(error) } }
}

function failure (error: unknown): Failure {
  const thrown = error as { name: string, code?: string, message: string }
  return { name: thrown.name, code: thrown.code, message: thrown.message }
}

/** What `call` throws: the case fails when it throws nothing. */
function thrownBy (call: () => unknown): Failure {
  try { call() } catch (error) { return failure(error) }
  throw new Error('the call did not throw')
}

function hrtime (): NonNullable<ProcessResults['hrtime']> {
  const before = process.hrtime()
  const stamp = process.hrtime.bigint()
  const after = process.hrtime()
  const difference = process.hrtime(before)
  return {
    bigintType: typeof stamp,
    pair: {
      isArray: Array.isArray(before),
      length: before.length,
      integers: before.every((part) => Number.isInteger(part)),
      nanosecondsInRange: before[1] >= 0 && before[1] < 1e9
    },
    ordered: asBigint(before) <= stamp && stamp <= asBigint(after),
    monotonic: process.hrtime.bigint() >= stamp,
    difference: {
      length: difference.length,
      secondsNotNegative: difference[0] >= 0,
      nanosecondsInRange: difference[1] >= 0 && difference[1] < 1e9,
      integers: difference.every((part) => Number.isInteger(part))
    },
    wrongLength: thrownBy(() => process.hrtime([1] as unknown as [number, number])),
    notAnArray: thrownBy(() => process.hrtime(5 as unknown as [number, number]))
  }
}

async function warnings (): Promise<NonNullable<ProcessResults['warnings']>> {
  const heard: Warning[] = []
  const expected = 6
  let done: () => void = () => {}
  const all = new Promise<void>((resolve) => { done = resolve })
  const mine = new Set(['careful', 'plain text', 'with positional arguments', 'retired', 'an error as the warning', 'again'])
  const listener = (warning: Error & { code?: string, detail?: string }): void => {
    if (!mine.has(warning.message)) return
    heard.push({ name: warning.name, message: warning.message, code: warning.code, detail: warning.detail, isError: warning instanceof Error })
    if (heard.length === expected) done()
  }
  process.on('warning', listener)
  try {
    process.emitWarning('careful', { type: 'CustomWarning', code: 'XX001', detail: 'more detail' })
    process.emitWarning('plain text')
    process.emitWarning('with positional arguments', 'PositionalWarning', 'XX002')
    process.emitWarning('retired', 'DeprecationWarning', 'DEP9999')
    process.emitWarning(new Error('an error as the warning'))
    process.emitWarning('again', { code: 'XX001' })
    await all
  } finally {
    process.off('warning', listener)
  }
  return {
    heard,
    notAWarning: thrownBy(() => { process.emitWarning(5 as unknown as string) }),
    badType: thrownBy(() => { process.emitWarning('x', 5 as unknown as string) })
  }
}

async function stdio (): Promise<NonNullable<ProcessResults['stdio']>> {
  /** Writes `chunk` and waits for the callback, then a turn longer for a second call of it. */
  const written = async (stream: { write: (chunk: string | Uint8Array, callback?: (error?: Error | null) => void) => boolean }, chunk: string | Uint8Array): Promise<{ callbackCalls: number, callbackFailed: boolean, returned: boolean }> => {
    let callbackCalls = 0
    let callbackFailed = true
    let finished: () => void = () => {}
    const called = new Promise<void>((resolve) => { finished = resolve })
    const returned = stream.write(chunk, (error) => { callbackCalls++; callbackFailed = error !== null && error !== undefined; finished() })
    await called
    await Promise.resolve()
    return { callbackCalls, callbackFailed, returned }
  }
  const out = await written(process.stdout, 'orivon e2e: a line on stdout\n')
  const err = await written(process.stderr, 'orivon e2e: a line on stderr\n')
  const bytes = await written(process.stdout, new TextEncoder().encode('orivon e2e: bytes on stdout\n'))
  return {
    stdout: { callbackCalls: out.callbackCalls, callbackFailed: out.callbackFailed, returned: out.returned, fd: process.stdout.fd, isTTY: String(process.stdout.isTTY), writable: process.stdout.writable },
    stderr: { callbackCalls: err.callbackCalls, callbackFailed: err.callbackFailed, returned: err.returned, fd: process.stderr.fd },
    buffer: { callbackCalls: bytes.callbackCalls, returned: bytes.returned },
    badChunk: thrownBy(() => process.stdout.write(5 as unknown as string)),
    hasWriteStreamMethods: ['write', 'end', 'cork', 'uncork', 'on', 'once', 'destroy'].every((name) => typeof (process.stdout as unknown as Record<string, unknown>)[name] === 'function')
  }
}

function usage (): NonNullable<ProcessResults['usage']> {
  const cpu = process.cpuUsage()
  const difference = process.cpuUsage(cpu)
  const thread = extra.threadCpuUsage()
  const resource = process.resourceUsage() as unknown as Record<string, unknown>
  const memory = process.memoryUsage() as unknown as Record<string, unknown>
  const notNegative = (values: unknown[]): boolean => values.every((value) => typeof value === 'number' && Number.isFinite(value) && value >= 0)
  return {
    cpu: { keys: Object.keys(cpu).sort(), allNumbers: Object.values(cpu).every((value) => typeof value === 'number'), notNegative: notNegative(Object.values(cpu)) },
    difference: { keys: Object.keys(difference).sort(), notNegative: notNegative(Object.values(difference)) },
    thread: { keys: Object.keys(thread).sort(), notNegative: notNegative(Object.values(thread)) },
    resource: { keys: Object.keys(resource).sort(), allNotNegative: notNegative(Object.values(resource)) },
    memory: {
      keys: Object.keys(memory).sort(),
      allNotNegative: notNegative(Object.values(memory)),
      rssIsFunction: typeof process.memoryUsage.rss === 'function',
      rssIsNumber: typeof process.memoryUsage.rss() === 'number'
    },
    availableMemory: typeof extra.availableMemory(),
    constrainedMemory: typeof extra.constrainedMemory(),
    refused: {
      notAnObject: thrownBy(() => process.cpuUsage('x' as unknown as { user: number, system: number })),
      negative: thrownBy(() => process.cpuUsage({ user: -1, system: 0 })),
      missingKey: thrownBy(() => process.cpuUsage({ user: 1 } as unknown as { user: number, system: number }))
    }
  }
}

function ids (): NonNullable<ProcessResults['ids']> {
  const getters = {
    uid: process.getuid?.() ?? -1,
    euid: process.geteuid?.() ?? -1,
    gid: process.getgid?.() ?? -1,
    egid: process.getegid?.() ?? -1,
    groups: process.getgroups?.() ?? []
  }
  return {
    getters,
    sameIdChangesNothing: [
      String(extra.setuid(getters.uid)),
      String(extra.seteuid(getters.euid)),
      String(extra.setgid(getters.gid)),
      String(extra.setegid(getters.egid))
    ],
    refused: {
      setuidOther: thrownBy(() => { extra.setuid(0) }),
      setgidOther: thrownBy(() => { extra.setgid(0) }),
      seteuidOther: thrownBy(() => { extra.seteuid(0) }),
      setegidOther: thrownBy(() => { extra.setegid(0) }),
      setgroups: thrownBy(() => { extra.setgroups([getters.gid]) }),
      unknownName: thrownBy(() => { extra.setuid('no-such-user-orivon-e2e') }),
      notAnId: thrownBy(() => { extra.setuid({}) }),
      negative: thrownBy(() => { extra.setuid(-1) }),
      fraction: thrownBy(() => { extra.setuid(1.5) })
    }
  }
}

function builtin (): NonNullable<ProcessResults['builtin']> {
  const found = extra.getBuiltinModule('node:path') as typeof path
  const util = extra.getBuiltinModule('node:util') as { inspect: unknown }
  return {
    path: found.join === path.join && found.resolve === path.resolve,
    pathWithoutPrefix: (extra.getBuiltinModule('path') as typeof path).join === path.join,
    util: util.inspect === inspect,
    missing: String(extra.getBuiltinModule('node:no-such-module')),
    // `test` is a module only under its prefix.
    noPrefixNeeded: String(extra.getBuiltinModule('test')),
    notAString: thrownBy(() => extra.getBuiltinModule(5)),
    modulesListPath: nodeModule.builtinModules.includes('path')
  }
}

function exitCode (): NonNullable<ProcessResults['exitCode']> {
  const initial = String(process.exitCode)
  try {
    process.exitCode = 3
    const integer = process.exitCode
    const refusedText = thrownBy(() => { process.exitCode = 'x' as unknown as number })
    const refusedFraction = thrownBy(() => { process.exitCode = 3.5 })
    process.exitCode = '4' as unknown as number
    const stringOfDigits = String(process.exitCode)
    process.exitCode = undefined
    return { initial, integer, afterClear: String(process.exitCode), refusedText, refusedFraction, stringOfDigits }
  } finally {
    process.exitCode = undefined
  }
}

function ttys (): NonNullable<ProcessResults['tty']> {
  const members = (type: Function): string[] => Object.getOwnPropertyNames(type.prototype).filter((name) => name !== 'constructor').sort()
  type Constructor = new (fd: unknown) => unknown
  const both = (type: Function, fd: number): { integer: Failure, withoutNew: Failure, notInteger: Failure, negative: Failure } => ({
    integer: thrownBy(() => new (type as Constructor)(fd)),
    withoutNew: thrownBy(() => (type as unknown as (fd: unknown) => unknown)(fd)),
    notInteger: thrownBy(() => new (type as Constructor)('x')),
    negative: thrownBy(() => new (type as Constructor)(-1))
  })
  return {
    isatty: [0, 1, 2, 99, -1].map((fd) => tty.isatty(fd)),
    // Descriptor 99 is open in no process, so it is no terminal in Node and in a page alike.
    writeStream: both(tty.WriteStream, 99),
    readStream: both(tty.ReadStream, 99),
    writeMembers: members(tty.WriteStream),
    readMembers: members(tty.ReadStream)
  }
}

async function run (): Promise<ProcessResults> {
  return {
    hrtime: await attempt(hrtime),
    warnings: await attempt(warnings),
    stdio: await attempt(stdio),
    usage: await attempt(usage),
    ids: await attempt(ids),
    builtin: await attempt(builtin),
    exitCode: await attempt(exitCode),
    tty: await attempt(ttys)
  }
}

;(globalThis as unknown as { processE2e: { run: () => Promise<ProcessResults> } }).processE2e = {
  run: async () => { try { return await run() } catch (error) { return { error: String((error as Error)?.stack ?? error) } } }
}
