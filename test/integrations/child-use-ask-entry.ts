// Bundled against the shim by ./e2e-use-child.test.ts as the app's /ask-child.js: a forked child that waits for the page to write
// go.txt, then writes asking.txt, asks `orivon.use` for one code and writes what it came to (`handle`, `null`, or the code of the error) to outcome.txt.
import { promises as fs } from 'fs'

type Use = (codes: string[]) => Promise<Array<Record<string, unknown> | null>>

const waiting = setInterval(() => {
  fs.stat('go.txt').then(() => {
    clearInterval(waiting)
    return ask()
  }).catch(() => {})
}, 100)

async function ask (): Promise<void> {
  const use = (globalThis as unknown as { orivon: { use: Use } }).orivon.use
  let result: string
  await fs.writeFile('asking.txt', 'asking')
  try {
    const [handle] = await use(['WEB3_SCORE_0_1'])
    result = handle === null || handle === undefined ? 'null' : 'handle'
  } catch (error) {
    result = (error as { code?: string }).code ?? String(error)
  }
  await fs.writeFile('outcome.txt', result)
}
