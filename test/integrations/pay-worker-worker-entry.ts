// Bundled against the shim by ./e2e-pay-worker.test.ts as the Web3site's /worker.js: a Worker with an `orivon` of the shape a
// forked child or a thread gets, whose port the page serves. It asks `orivon.pay` when told to and tells the page, message by
// message, what each payment came to; it reads a payment's `done` only when asked to, so a spec can leave it unread.
import { createOrivonClient } from '../../src/shim/worker/orivon-client.js'

export interface PayWorkerOrder {
  readonly request: unknown
  /** Payments started one after the other in the one message, so they share one click. */
  readonly count: number
  /** Whether the Worker reads each payment's `done`. */
  readonly read: boolean
  /** How long the Worker waits before the first payment: a call that comes long after the click. */
  readonly delayMs: number
}

export type PayWorkerMessage =
  | { readonly orivon: MessagePort }
  | { readonly order: PayWorkerOrder }
  | { readonly ping: true }
  | { readonly status: number }

/** What the Worker tells the page; `n` is the payment's place in the order. */
export type PayWorkerReply =
  | { readonly kind: 'started', readonly n: number, readonly id: string, readonly done: 'promise' | 'other', readonly closedIsPromise: boolean, readonly methods: readonly string[] }
  | { readonly kind: 'refused', readonly n: number, readonly code: string }
  | { readonly kind: 'ended', readonly n: number, readonly receipt?: unknown, readonly error?: string, readonly message?: string, readonly errorKeys?: readonly string[] }
  | { readonly kind: 'closed', readonly n: number }
  | { readonly kind: 'status', readonly n: number, readonly status: string }
  | { readonly kind: 'pong', readonly unhandled: number }

interface Payment {
  readonly id: string
  readonly done: Promise<unknown>
  readonly closed: Promise<void>
  readonly status: () => Promise<string>
  readonly close: () => Promise<void>
}

let pay: ((request: unknown) => Promise<Payment>) | undefined
const held: Payment[] = []
let unhandled = 0
self.addEventListener('unhandledrejection', () => { unhandled++ })

const tell = (reply: PayWorkerReply): void => { self.postMessage(reply) }

async function start (order: PayWorkerOrder, n: number): Promise<void> {
  let payment: Payment
  try {
    payment = await (pay as (request: unknown) => Promise<Payment>)(order.request)
  } catch (error) {
    tell({ kind: 'refused', n, code: (error as { code?: string }).code ?? String(error) })
    return
  }
  held[n] = payment
  tell({ kind: 'started', n, id: payment.id, done: payment.done instanceof Promise ? 'promise' : 'other', closedIsPromise: payment.closed instanceof Promise, methods: Object.keys(payment).filter((name) => typeof (payment as unknown as Record<string, unknown>)[name] === 'function').sort() })
  payment.closed.then(() => { tell({ kind: 'closed', n }) }, () => {})
  if (!order.read) return
  payment.done.then(
    (receipt) => { tell({ kind: 'ended', n, receipt }) },
    (error: { code?: string, message?: string }) => { tell({ kind: 'ended', n, error: error.code ?? 'no code', message: error.message ?? '', errorKeys: Object.keys(error).sort() }) }
  )
}

async function run (order: PayWorkerOrder): Promise<void> {
  if (order.delayMs > 0) await new Promise((resolve) => setTimeout(resolve, order.delayMs))
  const starts: Array<Promise<void>> = []
  for (let n = 0; n < order.count; n++) starts.push(start(order, n))
  await Promise.all(starts)
}

self.onmessage = (event: MessageEvent<PayWorkerMessage>) => {
  const message = event.data
  if ('orivon' in message) pay = (createOrivonClient(message.orivon) as unknown as { pay: NonNullable<typeof pay> }).pay
  else if ('order' in message) void run(message.order)
  else if ('ping' in message) tell({ kind: 'pong', unhandled })
  else void held[message.status]?.status().then((status) => { tell({ kind: 'status', n: message.status, status }) })
}
