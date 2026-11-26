// fetch.open, split out of ../ipc.ts's dispatch() switch under code-guidelines.md Rule 2 -- see ./app.ts's header for the seam
// this and its siblings share. A page's `orivon.fetch` call is one request that answers the head, and a body that arrives over a
// port of its own with a credit window, as a socket's bytes do (../README.md section Design notes).

import { LIMITS } from '../../../contracts/index.js'
import type { OrivonErrorCode } from '../../../contracts/index.js'
import { fail, isOrivonErrorLike } from '../../errors.js'
import type { Broker } from '../../broker-contracts.js'
import type { CloseReason } from '../../handles/handle-contracts.js'
import type { BrokerFetchMethods, FetchSlot } from '../../presence-grant-contracts.js'
import type { FetchCtx, PageFetch, PageFetchRequest, PageFetchResult } from '../control-ctx.js'
import { isFetchOpenParams } from '../ipc-validation.js'
import type { ControlMethod, FetchOpenParams } from '../ipc-validation.js'
import { deliverPort } from '../relay/deliver-port.js'
import { parseRendererToBrokerMessage } from '../relay/port-messages.js'
import { createPortPump } from '../relay/port-pump.js'
import type { ControlEvent, PortTransport } from '../relay/port-transport.js'

/** The `fetch.*` slice of `ControlMethod` -- see ./app.ts's own `AppControlMethod` for why this is derived rather than retyped. */
export type FetchControlMethod = Extract<ControlMethod, `fetch.${string}`>

/**
 * What `fetch.open` resolves to over CONTROL_CHANNEL: the head of the answer as plain data. The body is not in it: it
 * arrives over the port that `id` names, which the sending frame is handed separately. `id` is absent without a body.
 */
export interface FetchDescriptor {
  readonly id?: string
  readonly status: number
  readonly statusText: string
  readonly headers: Array<[string, string]>
  readonly url: string
  readonly redirected: boolean
  readonly checked: boolean
  readonly hasBody: boolean
}

/** 128 bits from the platform CSPRNG, as hex: the tag of the body's port, which names no handle of the table and is read by no one but the page that was handed it. */
function newBodyId (): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** What a body that failed tells the page: the code the reader gave it, and nothing from an error that is not the reader's own. */
const bodyErrorCode = (error: unknown): OrivonErrorCode => isOrivonErrorLike(error) ? error.code : 'internal'
const bodyPlatformCode = (error: unknown): string | undefined => isOrivonErrorLike(error) ? error.platformCode : undefined

/** The code a body ends with when the handle table, not the body, ended it; none for a close the body's own end or the page's cancel asked for. */
function endCodeOf (reason: CloseReason): OrivonErrorCode | undefined {
  switch (reason) {
    case 'revoked': return 'revoked'
    case 'sessionEnded':
    case 'aborted': return 'closed'
    case 'failed': return 'internal'
    case 'closed': return undefined
  }
}

type ReadWithBody = PageFetchResult & { readonly body: ReadableStream<Uint8Array> }

/**
 * Wires the body of a read to a port and hands the port to the sending frame. From the moment the slot holds the body, a
 * revoked grant, an ended session, the body's own end or failure, the page closing its side and the page's document ending
 * (`gone`: a reload, a crash or the tab closing) each end it the same way: the pump stops (the page is told why, unless it
 * left), the read is aborted, the port closes and the place is freed.
 */
async function carryBody (
  read: ReadWithBody,
  slot: FetchSlot,
  origin: string,
  event: ControlEvent,
  transport: PortTransport,
  gone: AbortSignal
): Promise<string> {
  const id = newBodyId()
  const pair = transport.createPortPair()
  let portClosed = false
  let pageLeft = false
  const closePort = (): void => {
    if (portClosed) return
    portClosed = true
    pair.port1.close()
  }
  const pump = createPortPump({
    handleId: id,
    readable: read.body,
    // A port the page closed takes nothing more, and a real one's own `postMessage` after `close` is not an error to log.
    send: (message) => {
      if (portClosed || pageLeft) return
      try {
        pair.port1.postMessage(message)
      } catch (error) {
        console.error('[broker] posting to a fetch body\'s port failed:', error)
      }
    },
    initialCredit: LIMITS.readWindowBytes,
    mapError: bodyErrorCode,
    platformCodeOf: bodyPlatformCode,
    // Neither ending is a reason to keep the place: the page has what it asked for, or the body is dead.
    onStreamFailed: () => { slot.release() },
    onStreamEnded: () => { slot.release() }
  })
  // The document that was handed the port ending is the page leaving, whether or not the port reports its other end closing.
  const left = (): void => {
    pageLeft = true
    slot.release()
  }
  const end = (reason: CloseReason): void => {
    gone.removeEventListener('abort', left)
    pump.stop(endCodeOf(reason))
    read.abort()
    closePort()
  }

  // Refuses 'revoked' when the grant went while the head was on its way, after stopping what was just built.
  slot.attach(end)
  if (gone.aborted) left()
  else gone.addEventListener('abort', left, { once: true })

  // Only a page's credit is read: a body has no write half, so anything else a hostile page sends on this port is ignored.
  pair.port1.onMessage((raw) => {
    const message = parseRendererToBrokerMessage(raw)
    if (message?.kind === 'credit') pump.handleCredit(message)
  })
  pair.port1.onClose(() => {
    pageLeft = true
    slot.release()
  })

  await deliverPort({
    origin,
    handleId: id,
    frame: event.senderFrame,
    port2: pair.port2,
    abandon: async (reason) => {
      end('failed')
      slot.release()
      throw fail('internal', reason)
    }
  })
  return id
}

/** The request the reader is handed: who asked comes from the event alone, never from what the page sent. */
function requestOf (params: FetchOpenParams, origin: string, senderId: number, event: ControlEvent, signal: AbortSignal): PageFetchRequest {
  return {
    origin,
    senderId,
    topUrl: event.sender.mainFrame?.url,
    input: params.input,
    ...(params.method === undefined ? {} : { method: params.method }),
    ...(params.range === undefined ? {} : { range: params.range }),
    signal
  }
}

async function openRead (
  reads: BrokerFetchMethods,
  origin: string,
  params: FetchOpenParams,
  senderId: number,
  pageFetch: PageFetch,
  event: ControlEvent,
  transport: PortTransport,
  gone: AbortSignal
): Promise<FetchDescriptor> {
  // `denied` before `limit`, so a page without the grant learns nothing of how many reads its origin holds.
  const slot = reads.acquire(origin)
  let bodyHeld = false
  try {
    // The grant withdrawn while the head is pending ends the wait and the read (the slot's own operation scope), as the page's cancel does.
    const read = await slot.run(async (signal) => {
      const answered = await pageFetch(requestOf(params, origin, senderId, event, signal))
      if (signal.aborted) {
        answered.abort()
        throw fail('closed', 'the page no longer waits for this read')
      }
      return answered
    }, gone)
    const { head, body } = read
    const descriptor = {
      status: head.status,
      statusText: head.statusText,
      headers: head.headers.map(([name, value]): [string, string] => [name, value]),
      url: head.url,
      redirected: head.redirected,
      checked: head.checked
    }
    if (body === null) {
      // Nothing open holds the grant for this answer, so the grant is read once more before it is given.
      reads.requireFetchGrant(origin)
      return { ...descriptor, hasBody: false }
    }
    try {
      const id = await carryBody({ ...read, body }, slot, origin, event, transport, gone)
      bodyHeld = true
      return { id, ...descriptor, hasBody: true }
    } catch (error) {
      read.abort()
      throw error
    }
  } finally {
    if (!bodyHeld) slot.release()
  }
}

/**
 * Order is the rule: the payload's shape, then the grant (`denied`, with nothing read and no place taken), then the wiring
 * (a fault, not an answer), then the place (`limit`). The reader is asked with the origin of the sending frame and the
 * tab and top frame of the event: a payload names none of them.
 */
export async function dispatchFetch (
  broker: Pick<Broker, 'fetch'>,
  origin: string,
  method: FetchControlMethod,
  payload: unknown,
  ctx: FetchCtx | undefined,
  event: ControlEvent,
  transport: PortTransport | undefined,
  /** Aborts when the request's own budget runs out. */
  abandoned: AbortSignal,
  /** Aborts when the page cancels this `fetch.open` request (../pending-dials.ts). */
  cancelled: AbortSignal | undefined
): Promise<FetchDescriptor> {
  switch (method) {
    case 'fetch.open': {
      if (!isFetchOpenParams(payload)) throw fail('invalid', "fetch.open requires { input: string, method?: 'GET' | 'HEAD', range?: string }")
      const { fetch: reads } = broker
      reads.requireFetchGrant(origin)
      const pageFetch = ctx?.pageFetch
      if (pageFetch === undefined) throw fail('internal', 'fetch is not available -- the shell has not wired the reader')
      if (transport === undefined) throw fail('internal', 'no port transport configured for this broker')
      const senderId = event.sender.id
      if (senderId === undefined) throw fail('internal', 'the sending tab has no id')
      const gone = cancelled === undefined ? abandoned : AbortSignal.any([abandoned, cancelled])
      return await openRead(reads, origin, payload, senderId, pageFetch, event, transport, gone)
    }
    default: {
      // Exhaustiveness check, same reasoning as ./trust.ts's own.
      const unrouted: never = method
      throw fail('internal', `unrouted fetch control method: ${unrouted as string}`)
    }
  }
}
