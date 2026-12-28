// The browser's end of `orivonIntegration.native` in a page host: one door for each host (`../native/native-door.ts`), made for the principal the
// pool bound to it, which no message can change. Only the document's main frame is answered. The door ends with its host, and each program in it
// with the grant, the declaration or the state that allowed it.
import type { WebContents } from 'electron'
import type { Broker } from '../../broker/broker-contracts.js'
import { fail } from '../../broker/errors.js'
import type { Principal } from '../../broker/policy/principal.js'
import { admitControlCall } from '../../broker/transport/control-limiter.js'
import type { ControlLimiter } from '../../broker/transport/control-limiter.js'
import { envelopeId, isRequestEnvelope } from '../../broker/transport/ipc-validation.js'
import { toFailureResponse } from '../../broker/transport/response-envelope.js'
import { withTimeout } from '../../broker/transport/with-timeout.js'
import type { ResponseEnvelope } from '../../contracts/index.js'
import { allowedInPrivateWindows } from '../../integrations/registry-model.js'
import { INTEGRATION_HOST_NATIVE_CHANNEL } from '../channels.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import { QUIT_GRACE_MS } from '../native/limits.js'
import { createNativeDoor } from '../native/native-door.js'
import type { NativeDoor } from '../native/native-door.js'
import { sweepWorkFolders } from '../native/work-folders.js'
import { agentsOn } from '../integrations/agent-switch.js'
import { integrationRuns } from './integration-off.js'
import type { HostSpec } from './host-pool.js'

/** Calls that wait as long as the program runs, so they are not metered: a chatty program is paced by the reads, not refused. */
const UNMETERED: ReadonlySet<string> = new Set(['native.read', 'native.wait'])

export interface NativeHostsDeps {
  readonly integrations: Pick<IntegrationsService, 'entries'>
  readonly broker: () => Pick<Broker, 'app'> | undefined
  readonly limiter: ControlLimiter | undefined
  readonly privateSession: boolean
  readonly home: string
  /** The folders a website can put a file into, asked at each look for a program; no program is started from inside one. */
  readonly webFolders: () => readonly string[]
  readonly workRoot: string
  readonly log: (line: string) => void
}

/** The part of a host's web contents a door is attached to. */
export type NativeContents = Pick<WebContents, 'ipc' | 'mainFrame' | 'isDestroyed' | 'once'>

/** The door of the integration `spec` runs for. */
export function nativeDoorOf (deps: NativeHostsDeps, spec: Pick<HostSpec, 'principal' | 'kind'>): NativeDoor {
  const rows = (): ReturnType<IntegrationsService['entries']> => deps.integrations.entries().filter((entry) => !entry.builtIn && entry.principal === spec.principal)
  return createNativeDoor({
    label: spec.principal,
    programs: () => rows().find((row) => row.declaration !== undefined)?.declaration?.capabilities?.native?.programs ?? [],
    granted: async () => {
      const grants = await deps.broker()?.app.grants(spec.principal as Principal)
      return grants?.flatMap((grant) => grant.capability === 'native.run' ? grant.patterns : []) ?? []
    },
    // A host that tests an install, or one a site brings for itself, runs no program; a private window runs one only where the row says it may.
    runs: () => spec.kind === 'installed' && integrationRuns(deps.integrations.entries(), spec.principal, agentsOn()) && (!deps.privateSession || rows().every(allowedInPrivateWindows)),
    finder: { platform: process.platform, env: process.env, home: deps.home, get webFolders () { return deps.webFolders() } },
    workRoot: deps.workRoot,
    log: deps.log
  })
}

/** Answers one request for `door`. Never rejects. */
export async function answerNative (door: NativeDoor, deps: Pick<NativeHostsDeps, 'limiter'>, principal: Principal, fromMainFrame: boolean, envelope: unknown): Promise<ResponseEnvelope<unknown>> {
  if (!isRequestEnvelope(envelope)) return { id: envelopeId(envelope), ok: false, code: 'invalid', message: 'malformed request envelope' }
  if (!fromMainFrame) return { id: envelope.id, ok: false, code: 'denied', message: 'no authenticated host for this frame' }
  const { method } = envelope
  const payload = envelope.payload as { id?: unknown, line?: unknown } | null
  try {
    if (!UNMETERED.has(method) && !(await admitControlCall(deps.limiter, principal, method, payload))) throw fail('limit', 'this integration is calling too frequently; wait and retry')
    const work = async (abandoned: AbortSignal): Promise<unknown> => {
      switch (method) {
        case 'native.connect': {
          const made = await door.connect(envelope.payload)
          // Started after the caller was told it failed: nobody holds its id, so it ends here.
          if (abandoned.aborted) await door.close(made.id)
          return made
        }
        case 'native.read': return await door.read(payload?.id)
        case 'native.wait': return await door.wait(payload?.id)
        case 'native.send': await door.send(payload?.id, payload?.line); return null
        case 'native.close': await door.close(payload?.id); return null
        default: throw fail('invalid', `unknown control method: ${method}`)
      }
    }
    return { id: envelope.id, ok: true, result: await withTimeout(work, envelope.timeoutMs) }
  } catch (error) {
    return toFailureResponse(envelope.id, error)
  }
}

export interface NativeHosts {
  attach: (spec: Pick<HostSpec, 'principal' | 'kind'>, contents: NativeContents) => void
  recheck: () => void
  /** Ends every program of every host at the browser's quit, a deaf one within `QUIT_GRACE_MS`: nothing is left to end it once the browser is gone. */
  endAtQuit: () => Promise<void>
}

export function createNativeHosts (deps: NativeHostsDeps): NativeHosts {
  const doors = new Set<NativeDoor>()
  // Before the first host is attached, so no program of this run has a folder yet.
  sweepWorkFolders(deps.workRoot, deps.log).catch((error: unknown) => { deps.log(`[native] the folders an earlier run left were not looked at: ${String(error)}`) })
  return {
    attach: (spec, contents) => {
      const door = nativeDoorOf(deps, spec)
      doors.add(door)
      contents.ipc.handle(INTEGRATION_HOST_NATIVE_CHANNEL, async (event, envelope) =>
        await answerNative(door, deps, spec.principal, !contents.isDestroyed() && event.senderFrame !== null && event.senderFrame === contents.mainFrame, envelope))
      const end = (): void => {
        door.closeAll().then(() => { doors.delete(door) }).catch((error: unknown) => { deps.log(`[native] ending the programs of a host failed: ${String(error)}`) })
      }
      contents.once('destroyed', end)
      contents.once('render-process-gone', end)
    },
    recheck: () => {
      for (const door of doors) door.recheck().catch((error: unknown) => { deps.log(`[native] ending a program that is no longer allowed failed: ${String(error)}`) })
    },
    endAtQuit: async () => { await Promise.all([...doors].map(async (door) => { await door.closeAll(QUIT_GRACE_MS) })) }
  }
}
