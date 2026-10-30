// The runtime half of the signer's seal. The other half is what the process imports (tests/no-network-imports.test.ts):
// nothing in its graph can ask for a network. This removes the ways a Node process reaches one without importing
// anything, so a later dependency that tries is stopped rather than trusted.
import Module from 'node:module'

const NETWORK_GLOBALS = ['fetch', 'WebSocket', 'EventSource', 'XMLHttpRequest']
const PROCESS_DOORS = ['getBuiltinModule', 'binding', '_linkedBinding', 'dlopen']
/** Built-in modules that open a connection or start another program, with or without the `node:` prefix, their public `_http_*` and `_tls_*` aliases, and `electron`, whose `net` is a network client. */
const BLOCKED_MODULE = /^(?:node:)?(?:net|tls|http|https|http2|dgram|dns|dns\/promises|child_process|cluster|worker_threads|inspector(?:\/promises)?|_http_\w+|_tls_\w+)$|^electron(?:\/.*)?$/

interface Loader { _load: (request: string, ...rest: unknown[]) => unknown, sealed?: true }

export interface SealTarget {
  readonly scope: Record<string, unknown>
  readonly proc: Record<string, unknown>
  readonly loader: Loader
}

const real = (): SealTarget => ({ scope: globalThis as unknown as Record<string, unknown>, proc: process as unknown as Record<string, unknown>, loader: Module as unknown as Loader })

/** Removes what is listed above and refuses a blocked module to every `require` after it. Safe to call twice. */
export function sealProcess (target: SealTarget = real()): void {
  for (const name of NETWORK_GLOBALS) Reflect.deleteProperty(target.scope, name)
  for (const name of PROCESS_DOORS) Reflect.deleteProperty(target.proc, name)
  const { loader } = target
  if (loader.sealed === true) return
  const load = loader._load
  loader._load = function (this: unknown, request: string, ...rest: unknown[]): unknown {
    if (typeof request === 'string' && BLOCKED_MODULE.test(request)) throw new Error('the account signer has no network')
    return Reflect.apply(load, this, [request, ...rest])
  }
  loader.sealed = true
}

/** Whether nothing `sealProcess` removes is left. */
export function isSealed (target: SealTarget = real()): boolean {
  return NETWORK_GLOBALS.every((name) => target.scope[name] === undefined) &&
    PROCESS_DOORS.every((name) => target.proc[name] === undefined) && target.loader.sealed === true
}
