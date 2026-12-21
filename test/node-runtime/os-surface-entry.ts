// Bundled against the shim by ./e2e-node-fs-path-os.test.ts into the fixture app's page script: the parts of `os` a Node
// program reads about the system it runs on. `userInfo`, `version`, `machine`, `constants` (signals, errno values, the
// `priority` group), `devNull`, `getPriority` and `setPriority`, and `EOL`, which cannot be assigned. Node 24 answers the
// user, the version, the machine and the priority of the real system, which Orivon answers with fixed values that agree with
// `platform` and `arch`, so the spec holds those to them; every other answer, and every argument error, is Node's.

import os from 'os'

/** What a step answered, or why it threw: `String(error)` carries the error's name and message. */
type Outcome<T> = T | { error: string }

interface Raised { readonly name: string, readonly code: string, readonly message: string }

export interface OsSurfaceResults {
  /** `userInfo()`: its keys, the type of each, and `homedir` against `os.homedir()`; with an `encoding` of `buffer`; and that the user is not root. */
  readonly userInfo?: Outcome<{
    keys: string[]
    types: Record<string, string>
    sameHomedir: boolean
    notRoot: boolean
    values: { uid: number, gid: number, username: string, shell: string }
    bufferTypes: Record<string, string>
    utf8Same: boolean
  }>
  /** What the system is: `platform`, `arch`, `type`, `machine` and `version`, which agree with one another. */
  readonly system?: Outcome<{ platform: string, arch: string, type: string, machine: string, version: string, endianness: string }>
  /** `os.constants`: its groups, the size of the signal and errno tables, and some values. */
  readonly constants?: Outcome<{
    groups: string[]
    signalCount: number
    errnoCount: number
    signals: Record<string, number>
    errno: Record<string, number>
    priority: Record<string, number>
    udp: number
    dlopen: Record<string, number>
  }>
  readonly devNull?: Outcome<string>
  /** `getPriority` with no argument and with 0, what `setPriority` answers with a pid and without, and `getPriority` after it. */
  readonly priority?: Outcome<{ none: number, zero: number, setReturns: string, afterSet: number, oneArgument: string }>
  /** What each wrong argument to `getPriority` and `setPriority` raises. */
  readonly priorityArguments?: Outcome<Record<string, Raised>>
  /** `EOL`: its value, its property descriptor, and that a write leaves it. */
  readonly eol?: Outcome<{ value: string, writable: boolean, enumerable: boolean, setReturns: boolean, after: string }>
  readonly error?: string
}

async function attempt<T> (step: () => T | Promise<T>): Promise<Outcome<T>> {
  try { return await step() } catch (error) { return { error: String(error) } }
}

/** What `step` throws, as its class name, `code` and message. */
function raised (step: () => unknown): Raised {
  try {
    step()
    return { name: 'none', code: 'none', message: 'did not throw' }
  } catch (error) {
    const thrown = error as { name?: string, code?: string, message?: string }
    return { name: thrown.name ?? '', code: thrown.code ?? '', message: thrown.message ?? '' }
  }
}

const typesOf = (record: object): Record<string, string> => Object.fromEntries(Object.entries(record).map(([key, value]) => [key, Object.prototype.toString.call(value).slice(8, -1)]))

function userInfoCase (): NonNullable<OsSurfaceResults['userInfo']> {
  const info = os.userInfo()
  const asBuffers = os.userInfo({ encoding: 'buffer' })
  return {
    keys: Object.keys(info).sort(),
    types: typesOf(info),
    sameHomedir: info.homedir === os.homedir(),
    notRoot: info.uid !== 0 && info.gid !== 0,
    values: { uid: info.uid, gid: info.gid, username: info.username, shell: String(info.shell) },
    bufferTypes: Object.fromEntries(Object.entries(asBuffers).map(([key, value]) => [key, typeof value === 'number' ? 'number' : ArrayBuffer.isView(value) ? 'bytes' : typeof value])),
    utf8Same: JSON.stringify(os.userInfo({ encoding: 'utf8' })) === JSON.stringify(info)
  }
}

function systemCase (): NonNullable<OsSurfaceResults['system']> {
  return { platform: os.platform(), arch: os.arch(), type: os.type(), machine: os.machine(), version: os.version(), endianness: os.endianness() }
}

function constantsCase (): NonNullable<OsSurfaceResults['constants']> {
  const constants = os.constants
  const pick = (table: Record<string, number>, names: string[]): Record<string, number> => Object.fromEntries(names.map((name) => [name, table[name] as number]))
  return {
    groups: Object.keys(constants).sort(),
    signalCount: Object.keys(constants.signals).length,
    errnoCount: Object.keys(constants.errno).length,
    signals: pick(constants.signals as unknown as Record<string, number>, ['SIGHUP', 'SIGINT', 'SIGKILL', 'SIGTERM', 'SIGUSR1']),
    errno: pick(constants.errno as unknown as Record<string, number>, ['EPERM', 'ENOENT', 'EACCES', 'EEXIST', 'EADDRINUSE', 'ECONNREFUSED']),
    priority: { ...constants.priority },
    udp: (constants as unknown as { UV_UDP_REUSEADDR: number }).UV_UDP_REUSEADDR,
    dlopen: pick(constants.dlopen as unknown as Record<string, number>, ['RTLD_LAZY', 'RTLD_NOW', 'RTLD_GLOBAL', 'RTLD_LOCAL'])
  }
}

function priorityCase (): NonNullable<OsSurfaceResults['priority']> {
  const none = os.getPriority()
  const zero = os.getPriority(0)
  const setReturns = String(os.setPriority(0, 10))
  const afterSet = os.getPriority()
  // The form with no pid sets the priority of the calling process.
  const oneArgument = String(os.setPriority(10))
  return { none, zero, setReturns, afterSet, oneArgument }
}

function priorityArgumentsCase (): NonNullable<OsSurfaceResults['priorityArguments']> {
  const anything = os as unknown as { getPriority: (...args: unknown[]) => unknown, setPriority: (...args: unknown[]) => unknown }
  return {
    getString: raised(() => anything.getPriority('a')),
    getFraction: raised(() => anything.getPriority(1.5)),
    getOutOfRange: raised(() => anything.getPriority(2 ** 33)),
    setTooHigh: raised(() => anything.setPriority(0, 100)),
    setTooLow: raised(() => anything.setPriority(-21)),
    setString: raised(() => anything.setPriority(0, 'x')),
    setFractionPid: raised(() => anything.setPriority(1.5, 3)),
    setNullPid: raised(() => anything.setPriority(null, 3))
  }
}

function eolCase (): NonNullable<OsSurfaceResults['eol']> {
  const descriptor = Object.getOwnPropertyDescriptor(os, 'EOL')
  const setReturns = Reflect.set(os, 'EOL', '\r\n')
  return { value: os.EOL, writable: descriptor?.writable ?? true, enumerable: descriptor?.enumerable ?? false, setReturns, after: os.EOL }
}

;(globalThis as unknown as { osSurfaceE2e: { run: () => Promise<OsSurfaceResults> } }).osSurfaceE2e = {
  run: async () => {
    try {
      return {
        userInfo: await attempt(userInfoCase),
        system: await attempt(systemCase),
        constants: await attempt(constantsCase),
        devNull: await attempt(() => os.devNull),
        priority: await attempt(priorityCase),
        priorityArguments: await attempt(priorityArgumentsCase),
        eol: await attempt(eolCase)
      }
    } catch (error) { return { error: String((error as Error)?.stack ?? error) } }
  }
}
