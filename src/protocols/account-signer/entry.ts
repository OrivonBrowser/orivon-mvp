// The utility-process entry of the account signer: the one process that holds the built-in Account's seeds. It is
// started on the first signature, locked and ended after ten idle minutes by signer-supervisor.ts, and has no network
// by construction (README.md, Design notes).
import './sealed.js'
import { isSealed } from './seal.js'
import { isToSigner } from './protocol.js'
import type { FromSigner, SignerReply } from './protocol.js'
import { SignerService, wipeReply } from './service.js'

function post (message: FromSigner): void {
  process.parentPort.postMessage(message)
}

function main (): void {
  const service = new SignerService()
  const reply = (id: number, answer: SignerReply): void => {
    post({ type: 'reply', id, ...answer })
    wipeReply(answer)
  }
  process.on('exit', () => { service.lock() })
  process.parentPort.on('message', (event) => {
    const message: unknown = event.data
    if (!isToSigner(message)) return
    switch (message.type) {
      case 'start':
        post({ type: 'ready', sealed: isSealed() })
        return
      case 'lock':
        service.lock()
        return
      case 'unlock':
        reply(message.id, service.unlock(message.accountId, message.entropyHex))
        return
      case 'request':
        service.request(message.accountId, message.job).then(
          (answer) => { reply(message.id, answer) },
          () => { reply(message.id, { ok: false, reason: 'failed' }) }
        )
    }
  })
}

main()
