// What the specs of the agent that comes with the browser share: it is added as any package is, so where its pages are served from, the panel's controls read through the
// page, the Settings switch, and a loopback server that counts what reaches it, so a request from the agent's pages is seen to arrive or not.
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { ElectronApplication, Page } from 'playwright'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { FAILURE_ENDS } from '../integration/bounds.js'
import { BUILD_ENDINGS } from '../integration/build/counts.js'
import { TEMPLATE_IDS } from '../integration/build/templates.js'
import { CALL_OUTCOMES, PLAN_OUTCOMES } from '../integration/codes/counts.js'
import { TOOL_CODES } from '../integration/codes/uses.js'
import { TOOL_NAMES } from '../integration/workspace/store.js'
import { AGENT_DECLARATION_ID, AGENT_NAME, AGENT_ORIGIN } from '../integration/declaration.js'
import { statedFacts } from '../../../../test/integrations/ai-agent-panel-support.js'
import { openSettings } from '../../../../test/support/web3sites-kept-support.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'

/** The marks the report draws around the words of the agent's last task that a person chose to include. */
export const TASK_BEGIN = '--- details from Orivon AI agent, included by you ---'
export const TASK_END = '--- end of the details from Orivon AI agent ---'

export const AGENT_PANEL_URL = `${AGENT_ORIGIN}/panel.html`
export const AGENT_HOST_URL = `${AGENT_ORIGIN}/index.html`
export const AGENT_PRINCIPAL = integrationPrincipal(AGENT_ORIGIN, AGENT_DECLARATION_ID) ?? ''
export const AGENT_ROW = `${AGENT_ORIGIN}#${AGENT_DECLARATION_ID}`

/** Opens Settings at the AI agent place of Integrations and presses the switch above its list. */
export async function pressAgentSwitch (app: ElectronApplication, chrome: Page): Promise<void> {
  const page = await openSettings(app, chrome, '/integrations/type/ai-agent')
  await page.waitForSelector('#row-ai-agent .switch')
  await page.locator('#row-ai-agent .switch').click()
}

export const messagesOf = async (panel: Page): Promise<Array<{ who: string, text: string }>> =>
  await panel.locator('#messages .message').evaluateAll((items) => items.map((item) => ({ who: item.querySelector('.who')?.textContent ?? '', text: item.querySelector('.text')?.textContent ?? '' })))

/** The text of the last message the agent has written so far, or an empty string. */
export const lastAnswer = async (panel: Page): Promise<string> => {
  const all = (await messagesOf(panel)).filter((message) => message.who.startsWith('Agent'))
  return all[all.length - 1]?.text ?? ''
}

/** Types `text` in the panel's text box and sends it. */
export async function say (panel: Page, text: string): Promise<void> {
  await panel.locator('#field').fill(text)
  await panel.locator('#send').click()
}

/** Waits until the panel is connected to its hidden page: the box takes text. */
export async function connected (panel: Page): Promise<boolean> {
  return await waitFor(async () => await panel.locator('#field').isEnabled().catch(() => false), 30_000)
}

export interface Counter {
  readonly port: number
  /** The paths that arrived, in order. */
  readonly paths: () => string[]
  readonly close: () => Promise<void>
}

/** A loopback server that records the path of every request, and answers each with an empty page. */
export async function startCounter (): Promise<Counter> {
  const seen: string[] = []
  const server: Server = createServer((request, response) => {
    seen.push(request.url ?? '')
    response.writeHead(200, { 'access-control-allow-origin': '*', 'content-type': 'text/plain' })
    response.end('x')
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  return {
    port,
    paths: () => [...seen],
    close: async () => { await new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => { resolve() }) }) }
  }
}

/** Every way a page can try to reach `port` on this computer that does not need a navigation, tried from inside `page`. */
export async function tryToReach (page: Page, port: number): Promise<void> {
  await page.evaluate(async (target) => {
    const base = `http://127.0.0.1:${String(target)}`
    await fetch(`${base}/fetch`, { mode: 'no-cors' }).catch(() => undefined)
    await new Promise<void>((resolve) => {
      const request = new XMLHttpRequest()
      request.onloadend = () => { resolve() }
      try { request.open('GET', `${base}/xhr`); request.send() } catch { resolve() }
    })
    try { navigator.sendBeacon(`${base}/beacon`, 'x') } catch { /* refused */ }
    try { const image = new Image(); image.src = `${base}/image` } catch { /* refused */ }
    try { const socket = new WebSocket(`ws://127.0.0.1:${String(target)}/socket`); socket.onerror = () => {} } catch { /* refused */ }
    try { const source = new EventSource(`${base}/events`); source.onerror = () => { source.close() } } catch { /* refused */ }
  }, port)
}

/** What the agent states of itself in a report, laid out by what each count is about; a count it left out is nothing. */
export async function reportedCounts (app: ElectronApplication, chrome: Page) {
  const facts = await statedFacts(app, chrome, AGENT_NAME)
  const at = (key: string): number => facts[key] ?? 0
  const dashed = (name: string): string => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`).replace(/_/g, '-').toLowerCase()
  const group = <K extends string>(prefix: string, keys: readonly K[]): Record<K, number> => Object.fromEntries(keys.map((key) => [key, at(`${prefix}.${dashed(key)}`)])) as Record<K, number>
  return {
    conversations: facts['conversations'] ?? null,
    storageBytes: facts['storage-bytes'] ?? null,
    tasks: { ...group('tasks', ['done', 'stopped', 'paused', 'stepLimit', 'tokenLimit', 'failed', 'running', 'steps', 'tokens']), failures: Object.fromEntries(FAILURE_ENDS.flatMap((end) => at(`tasks.failed.${dashed(end)}`) > 0 ? [[end, at(`tasks.failed.${dashed(end)}`)]] : [])) as Record<string, number> },
    workspace: { ...group('workspace', ['files', 'bytes', 'checkpoints', 'restores']), calls: Object.fromEntries(TOOL_NAMES.map((tool) => [tool, group(`workspace.${dashed(tool)}`, ['ok', 'error'])])) as Record<typeof TOOL_NAMES[number], { ok: number, error: number }> },
    builds: { endings: group('builds', BUILD_ENDINGS), templates: group('sites', TEMPLATE_IDS) },
    codes: { plans: group('plans', PLAN_OUTCOMES), calls: Object.fromEntries(TOOL_CODES.map((code) => [code, group(`calls.${dashed(code.toLowerCase())}`, CALL_OUTCOMES)])) }
  }
}
