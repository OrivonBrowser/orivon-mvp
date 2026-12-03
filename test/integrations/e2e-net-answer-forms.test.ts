// A balance a provider gives in a form the standard does not allow is never read by a page, in the real shell. The two network codes
// say an amount is a hexadecimal quantity, and the browser holds every provider to it: an answer in decimal, with a leading zero or
// an empty `0x` is refused at the router, and an amount a page passes in one of those forms is refused before any provider is asked.
//
// Two roads are walked. The browser's own Ethereum provider reads a fixture endpoint that answers three accounts in the wrong forms: the
// page is refused `invalid`, and the accounts that are right are still answered. A Gnosis node that is a page, added from a real site at
// an IPFS address and placed first, holds the same three accounts: its answer is struck and walked past, so the page reads `unavailable`
// where nothing else answers and never the value, and the node answers again as soon as an account is right. Each refusal is counted in the
// report by the code and the function, and the report holds none of the values.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-net-answer-forms.test.ts
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { ACCOUNT, BALANCE, CONTRACT, ethRpcHandler } from '../support/eth-rpc-fixture.js'
import type { RpcCall } from '../support/eth-rpc-fixture.js'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchPhase, profileOf, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { openSite, runCode } from './code-support.js'
import type { CodeStep } from './code-support.js'
import { outcome, seam, startInstall } from './install-seam-support.js'
import { GNOSIS_NODE_ACCOUNTS, gnosisNodePageSiteFiles } from '../apps/integrations/node-pages/gnosis-site.mjs'

const ETH = 'ETH_NET_0_1'
const GNOSIS = 'GNOSIS_NET_0_1'
const { held, decimal, leadingZero, empty } = GNOSIS_NODE_ACCOUNTS
/** The page asks for the read group alone, which the site holds: asking for more would put a question to the person. */
const READ = { groups: ['read'] }
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 3 + 300_000
/** What the browser tells a page about an answer it would not read, and about a call no provider can answer now. */
const UNREADABLE = 'invalid'
const UNAVAILABLE = 'unavailable'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The balance each wrong-form account holds, which the Ethereum endpoint gives as it holds it. */
const WRONG_BALANCES: Readonly<Record<string, string>> = Object.fromEntries([decimal, leadingZero, empty].map((account) => [account.address, account.balance]))

/** A JSON-RPC endpoint on loopback: the fixture chain, except that it gives the wrong-form accounts their balance as they hold it. */
async function startWrongFormEndpoint (): Promise<{ readonly url: string, readonly calls: RpcCall[], close: () => Promise<void> }> {
  const calls: RpcCall[] = []
  const server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { id: unknown, method: string, params?: unknown[] }
      const call = { method: body.method, params: body.params ?? [] }
      calls.push(call)
      const wrong = call.method === 'eth_getBalance' ? WRONG_BALANCES[String(call.params[0]).toLowerCase()] : undefined
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, ...(wrong === undefined ? ethRpcHandler(call) : { result: wrong }) }))
    })
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return {
    url: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`,
    calls,
    close: async () => await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() })
  }
}

const balanceOf = (address: string): CodeStep => ({ fn: 'getBalance', args: [address] })
const sendingValue = (to: string, value: string): CodeStep => ({ fn: 'call', args: [{ to, value }] })

/** The tags of the steps' outcomes: `ok`, or the code the call was refused with. */
const tagsOf = (steps: ReadonlyArray<{ readonly ok: boolean, readonly code?: string }>): string[] => steps.map((step) => step.ok ? 'ok' : step.code ?? '?')

async function openReport (app: ElectronApplication, chrome: Page): Promise<Page> {
  await chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('report.open') })
  expect(await waitFor(() => app.windows().some((window) => window.url().startsWith('orivon://report') && !window.isClosed())), 'orivon://report did not open').toBe(true)
  const page = app.windows().find((window) => window.url().startsWith('orivon://report') && !window.isClosed()) as Page
  await page.waitForSelector('#report-what')
  return page
}

interface Note { readonly area: string, readonly summary: string, readonly code?: string, readonly count: number }

/** The report as it would be sent, once its notes hold `count` answers of the wrong form. */
async function reportWith (page: Page, count: number): Promise<{ readonly text: string, readonly notes: Note[] }> {
  await page.fill('#report-what', 'A balance was refused')
  let text = ''
  const notesIn = (): Note[] => {
    try {
      const report = JSON.parse(text) as { diagnostics?: { problems?: Note[] } }
      return (report.diagnostics?.problems ?? []).filter((note) => note.code === 'answer-form')
    } catch {
      return []
    }
  }
  const counted = await waitFor(async () => {
    text = (await page.locator('#report-preview').textContent()) ?? ''
    return notesIn().reduce((total, note) => total + note.count, 0) === count
  }, 30_000)
  expect(counted, text.slice(0, 600)).toBe(true)
  return { text, notes: notesIn() }
}

it('[app:net-amount-wrong-form-is-refused] a balance a provider gives as a decimal, with a leading zero or as an empty 0x is never read by a page, an amount a page passes in such a form is refused before a provider is asked, each refusal is counted in the report by the code and the function, and the right forms are answered', async () => {
  await runPhase('net-answer-forms', async (check) => {
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    let endpoint: Awaited<ReturnType<typeof startWrongFormEndpoint>> | undefined
    try {
      endpoint = await startWrongFormEndpoint()
      rig = await startRig({ node: await withDeclaredTree(gnosisNodePageSiteFiles()) }, {})
      const NODE_ORIGIN = `https://${rig.gateway.roots['node']!}.ipfs.orivon`
      const principal = integrationPrincipal(NODE_ORIGIN, 'node') ?? ''
      app = await launchPhase(rig, { names: {}, env: { ORIVON_TEST_ETH_RPC: endpoint.url } })
      await stubNativeDialogs(app)
      const chrome = findChrome(app)

      // The Gnosis node that is a page is added through the real install, which also holds its answers to the vectors of the code.
      await startInstall(app, NODE_ORIGIN)
      const page = await waitQuestion(app, 90_000)
      await page.waitForSelector('.q:not(.arming)')
      const asked = await readQuestion(page)
      check(`the question says the node passed the tests of its code, the three amounts in the wrong forms among them (${JSON.stringify(asked.facts)})`, asked.facts.includes('Checked: 5 tests passed'))
      await answerQuestion(app, 'Add to browser')
      const added = await outcome(app, 1)
      check(`it is added (${JSON.stringify(added)})`, added.outcome === 'installed' && added.ids?.length === 1)
      const row = readInstalledEntries(profileOf(app)).find((entry) => entry.id === `${NODE_ORIGIN}#node`)
      const placed = await seam<{ ok: boolean, reason?: string }>(app, 'place', `${NODE_ORIGIN}#node`, row?.key ?? '', 0)
      check(`and placed first among the providers of its code (${JSON.stringify(placed)})`, row !== undefined && placed.ok)

      const reader = await openSite(app, chrome, 'net-forms-reader', [{ code: ETH, groups: ['read'] }, { code: GNOSIS, groups: ['read'] }])
      try {
        // The browser's own Ethereum provider: the endpoint's wrong forms are refused, its right ones are answered.
        const eth = await runCode(reader.site, reader.view, ETH, [
          balanceOf(ACCOUNT),
          { fn: 'gasPrice' },
          balanceOf(decimal.address),
          balanceOf(leadingZero.address),
          balanceOf(empty.address),
          sendingValue(CONTRACT, decimal.balance),
          sendingValue(CONTRACT, '0x01'),
          sendingValue(CONTRACT, '0x'),
          sendingValue(CONTRACT, BALANCE),
          balanceOf(ACCOUNT)
        ], READ)
        const ethSteps = eth.steps
        check(`the right balance and the gas price are answered (${JSON.stringify(ethSteps.slice(0, 2))})`, ethSteps[0]?.ok === true && ethSteps[0].value === BALANCE && ethSteps[1]?.ok === true && ethSteps[1].value === '0x3b9aca00')
        check(`a decimal, a leading zero and an empty 0x as the balance are refused invalid (${JSON.stringify(tagsOf(ethSteps.slice(2, 5)))})`, JSON.stringify(tagsOf(ethSteps.slice(2, 5))) === JSON.stringify([UNREADABLE, UNREADABLE, UNREADABLE]))
        check(`the page is told none of the values (${JSON.stringify(ethSteps.slice(2, 5))})`, ethSteps.slice(2, 5).every((step) => !step.ok && !JSON.stringify(step).includes(decimal.balance) && !JSON.stringify(step).includes(leadingZero.balance)))
        check(`an amount passed as a decimal, with a leading zero or as an empty 0x is refused invalid (${JSON.stringify(tagsOf(ethSteps.slice(5, 8)))})`, JSON.stringify(tagsOf(ethSteps.slice(5, 8))) === JSON.stringify([UNREADABLE, UNREADABLE, UNREADABLE]))
        check(`and the same amount as a quantity is answered (${JSON.stringify(ethSteps[8])})`, ethSteps[8]?.ok === true)
        check(`the right balance is answered again (${JSON.stringify(ethSteps[9])})`, ethSteps[9]?.ok === true && ethSteps[9].value === BALANCE)
        const calls = endpoint.calls.filter((call) => call.method === 'eth_call')
        check(`only the call with a quantity reached the endpoint (${JSON.stringify(calls)})`, calls.length === 1)

        // The Gnosis node first in the order: the answer in the wrong form is struck and walked past, and a right one clears the strikes.
        const gnosis = await runCode(reader.site, reader.view, GNOSIS, [
          balanceOf(held.address),
          balanceOf(decimal.address),
          balanceOf(leadingZero.address),
          balanceOf(held.address),
          balanceOf(empty.address),
          sendingValue(held.address, decimal.balance),
          balanceOf(held.address)
        ], READ)
        const gnosisSteps = gnosis.steps
        check(`the node answers the account that is right (${JSON.stringify([gnosisSteps[0], gnosisSteps[3], gnosisSteps[6]])})`, [0, 3, 6].every((index) => { const step = gnosisSteps[index]; return step?.ok === true && step.value === held.balance }))
        check(`a decimal, a leading zero and an empty 0x are never read: nothing else answers, so the page is told unavailable (${JSON.stringify(tagsOf([gnosisSteps[1]!, gnosisSteps[2]!, gnosisSteps[4]!]))})`, JSON.stringify(tagsOf([gnosisSteps[1]!, gnosisSteps[2]!, gnosisSteps[4]!])) === JSON.stringify([UNAVAILABLE, UNAVAILABLE, UNAVAILABLE]))
        check(`an amount passed as a decimal is refused invalid (${JSON.stringify(gnosisSteps[5])})`, tagsOf([gnosisSteps[5]!])[0] === UNREADABLE)
        const heard = await seam<{ asked: string[] }>(app, 'call', principal, 'nodeState')
        check(`the node was asked six balances and no call: the amount in the wrong form never reached it (${JSON.stringify(heard.asked)})`, heard.asked.length === 6 && heard.asked.every((fn) => fn === 'getBalance'))
      } finally {
        await reader.site.close()
      }

      // The report counts each refusal by the code and the function, and holds none of the values.
      const reportPage = await openReport(app, chrome)
      const report = await reportWith(reportPage, 6)
      const counted = report.notes.map((note) => [note.area, note.summary, note.count]).sort((a, b) => String(a[1]).localeCompare(String(b[1])))
      check(`the report counts three answers of each code, by function (${JSON.stringify(counted)})`, JSON.stringify(counted) === JSON.stringify([
        ['standards', `A provider answered getBalance of ${ETH} in a form the standard does not allow.`, 3],
        ['standards', `A provider answered getBalance of ${GNOSIS} in a form the standard does not allow.`, 3]
      ]))
      check('and holds none of the values', [decimal.balance, leadingZero.balance].every((value) => !report.text.includes(value)))
      check('nobody was asked about it and no native message box was opened', await questionGone(app) && (await noNativeDialogs(app)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
      await endpoint?.close()
    }
  })
}, TEST_TIMEOUT_MS)
