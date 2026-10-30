// What the verifier host asks of main in the middle of a request, other than a reply: the waits on a code it reads inside its own process,
// which the call tracker records as the calls they stand for, and the calls to the sources that run as pages, which main answers through
// the standards, and the checkpoint a test network's light client asks for when it starts. Each is forgotten when the host that made it is gone.

import type { EthTestNetwork, FromHost, ToHost } from '../../protocols/verifier-host/protocol.js'
import type { StandardsService } from '../standards/standards-service.js'
import { createCodeWaits } from './code-waits.js'
import type { CodeWait } from './code-waits.js'
import { createGatherAnswerer } from './gather-answerer.js'
import type { GatherSourceFacts } from './gather-answerer.js'

/** Where the installed source behind a row of the load order is read from; until it is set, no row is one. */
export type SourceOf = (row: string) => GatherSourceFacts | undefined

export interface HostAsks {
  /** The supervisor's handlers: a wait on a code began or ended, a call to a source or a test network's light client's ask for a checkpoint (each answered by `send` unless the host that asked has been replaced meanwhile), the host no longer waits for a call. */
  events: (send: (reply: ToHost) => void) => { codeWait: (wait: CodeWait) => void, gatherCall: (message: Extract<FromHost, { type: 'gather-call' }>) => void, gatherCancel: (id: number) => void, checkpointWanted: (message: Extract<FromHost, { type: 'checkpoint-wanted' }>) => void }
  /** The standards service of the process, once it exists. */
  standardsFrom: (standards: () => StandardsService | undefined) => void
  sourcesFrom: (sourceOf: SourceOf) => void
  /** A host starts: the mounts of an earlier one are read by no other. */
  hostStarting: () => void
  /** The host is gone or sleeps: what it waited on and mounted is forgotten. */
  hostGone: () => void
}

export function createHostAsks (checkpoints: { readonly fresh: (network: EthTestNetwork) => Promise<string | undefined> } = { fresh: async () => undefined }): HostAsks {
  let standards: () => StandardsService | undefined = () => undefined
  let sourceOf: SourceOf = () => undefined
  const waits = createCodeWaits({ tracker: () => standards()?.tracker, waitWords: (code) => standards()?.view.lookup(code)?.waitWords })
  let generation = 0
  const gathers = createGatherAnswerer({
    call: async (principal, code, fn, args, options) => {
      const service = standards()
      if (service === undefined) throw Object.assign(new Error('the standards have not started'), { code: 'unavailable' })
      return await service.router.callInternal(principal, code, fn, args, options)
    },
    sourceOf: (row) => sourceOf(row)
  })
  return {
    events: (send) => ({
      codeWait: (wait) => { waits.note(wait) },
      gatherCall: (message) => {
        const asked = generation
        gathers.answer(message, asked).then((answer) => {
          if (asked !== generation) return
          send(answer.ok ? { type: 'gather-reply', id: message.id, ok: true, value: answer.value } : { type: 'gather-reply', id: message.id, ok: false, code: answer.code })
        }).catch((error: unknown) => { console.error('[verifier] could not answer a source call:', error) })
      },
      gatherCancel: (id) => { gathers.cancel(id) },
      checkpointWanted: (message) => {
        const asked = generation
        checkpoints.fresh(message.network).then((root) => {
          if (asked === generation) send({ type: 'checkpoint-given', id: message.id, ...(root !== undefined && { root }) })
        }).catch((error: unknown) => { console.error('[verifier] could not answer a light client\'s ask for a checkpoint:', error) })
      }
    }),
    standardsFrom: (found) => { standards = found },
    sourcesFrom: (found) => { sourceOf = found },
    hostStarting () {
      generation++
      gathers.forget()
    },
    hostGone () {
      waits.clear()
      gathers.forget()
    }
  }
}
