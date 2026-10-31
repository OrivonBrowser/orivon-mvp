// The host a WASI 0.2 component runs against, as the imports object jco's
// transpiled output takes (keyed by interface, without version), and the
// imports that output must have marked to suspend through JSPI.

import type { WasiFs } from '../wasi/context.js'
import type { SocketNet } from './addresses.js'
import { type CliOptions, cliInterfaces, insecure, insecureSeed, monotonicClock, random, wallClock } from './basics.js'
import { filesystemInterfaces } from './filesystem.js'
import { LIBRARY_WASI_PACKAGES } from './glue-check.js'
import { InputStream, IoError, OutputStream, Pollable, poll } from './io.js'
import { socketInterfaces } from './sockets.js'

/** What a component's `wasi:sockets` runs over: the broker's sockets, under the grants of whoever runs the component. */
export type SocketBinding = SocketNet

export interface ComponentHostOptions extends CliOptions {
  readonly fs: WasiFs
  /** `false` serves no `wasi:sockets` interface at all, so glue that reads one finds nothing; a logic component's host passes it. */
  readonly sockets: false | SocketBinding
  /** Guest directory name to a path under the virtual root. */
  readonly preopens: Readonly<Record<string, string>>
}

export function componentImports (options: ComponentHostOptions): Record<string, Record<string, unknown>> {
  return {
    ...cliInterfaces(options),
    'wasi:clocks/monotonic-clock': monotonicClock,
    'wasi:clocks/wall-clock': wallClock,
    'wasi:random/random': random,
    'wasi:random/insecure': insecure,
    'wasi:random/insecure-seed': insecureSeed,
    'wasi:io/error': { Error: IoError },
    'wasi:io/poll': { Pollable, poll },
    'wasi:io/streams': { InputStream, OutputStream },
    ...filesystemInterfaces(options.fs, options.preopens),
    ...(options.sockets === false ? {} : socketInterfaces(options.sockets))
  }
}

/**
 * What a library linked into a component is given of its caller's imports: the interfaces `LIBRARY_WASI_PACKAGES` names, the very
 * objects the caller holds, and nothing else. A library has no grants of its own, so the caller's files, command line and sockets
 * are not passed on, whatever the caller was given.
 */
export function libraryImports (caller: Readonly<Record<string, Record<string, unknown>>>): Record<string, Record<string, unknown>> {
  const given: Record<string, Record<string, unknown>> = {}
  for (const [name, members] of Object.entries(caller)) {
    const wasiPackage = /^wasi:([a-z][a-z0-9-]*)\//.exec(name)?.[1]
    if (wasiPackage !== undefined && LIBRARY_WASI_PACKAGES.has(wasiPackage)) given[name] = members
  }
  return given
}

export { ASYNC_EXPORTS, ASYNC_IMPORTS } from './jco-output.js'
