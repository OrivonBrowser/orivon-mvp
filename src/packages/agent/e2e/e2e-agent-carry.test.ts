// The agent an earlier build shipped becomes the agent of the package, on a profile that build wrote (`earlier-profile-support.ts`), in the real shell: at the first start the panel lists the
// conversation and the workspace lists the files, the mode, the daily limit and what the person had switched on and off are theirs, every record kept at the old address is at the new one and none is left at
// the old one. A second start on the same profile changes nothing, and what the person changed in between stays.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/agent/e2e/e2e-agent-carry.test.ts
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'esbuild'
import { _electron } from 'playwright'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { framedOverlay, panelPage, sidePanel, toggleAgent } from '../../../../test/integrations/ai-agent-panel-support.js'
import { entryPath, openIntegrations } from '../../../../test/support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron, profileDirOf } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import type { DatabaseDump } from '../main/carry-pages.js'
import { AGENT_PANEL_URL, AGENT_PRINCIPAL, AGENT_ROW, connected, messagesOf } from './builtin-agent-support.js'
import { filesOf, openFiles } from './builtin-agent-workspace-support.js'
import { EARLIER_LIMIT, EARLIER_PROMPT, writeEarlierProfile } from './earlier-profile-support.js'

const OLD = 'https://agent.orivon.invalid'
const NEW = 'https://agent.orivon.eth'
const scratch = mkdtempSync(join(tmpdir(), 'agent-carry-e2e-'))
let profile: string | undefined

afterAll(async () => {
  rmSync(scratch, { recursive: true, force: true })
  if (profile !== undefined) rmSync(profile, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** A browser process that runs nothing but a reader of what an address keeps in the profile it is given. */
async function reader (): Promise<string> {
  const outfile = join(scratch, 'main.cjs')
  await build({
    bundle: true, platform: 'node', format: 'cjs', external: ['electron'], outfile, logLevel: 'warning',
    stdin: {
      resolveDir: join(import.meta.dirname, '../main'),
      loader: 'ts',
      contents: `
        import { app, session } from 'electron'
        import { inPageOf } from './carry-lend.js'
        import { readDatabases } from './carry-pages.js'
        import { partitionOfKind } from '../../../main/integration-host/host-partition.js'
        app.on('window-all-closed', () => {})
        globalThis.dump = async (origin) => JSON.parse((await inPageOf(session.fromPartition(partitionOfKind('installed', origin, 'agent')), origin, '(' + readDatabases.toString() + ')()')).text)
      `
    }
  })
  return outfile
}

/** What each of `origins` keeps in the profile at `dir`. */
async function keptAt (main: string, dir: string, origins: readonly string[]): Promise<DatabaseDump[][]> {
  const { ELECTRON_RUN_AS_NODE: _unset, ...env } = process.env as Record<string, string>
  const app = await _electron.launch({ args: [main, `--user-data-dir=${dir}`, '--no-sandbox', '--mute-audio'], env })
  try {
    await app.evaluate(async ({ app: started }) => { await started.whenReady() })
    const dumps: DatabaseDump[][] = []
    for (const origin of origins) dumps.push(await app.evaluate(async (_started, at) => await (globalThis as unknown as { dump: (origin: string) => Promise<DatabaseDump[]> }).dump(at), origin))
    return dumps
  } finally {
    await app.close()
  }
}

/** Every record of `dumps`, as `database/store key` and its value. */
const recordsOf = (dumps: readonly DatabaseDump[]): Array<[string, string]> =>
  dumps.flatMap((database) => database.stores.flatMap((store) => store.records.map((record): [string, string] => [`${database.name}/${store.name} ${JSON.stringify(record.key)}`, JSON.stringify(record.value)])))

/** The rows of what the agent uses, on its entry in Integrations: the words of each that has a switch, by whether it is on. */
async function usesOf (page: Page): Promise<{ on: string[], off: string[] }> {
  await page.locator('#section-uses li .switch').first().waitFor()
  const rows = await page.locator('#section-uses li').filter({ has: page.locator('.switch') }).evaluateAll((items) => items.map((item) => ({
    words: `${item.getAttribute('title') ?? ''} ${item.textContent ?? ''}`,
    on: item.querySelector('.switch')?.getAttribute('aria-checked') === 'true'
  })))
  return { on: rows.filter((row) => row.on).map((row) => row.words), off: rows.filter((row) => !row.on).map((row) => row.words) }
}

interface Shown {
  readonly panel: Page
  readonly page: Page
  readonly site: string
  readonly mode: string
  readonly use: string
  readonly box: string
  readonly uses: { readonly on: string[], readonly off: string[] }
}

/** What the person sees of the agent: its panel, the browser's frame above it and its entry in Integrations. */
async function agentAsShown (app: ElectronApplication, chrome: Page): Promise<Shown> {
  await toggleAgent(app)
  const panel = await panelPage(app, AGENT_PANEL_URL)
  expect(await connected(panel), 'the panel connects').toBe(true)
  const overlay = await framedOverlay(app)
  const site = (await sidePanel(app)).guest?.frame?.site ?? ''
  const mode = ((await overlay.locator('.sp-mode-button').textContent()) ?? '').trim()
  const page = await openIntegrations(app, chrome, entryPath(AGENT_ROW))
  const limit = page.locator('#section-uses li.budget')
  await limit.waitFor()
  return {
    panel, page, site, mode,
    use: (await limit.locator('.budget-use').textContent()) ?? '',
    box: await limit.locator('.budget-input').inputValue(),
    uses: await usesOf(page)
  }
}

/** Opens the first conversation the panel lists, and gives the titles it lists. */
async function openConversation (panel: Page): Promise<string[]> {
  await panel.locator('#history').click()
  const listed = panel.locator('#conversations .open')
  await listed.first().waitFor()
  const titles = await panel.locator('#conversations .title').allTextContents()
  await listed.first().click()
  expect(await waitFor(async () => (await messagesOf(panel)).length >= 2, 20_000), 'the conversation opens').toBe(true)
  return titles
}

it('[app:agent-keeps-an-earlier-profile] the conversation, the files, the mode, the daily limit and the switches of the agent an earlier build shipped are the agent\'s of the package, once, and nothing is left at the old address', async () => {
  const main = await reader()
  const copy = join(scratch, 'profile')
  mkdirSync(copy)
  writeEarlierProfile(copy)
  const [before] = await keptAt(main, copy, [OLD])
  const kept = recordsOf(before ?? [])
  expect((before ?? []).map((database) => database.name).sort()).toEqual(['orivon-agent', 'orivon-agent-codes', 'orivon-agent-workspace'])
  expect(kept.length).toBeGreaterThan(0)
  expect(JSON.stringify(before)).toContain(EARLIER_PROMPT)

  const first = await launchShell({ seedProfile: (dir: string) => { writeEarlierProfile(dir) } })
  try {
    profile = profileDirOf(first.app) as string
    const shown = await agentAsShown(first.app, first.chrome)
    expect(shown.site).toContain('agent.orivon.eth')
    expect(shown.mode).toContain('Edit automatically')
    expect(shown.use).toContain(`of ${EARLIER_LIMIT.toLocaleString('en-US')} tokens used today`)
    expect(shown.uses.off, shown.uses.off.join('\n')).toHaveLength(2)
    for (const words of ['Change where your names point', 'Publish files to Swarm']) expect(shown.uses.off.join('\n')).toContain(words)
    for (const words of ['Read web pages as text', 'Keep files on this computer through IPFS', 'Publish files from this computer to the IPFS network']) expect(shown.uses.on.join('\n')).toContain(words)
    expect(await openConversation(shown.panel)).toEqual([EARLIER_PROMPT])
    await openFiles(shown.panel, 3)
    expect((await filesOf(shown.panel)).map((file) => file.path)).toEqual(['index.html', 'notes.txt', 'style.css'])
    // The person switches one of theirs off: the next start does not carry it back.
    const publish = shown.page.locator('#section-uses li[title*="Publish files from this computer to the IPFS network"] .switch')
    await publish.click()
    expect(await waitFor(async () => (await publish.getAttribute('aria-checked')) === 'false', 20_000)).toBe(true)
  } finally {
    await closeElectron(first.app, { keepProfile: true })
  }

  const dir = profile as string
  const text = (path: string): string => existsSync(join(dir, path)) ? readFileSync(join(dir, path), 'utf8') : ''
  expect(JSON.parse(text('agent-carry.json'))).toEqual({ state: 'done' })
  expect(JSON.parse(text('agent-modes.json'))).toMatchObject({ agents: [{ principal: AGENT_PRINCIPAL, mode: 'edits' }] })
  expect(text('integrations/grants.json')).not.toContain(OLD)
  const [now, left] = await keptAt(main, dir, [NEW, OLD])
  const held = new Map(recordsOf(now ?? []))
  for (const [key, value] of kept) expect(held.get(key), key).toBe(value)
  expect(recordsOf(left ?? [])).toEqual([])

  const second = await launchShell({ reuseProfile: dir })
  try {
    const shown = await agentAsShown(second.app, second.chrome)
    expect(shown.mode).toContain('Edit automatically')
    expect(shown.box.replace(/,/g, '')).toBe(String(EARLIER_LIMIT))
    expect(shown.uses.off, shown.uses.off.join('\n')).toHaveLength(3)
    expect(await openConversation(shown.panel)).toEqual([EARLIER_PROMPT])
  } finally {
    await closeElectron(second.app)
  }
}, QA_TEST_TIMEOUT_MS * 2)
