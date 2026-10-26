// The utility-process entry of the decoder host. A third party's WebAssembly decoder runs here, in a worker
// thread of its own per decode, and never in the main process: a loop, a trap or a memory grab ends a worker or
// this process, never the shell. Started on demand and restarted by decoder-host-supervisor.ts.

import { isToDecoderHost, MAX_DECODES_IN_FLIGHT } from './protocol.js'
import type { FromDecoderHost } from './protocol.js'
import { runDecode } from './run-decode.js'

function post (message: FromDecoderHost): void {
  process.parentPort.postMessage(message)
}

function main (): void {
  let inFlight = 0
  process.parentPort.on('message', (event) => {
    const message: unknown = event.data
    if (!isToDecoderHost(message)) return
    if (message.type === 'start') {
      post({ type: 'ready' })
      return
    }
    if (inFlight >= MAX_DECODES_IN_FLIGHT) {
      post({ type: 'result', id: message.id, ok: false, reason: 'busy' })
      return
    }
    inFlight += 1
    void runDecode(message).then((answer) => {
      post({ type: 'result', id: message.id, ...answer })
    }).finally(() => { inFlight -= 1 })
  })
}

main()
