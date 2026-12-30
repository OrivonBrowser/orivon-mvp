// nym.com on this computer, as far as NymVPN's page needs it: the small document its sign-in is put in at, and a payment page that writes the sign-in of a tab where the real one does
// (`sessionStorage`), in the steps the real one takes when it makes an account. A launch with `args` resolves the name here and trusts the certificate; a page the browser shows under a
// `"*"` grant must have a public address, so `answerPublicly` says the name has one.
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:https'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication } from 'playwright'
import { embedPartitionFor } from '../../src/main/embed/embed-guard.js'
import { selfSigned } from '../support/self-signed.js'

/** The words of a public test vector: an account of nobody. */
export const MADE_WORDS = `${'abandon '.repeat(23)}art`
const MADE_ID = `n1${'q'.repeat(38)}`

const PAY = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Pay</title></head><body style="font:16px sans-serif;margin:2rem">
<h1>How do you want to pay?</h1><button id="pay">Pay</button>
<script>
document.getElementById('pay').addEventListener('click', () => {
  sessionStorage.setItem('nym_user_auth', btoa(JSON.stringify({ mnemonic: ${JSON.stringify(MADE_WORDS)}, address: ${JSON.stringify(MADE_ID)} })))
  setTimeout(() => { sessionStorage.setItem('isNewPassphraseAccount', 'true') }, 50)
})
</script></body></html>`

export interface NymCheckout {
  /** The launch arguments that put nym.com here. */
  readonly args: readonly string[]
  /** The paths that were asked for, queries included. */
  readonly asked: string[]
  close: () => void
}

export async function startNymCheckout (): Promise<NymCheckout> {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-nym-checkout-'))
  const tls = selfSigned(dir, ['nym.com'])
  const asked: string[] = []
  const server = createServer({ key: tls.key, cert: tls.cert }, (request, response) => {
    asked.push(request.url ?? '')
    if (request.url === '/robots.txt') { response.writeHead(200, { 'content-type': 'text/plain' }).end('User-agent: *\n'); return }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'x-frame-options': 'SAMEORIGIN' }).end(PAY)
  })
  server.on('tlsClientError', () => {})
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const port = String((server.address() as AddressInfo).port)
  return {
    args: [`--host-resolver-rules=MAP nym.com 127.0.0.1:${port}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`, `--ignore-certificate-errors-spki-list=${tls.spki}`],
    asked,
    close: () => { server.close(); rmSync(dir, { recursive: true, force: true }) }
  }
}

/** Has the session of the pages `principal` shows answer a public address for every name. */
export async function answerPublicly (app: ElectronApplication, principal: string): Promise<void> {
  await app.evaluate(({ session }, partition) => {
    const shown = session.fromPartition(partition)
    // Kept, so that the session the browser asks is this one.
    ;(globalThis as { __shown?: unknown }).__shown = shown
    shown.resolveHost = (async () => ({ endpoints: [{ address: '93.184.215.14', family: 'ipv4' }] })) as unknown as typeof shown.resolveHost
  }, embedPartitionFor(principal))
}
