// Bundled against the shim by ./e2e-pay-worker.test.ts as the app's /ask-child.js: a forked child that waits for the page to write
// go.txt, then writes asking.txt, asks `orivon.pay` and writes what it came to (`handle`, or the code of the error) to outcome.txt.
import { promises as fs } from 'fs'
import { PAY_REQUEST } from './pay-worker-requests.js'

type Pay = (request: unknown) => Promise<unknown>

const waiting = setInterval(() => {
  fs.stat('go.txt').then(() => {
    clearInterval(waiting)
    return ask()
  }).catch(() => {})
}, 100)

async function ask (): Promise<void> {
  const pay = (globalThis as unknown as { orivon: { pay: Pay } }).orivon.pay
  let result: string
  await fs.writeFile('asking.txt', 'asking')
  try {
    await pay(PAY_REQUEST)
    result = 'handle'
  } catch (error) {
    result = (error as { code?: string }).code ?? String(error)
  }
  await fs.writeFile('outcome.txt', result)
}
