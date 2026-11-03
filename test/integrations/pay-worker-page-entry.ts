// Bundled against the shim by ./e2e-pay-worker.test.ts as the Web3site's /page.js. The page starts a Worker and serves the Worker's
// `orivon` over a port, as the shim does for a thread, and puts a Pay button on itself: a real click on it sends the Worker the order
// the spec armed, so the Worker's call reaches the browser inside the click's own activation. The page keeps every payment handle it
// was given for the Worker, which lets a spec read one after the Worker is gone.
import { serveOrivon } from '../../src/shim/worker/orivon-server.js'
import type { OrivonServer } from '../../src/shim/worker/orivon-server.js'
import type { PayWorkerMessage, PayWorkerOrder, PayWorkerReply } from './pay-worker-worker-entry.js'

interface PageHandle { status: () => Promise<string> }

const worker = new Worker('/worker.js')
const channel = new MessageChannel()
const real = (window as unknown as { orivon: { pay: (request: unknown) => Promise<PageHandle> } }).orivon
const held: PageHandle[] = []
const replies: PayWorkerReply[] = []
let armed: PayWorkerOrder | undefined
let server: OrivonServer | undefined = serveOrivon(channel.port1, {
  pay: async (request: unknown) => {
    const payment = await real.pay(request)
    held.push(payment)
    return payment
  }
})
worker.onmessage = (event: MessageEvent<PayWorkerReply>) => { replies.push(event.data) }
worker.postMessage({ orivon: channel.port2 } satisfies PayWorkerMessage, [channel.port2])

function arm (order: PayWorkerOrder): void {
  armed = order
  document.getElementById('pay')?.remove()
  const button = document.createElement('button')
  button.id = 'pay'
  button.textContent = 'Pay'
  button.style.cssText = 'position:fixed;left:20px;top:20px;width:200px;height:60px'
  document.body.appendChild(button)
  button.addEventListener('click', () => { if (armed !== undefined) worker.postMessage({ order: armed } satisfies PayWorkerMessage) })
}

/** The Worker ends as a page's does: it is terminated, and the serving side lets go of whatever it still holds. */
async function terminate (): Promise<void> {
  worker.terminate()
  await server?.dispose()
  server = undefined
}

async function heldStatus (n: number): Promise<string> {
  return await (held[n] as PageHandle).status()
}

;(window as unknown as { __payWorker: unknown }).__payWorker = {
  arm,
  terminate,
  heldStatus,
  ask: (message: PayWorkerMessage) => { worker.postMessage(message) },
  replies: () => replies.slice(),
  heldCount: () => held.length
}
