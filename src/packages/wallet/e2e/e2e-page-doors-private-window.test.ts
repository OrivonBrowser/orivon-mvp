// A page nobody connected reads the same of the names it finds coins under in a normal window and in a private one, where the wallet's Cryptos are kept out: the names, their functions, how each is
// announced, and the answer to every request that asks the person nothing. One profile is launched twice, as a person has it: normally, and then as a private window, which asks only to
// show that no Crypto answers there. The chain is a JSON-RPC fixture.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/wallet/e2e/e2e-page-doors-private-window.test.ts
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { PHRASE } from '../../../wallet/btc/tests/psbt-fixtures.js'
import { pageCall } from '../../../../test/app-behaviours/app-behaviour-support.js'
import { waitForEthereumProvider } from '../../../../test/integrations/ethereum-support.js'
import { startAppServer } from '../../../../test/integrations/use-support.js'
import type { AppServer } from '../../../../test/integrations/use-support.js'
import { startEthRpcFixture } from '../../../../test/support/eth-rpc-fixture.js'
import type { RunningEthRpcFixture } from '../../../../test/support/eth-rpc-fixture.js'
import { assertNoElectronSurvivors, closeElectron, profileDirOf } from '../../../../test/support/launch-electron.mjs'
import { answerQuestion, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { QA_TEST_TIMEOUT_MS, launchShell, visit } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { BITCOIN_DOOR, ETHEREUM_DOOR, NOSTR_DOOR, WEBLN_DOOR } from '../integration/doors.js'

const DOORS = [ETHEREUM_DOOR, BITCOIN_DOOR, WEBLN_DOOR, NOSTR_DOOR]

interface Call { readonly door: string, readonly fn: string, readonly args: readonly unknown[] }

/** Every request that asks nothing: those a door has an answer for, each function it does not, a method nobody serves, and the switches of chain a page can name. */
const CALLS: readonly Call[] = [
  ...DOORS.flatMap((door): Call[] => {
    const names = Object.keys(door.quiet?.answers ?? {}).filter((name) => name !== 'request')
    if (!door.methods.includes('request')) return [...new Set([...names, ...door.methods.filter((name) => !door.asks.includes(name))])].map((fn) => ({ door: door.name, fn, args: [] }))
    const called = [...names, 'somethingElse', 'web3_clientVersion']
    return [...called.map((method) => ({ door: door.name, fn: 'request', args: door === ETHEREUM_DOOR ? [{ method }] : [method] })), { door: door.name, fn: 'request', args: [] }]
  }),
  ...['0x1', '0xaa36a7', 'one'].map((chainId) => ({ door: 'ethereum', fn: 'request', args: [{ method: 'wallet_switchEthereumChain', params: [{ chainId }] }] }))
]

/** The page's first script: what it finds, before anything else of the page runs. */
const FIRST_SCRIPT = `
window.__announced = []
window.addEventListener('eip6963:announceProvider', (event) => { const { name, rdns, icon } = event.detail.info; window.__announced.push({ name, rdns, icon }) })
window.dispatchEvent(new Event('eip6963:requestProvider'))
`

let rpc: RunningEthRpcFixture
let server: AppServer
const open: ElectronApplication[] = []

beforeAll(async () => {
  rpc = await startEthRpcFixture()
  server = await startAppServer({
    '/': { type: 'text/html; charset=utf-8', body: '<!doctype html><title>dapp</title><script src="/first.js"></script><body>dapp</body>' },
    '/first.js': { type: 'text/javascript', body: FIRST_SCRIPT }
  })
})

afterAll(async () => {
  for (const app of open) await closeElectron(app).catch(() => {})
  await server?.close()
  await rpc?.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function launch (more: Parameters<typeof launchShell>[0]): Promise<{ app: ElectronApplication, chrome: Page }> {
  const launched = await launchShell({ env: { ORIVON_TEST_WALLET_MNEMONIC: PHRASE, ORIVON_TEST_ETH_RPC: rpc.url }, ...more })
  open.push(launched.app)
  await stubNativeDialogs(launched.app)
  return launched
}

/** Everything a page nobody connected can read of the doors, in the order it asks, from a script of its own. */
async function readBy (view: Page): Promise<unknown> {
  return await pageCall(server, view, async (calls: readonly Call[], names: readonly string[]): Promise<unknown> => {
    const at = (path: string): any => path.split('.').reduce((found: any, part) => found?.[part], window)
    const shape = (value: any): unknown => value === undefined ? null : Object.keys(value).map((key) => [key, typeof value[key], typeof value[key] === 'object' && value[key] !== null ? Object.keys(value[key]) : []])
    const answers = []
    for (const { door, fn, args } of calls) {
      const parts = fn.split('.')
      const last = parts.pop() as string
      const holder = parts.reduce((found: any, part) => found[part], at(door))
      try {
        const result = await holder[last](...args)
        answers.push({ door, fn, args, resolved: result === undefined ? 'nothing' : result })
      } catch (error) {
        const { code, message, data } = error as { code?: unknown, message?: unknown, data?: unknown }
        answers.push({ door, fn, args, rejected: { code, message, data } })
      }
    }
    return { doors: names.map((name) => [name, shape(at(name))]), listed: (window as any).btc_providers, announced: (window as any).__announced, constant: at('ethereum').isConnected(), answers }
  }, CALLS, DOORS.map((door) => door.name))
}

it('[app:page-door-reads-the-same-in-a-private-window] reads every name, announcement and answer that asks nothing the same in a private window, where no Crypto answers', async () => {
  const normal = await launch({})
  await waitForEthereumProvider(normal.app, normal.chrome)
  const home = profileDirOf(normal.app) ?? ''
  const pictures = (): boolean => {
    try {
      const { doors } = JSON.parse(readFileSync(join(home, 'integrations', 'page-doors.json'), 'utf8')) as { doors: Array<{ icon: string }> }
      return doors.length === DOORS.length && doors.every((door) => door.icon !== '')
    } catch { return false }
  }
  expect(await waitFor(async () => pictures(), 60_000), 'the profile holds the doors with their pictures').toBe(true)
  await closeElectron(normal.app, { keepProfile: true })
  open.splice(open.indexOf(normal.app), 1)

  // Launched again, so both windows start from the pictures the profile kept.
  const again = await launch({ reuseProfile: home })
  await waitForEthereumProvider(again.app, again.chrome)
  const said = await readBy(await visit(again.app, again.chrome, `${server.origin}/`))
  expect(await questionGone(again.app)).toBe(true)
  await closeElectron(again.app, { keepProfile: true })
  open.splice(open.indexOf(again.app), 1)

  const hidden = await launch({ reuseProfile: home, args: ['--orivon-private'] })
  const view = await visit(hidden.app, hidden.chrome, `${server.origin}/`)
  const read = await readBy(view)
  expect(await questionGone(hidden.app)).toBe(true)
  expect(read).toEqual(said)
  expect((said as { announced: Array<{ name: string }> }).announced[0]).toMatchObject({ name: 'Orivon', rdns: 'org.orivon', icon: expect.stringMatching(/^data:image\//) as unknown })
  // What the answers are, so two windows that both fail are not taken for two that agree.
  expect((said as { answers: unknown[] }).answers).toContainEqual({ door: 'ethereum', fn: 'request', args: [{ method: 'eth_chainId' }], resolved: '0x1' })
  expect((said as { answers: unknown[] }).answers).toContainEqual({ door: 'ethereum', fn: 'request', args: [{ method: 'eth_accounts' }], resolved: [] })

  // No Crypto is there to ask: a request that connects draws the notice of a private window.
  const connecting = pageCall(server, view, async (): Promise<unknown> => await (window as any).ethereum.request({ method: 'eth_requestAccounts' }).catch((error: { code?: unknown }) => error.code))
  expect((await readQuestion(await waitQuestion(hidden.app))).message).toContain('private window')
  await answerQuestion(hidden.app, 'Close')
  expect(await connecting).toBe(4001)
}, QA_TEST_TIMEOUT_MS * 4)
