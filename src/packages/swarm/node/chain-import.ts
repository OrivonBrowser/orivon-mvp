// The Swarm node's one import of the browser, `orivon:node/chain` (resources/wit/orivon-node.wit): a JSON-RPC request in, its response out. The node
// waits on its one thread while the answer is made, so a call is bounded: after `CHAIN_CALL_TIMEOUT_MS` the import answers a reason, the call is
// stopped, and an answer that comes later is dropped. Nothing here retries: a transaction is asked once, and its outcome after a timeout is
// the reason's to say.

import { CHAIN_CALL_TIMEOUT_MS } from '../../../protocols/local-node/protocol.js'
import type { ChainAnswer } from '../../../protocols/local-node/protocol.js'
import { answerRpc, requestedMethod } from '../../../protocols/swarm-node/chain-mapper.js'

/** The import's own error: the glue lowers a thrown value that has a `payload` as the function's `err`, and a plain `Error` as a trap. */
function reason (words: string): Error {
  return Object.assign(new Error(words), { payload: words })
}

/** The function the glue calls for `request`. It answers with the response text, or throws a reason when it could not answer at all. */
export function createChainImport (ask: ChainAnswer, timeoutMs = CHAIN_CALL_TIMEOUT_MS): (body: string) => Promise<string> {
  return async (body) => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const timedOut = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort()
        const sent = requestedMethod(body) === 'eth_sendRawTransaction'
        reject(reason(`the chain source did not answer in ${String(Math.round(timeoutMs / 1000))} seconds${sent ? '; the transaction may have been sent' : ''}`))
      }, timeoutMs)
    })
    try {
      return await Promise.race([answerRpc(body, async (fn, args) => await ask(fn, args, controller.signal)), timedOut])
    } finally {
      clearTimeout(timer)
    }
  }
}
