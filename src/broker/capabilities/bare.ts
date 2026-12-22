// `orivon.bare`'s broker half (provisional): starts a worker through the host, files the handle under the grant that
// authorised it, and stops the process whenever that handle goes. The host decides whether the origin may run a worker at
// all (its consent gate, then the route, the runtime, the entry and the pack); this file never asks and never grants, so
// `app.requestGrant('bare.worker')` stays unsupported (`../policy/request-grant.ts`).
//
// The handle of a page on this computer is filed under the ledger's session grant, so a revoke in the ledger reaches it, and
// the worker is stopped when that grant has gone. A listed publisher's is filed under a per-origin grant id of its own: the pre-grant of a listed publisher is derived from the
// allow-list at each start and is never in the ledger. Either way `HandleTable.revoke` closes it. A stop the host begins
// for `'revoked'` or `'unlisted'` revokes the per-origin id, so the page sees `closed` reject `revoked` and its streams
// error `revoked` at once while the process gets its grace time (`handle-contracts.md` section BareWorker).

import type { BareExit, GrantId } from '../../contracts/index.js'
import type { BarePaths } from '../../contracts/index.js'
import { socketReadable, socketWritable } from '../adapters/socket-streams.js'
import type { BareCaller, BareHandleCounts, BareHost, BareProcessPort, BareRefusal, BrokerBareMethods, FailableBareWorker } from '../bare-contracts.js'
import { fail } from '../errors.js'
import type { GrantLedger } from '../grants/grant-ledger.js'
import type { DestroyResource } from '../handles/handle-contracts.js'
import type { HandleTable } from '../handles/handles.js'
import { isLoopbackHost, isPersistableOrigin } from '../policy/origin.js'

export interface BareCapabilityOptions {
  readonly handleTable: HandleTable
  readonly ledger: GrantLedger
  /** Origin normalisation plus the malformed-origin 'internal' throw: `../index.ts`'s own `canonical`. */
  readonly canonical: (origin: string) => string
  /** The worker host, read on every call: the shell builds it after the broker. Undefined while it is not running. */
  readonly host: () => BareHost | undefined
}

function isRefusal (value: BareProcessPort | BarePaths | BareRefusal): value is BareRefusal {
  return 'gate' in value && 'code' in value && 'message' in value
}

/** The refusal as the page sees it: the gate's own code, and a message that names the gate. */
function refusalError (refusal: BareRefusal): Error {
  return fail(refusal.code, `the ${refusal.gate} gate refused: ${refusal.message}`)
}

/** A grant id for the pre-grant of one origin; `HandleTable` only compares them. */
function newPreGrantId (): GrantId {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return `pre-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`
}

/** A page on this computer, whose only grant is the session one in the ledger. */
function onThisComputer (origin: string): boolean {
  try {
    return isLoopbackHost(new URL(origin).hostname) && !isPersistableOrigin(origin)
  } catch {
    return false
  }
}

export function createBareCapability ({ handleTable, ledger, canonical, host }: BareCapabilityOptions): BrokerBareMethods {
  /** One id per origin for the pre-grant, replaced after a revocation: `HandleTable` refuses a grant it has seen withdrawn. */
  const preGrants = new Map<string, GrantId>()
  /** The open handles, for the report: each is dropped when its `closed` settles, however it settles. */
  const open = new Map<string, { exited: boolean }>()

  function authorisingGrant (key: string): GrantId | undefined {
    const held = ledger.currentGrant(key, 'bare.worker')
    if (held !== undefined) return held.id
    if (onThisComputer(key)) return undefined
    let pre = preGrants.get(key)
    if (pre === undefined) {
      pre = newPreGrantId()
      preGrants.set(key, pre)
    }
    return pre
  }

  function hostOrRefuse (): BareHost {
    const running = host()
    if (running === undefined) throw refusalError({ code: 'unavailable', gate: 'host', message: 'the worker host is not running' })
    return running
  }

  /** Files a started process as a handle, or stops it and throws when the origin may no longer hold one. */
  async function adopt (key: string, worker: BareProcessPort): Promise<FailableBareWorker> {
    const grantId = authorisingGrant(key)
    if (grantId === undefined) {
      await worker.stop()
      throw refusalError({ code: 'denied', gate: 'consent', message: 'the grant was withdrawn while the worker was starting' })
    }
    const state = { exited: false }
    const exited: Promise<BareExit> = worker.exited.then((exit) => { state.exited = true; return exit }, () => { state.exited = true; return { code: null, signal: null } })

    // Every end of the handle stops the process, which is a no-op for one that has gone. A revocation goes through the
    // host so that it is recorded as one, and falls back to this worker's own stop when the host is gone.
    const destroy: DestroyResource = async (reason) => {
      const running = host()
      if (reason === 'revoked' && running !== undefined) await running.stop(key, 'revoked')
      else await worker.stop()
    }
    const entry = handleTable.acquire({ origin: key, kind: 'bareWorker', authorisedBy: { by: 'grant', grantId }, destroy })
    open.set(entry.id, state)
    const forget = (): void => { open.delete(entry.id) }
    entry.closed.then(forget, forget)

    worker.onStopping((reason) => {
      if (reason !== 'revoked' && reason !== 'unlisted') return
      if (preGrants.get(key) !== grantId) return
      preGrants.delete(key)
      void handleTable.revoke(key, grantId).catch((error: unknown) => { console.error('[broker] revoking a worker handle failed', error) })
    })

    return {
      id: entry.id,
      closed: entry.closed,
      close: async (): Promise<void> => { await handleTable.release(key, entry.id) },
      readable: socketReadable(worker.ipc),
      writable: socketWritable(worker.ipc),
      stdin: socketWritable(worker.stdin),
      stdout: socketReadable(worker.stdout),
      stderr: socketReadable(worker.stderr),
      exited,
      kill: async (signal = 'SIGTERM') => !state.exited && worker.kill(signal),
      abort: () => { handleTable.abort(key, entry.id) },
      fail: (code, platformCode) => { handleTable.fail(key, entry.id, code, platformCode) },
      onUnlink: (listener) => { handleTable.onUnlink(key, entry.id, listener) }
    }
  }

  return {
    async run (origin: string, entry: string, args: readonly string[], caller: BareCaller | undefined, abandoned?: AbortSignal): Promise<FailableBareWorker> {
      const key = canonical(origin)
      const started = await hostOrRefuse().start(key, entry, args, caller, abandoned)
      if (isRefusal(started)) throw refusalError(started)
      return await adopt(key, started)
    },
    async paths (origin: string, caller: BareCaller | undefined): Promise<BarePaths> {
      const answer = await hostOrRefuse().paths(canonical(origin), caller)
      if (isRefusal(answer)) throw refusalError(answer)
      return answer
    },
    counts: (): BareHandleCounts => ({ held: open.size, exitedAwaitingPage: [...open.values()].filter((state) => state.exited).length })
  }
}
