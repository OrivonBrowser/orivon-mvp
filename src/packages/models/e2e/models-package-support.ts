// What the specs of the AI models package share: the package's own page (`orivon://integrations/GUI/orivon.models`), asked as that page asks its host over the channel of its origin, what the page's storage
// holds (the page and its host are of one origin and partition), the package's row in the order of `LLM_0_1`, the questions its reach of a server raises, and what a bug report states of it.
import type { ElectronApplication, Page } from 'playwright'
import { seam } from '../../../../test/integrations/install-seam-support.js'
import { answeringWith } from '../../../../test/support/question-support.js'
import { drawnPage, openPackagePage } from '../../../../test/support/package-gui-support.js'
import { readReportPreview } from '../../../../test/support/report-preview.js'
import { findChrome, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { ConnectionKind } from '../gui-wire.js'
import type { ConnectionRow, ModelsAnswer, ModelsAsk, ModelsState } from '../gui-wire.js'
import { MODELS_CHANNEL } from '../gui-wire.js'
import { MODELS_APP_ID, MODELS_DECLARATION_ID, MODELS_GUI, MODELS_ORIGIN } from '../integration/declaration.js'

export const MODELS_PAGE_URL = `${MODELS_ORIGIN}/${MODELS_GUI}`
export const MODELS_PRINCIPAL = integrationPrincipal(MODELS_ORIGIN, MODELS_DECLARATION_ID) ?? ''
export const MODELS_ROW_ID = `${MODELS_ORIGIN}#${MODELS_DECLARATION_ID}`
/** The placeholder key a fixture is given; a fixture checks nothing about it. */
export const FIXTURE_KEY = 'sk-e2e-placeholder-0123456789'
/** The environment that gives a test build a keyring that encrypts, so the page's secrets can seal. */
export const KEYRING_ENV = { ORIVON_TEST_PASSWORD_KEYRING: '1' }

/** Starts the package's host, which the first start of a profile adds from its packet; waits for the row to be there. */
export async function startModelsHost (app: ElectronApplication): Promise<void> {
  let started: { ok: boolean, reason?: string } = { ok: false }
  const up = await waitFor(async () => { started = await seam<{ ok: boolean, reason?: string }>(app, 'start', MODELS_PRINCIPAL); return started.ok }, 60_000)
  if (!up) throw new Error(`the host of the AI models package did not start: ${JSON.stringify(started)}`)
}

/** The package's page, open and drawn once it has read the state from its host. */
export async function openModelsPage (app: ElectronApplication): Promise<Page> {
  await openPackagePage(app, findChrome(app), MODELS_APP_ID)
  let page: Page | undefined
  await waitFor(() => { page = drawnPage(app, MODELS_PAGE_URL); return page !== undefined }, 30_000)
  if (page === undefined) throw new Error('the page of the AI models package was not drawn')
  return page
}

/** The package's page with its host running: what every spec that adds a connection starts from. */
export async function connectionsPage (app: ElectronApplication): Promise<Page> {
  await startModelsHost(app)
  const page = await openModelsPage(app)
  await modelsState(page)
  return page
}

type Ask = ModelsAsk extends infer A ? A extends { readonly id: string } ? Omit<A, 'id'> : never : never

/** One ask of the package's host, sent as the package's page sends it, and what the host answered. */
export async function askModels (page: Page, ask: Ask): Promise<ModelsAnswer> {
  return await page.evaluate(async ([name, sent]) => await new Promise<ModelsAnswer>((resolve, reject) => {
    const channel = new BroadcastChannel(name as string)
    const id = `spec-${String(Math.random()).slice(2, 12)}`
    const timer = setTimeout(() => { channel.close(); reject(new Error('the host did not answer')) }, 90_000)
    channel.onmessage = (event: MessageEvent<ModelsAnswer>) => { if (event.data.id === id) { clearTimeout(timer); channel.close(); resolve(event.data) } }
    channel.postMessage({ ...(sent as object), id })
  }), [MODELS_CHANNEL, ask] as const)
}

/** An ask whose reach may raise the browser's question (a server of the person's at an address the declaration does not list), answered `Allow` as the person would. */
export const askAllowing = async (app: ElectronApplication, page: Page, ask: Ask): Promise<ModelsAnswer> => await answeringWith(app, 'Allow', askModels(page, ask))

export async function modelsState (page: Page): Promise<ModelsState> {
  const answer = await askModels(page, { type: 'state' })
  if (!answer.ok) throw new Error(answer.reason)
  return answer.state
}

export const rows = async (page: Page): Promise<readonly ConnectionRow[]> => (await modelsState(page)).rows
export const rowById = async (page: Page, id: string): Promise<ConnectionRow | undefined> => (await rows(page)).find((row) => row.id === id)

export interface Added { readonly kind: ConnectionKind, readonly name: string, readonly baseUrl?: string, readonly key?: string }

/** Adds a connection as the page's sheet does, answering the question a server on this computer raises. */
export async function tryConnection (app: ElectronApplication, page: Page, input: Added): Promise<ModelsAnswer> {
  return await askAllowing(app, page, { type: 'add', ...input })
}

/** Adds a connection and returns its row; throws when it is refused. */
export async function addConnection (app: ElectronApplication, page: Page, input: Added): Promise<ConnectionRow> {
  const before = new Set((await rows(page)).map((row) => row.id))
  const answer = await tryConnection(app, page, input)
  if (!answer.ok) throw new Error(`the connection was refused: ${answer.reason} ${answer.words}`)
  const made = answer.state.rows.find((row) => !before.has(row.id))
  if (made === undefined) throw new Error('no new connection is listed')
  return made
}

export async function removeConnection (page: Page, id: string): Promise<void> {
  const answer = await askModels(page, { type: 'remove', connection: id })
  if (!answer.ok) throw new Error(answer.words)
}

/** Puts the package's row first among the rows that answer `LLM_0_1`, so its connections are asked before any scripted model. */
export async function placePackageFirst (app: ElectronApplication): Promise<void> {
  const placed = await seam<{ ok: boolean, reason?: string }>(app, 'place', MODELS_ROW_ID, 'LLM_0_1', 0)
  if (!placed.ok) throw new Error(`the package's row was not placed first: ${JSON.stringify(placed)}`)
}

/** Puts connection `id` first in the package's own order. */
export async function orderFirst (page: Page, id: string): Promise<void> {
  for (let at = (await rows(page)).findIndex((row) => row.id === id); at > 0; at -= 1) await askModels(page, { type: 'order', connection: id, direction: 'up' })
}

/** The text the page's storage holds under `name` (`connections`, `usage`, `key:<id>`), or an empty string. */
export const stored = async (page: Page, name: string): Promise<string> => await page.evaluate((key) => window.localStorage.getItem(key) ?? '', name)
/** Every entry of the page's storage, as one text. */
export const allStored = async (page: Page): Promise<string> => await page.evaluate(() => JSON.stringify(Object.entries(window.localStorage)))

/** The connection's calls by how they ended, as the usage record holds them across its days. */
export async function outcomesOf (page: Page, id: string): Promise<Record<string, number>> {
  const days = JSON.parse(await stored(page, 'usage') || '{}') as Record<string, Record<string, { outcomes?: Record<string, number> }>>
  const total: Record<string, number> = {}
  const scan = (value: unknown): void => {
    if (typeof value !== 'object' || value === null) return
    for (const [name, each] of Object.entries(value)) {
      if (name === id) for (const [outcome, count] of Object.entries((each as { outcomes?: Record<string, number> }).outcomes ?? {})) total[outcome] = (total[outcome] ?? 0) + count
      else scan(each)
    }
  }
  scan(days)
  return total
}

/** The text of the report the person would send now. */
export async function reportText (app: ElectronApplication): Promise<string> {
  let text = ''
  await waitFor(async () => {
    const open = (): Page | undefined => app.windows().find((w) => w.url().startsWith('orivon://report') && !w.isClosed())
    for (let stale = open(); stale !== undefined; stale = open()) await stale.close()
    await findChrome(app).evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('report.open') })
    await waitFor(() => open() !== undefined)
    const page = open() as Page
    await page.waitForSelector('#report-what')
    await waitFor(async () => { text = (await readReportPreview(page)).text; return text !== '' }, 10_000)
    return text !== ''
  }, 30_000)
  return text
}
