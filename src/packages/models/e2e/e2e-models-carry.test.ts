// The model connections an earlier version kept move into the AI models package's page, from a profile that version left, in the real shell. The profile holds the connection file, the order with one
// connection switched off, the sealed keys, the ChatGPT plan's record and host key and the site key, and the paid switch turned on. When the package's host starts it takes them: the connections stand in
// the order they were asked with the off one off, the paid switch is on, the earlier files and keys are gone, the key the browser keeps for itself stays, and no key is in the profile in the clear.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/models/e2e/e2e-models-carry.test.ts
import { cpSync, existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron, profileDirOf } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { askModels, modelsState, openModelsPage, startModelsHost } from './models-package-support.js'

const FIXTURES = resolve('src/packages/models/main/tests/fixtures')
const PLAIN = /sk-earlier-key|refresh-earlier/

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** Every file of the profile under `dir`, as text, with its path. */
function filesOf (dir: string): Array<[string, string]> {
  return readdirSync(dir).flatMap((name): Array<[string, string]> => {
    const path = join(dir, name)
    try {
      return statSync(path).isDirectory() ? filesOf(path) : [[path, readFileSync(path, 'latin1')]]
    } catch {
      return []
    }
  })
}

it('[app:models-connections-are-carried] moves the connections, their order, the off one, the keys and the paid switch of an earlier profile into the package, and leaves no earlier copy or plain key behind', async () => {
  const env = { ORIVON_TEST_PASSWORD_KEYRING: '1' }
  const earlier = JSON.parse(readFileSync(join(FIXTURES, 'model-connections.json'), 'utf8')) as { connections: Array<{ id: string, kind: string }> }
  const idOf = (kind: string): string => earlier.connections.find((each) => each.kind === kind)?.id ?? ''
  const { app } = await launchShell({
    env,
    seedProfile: (dir: string) => {
      cpSync(FIXTURES, dir, { recursive: true })
      writeFileSync(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'models.fallbackToPerRequest': true } }))
    }
  })
  try {
    const profile = profileDirOf(app) as string
    await startModelsHost(app)
    const page = await openModelsPage(app)
    const [plan, hosted, local] = [idOf('chatgpt-plan'), idOf('openai'), idOf('ollama')]
    const arrived = await waitFor(async () => (await modelsState(page)).rows.length === 3, 60_000)
    expect(arrived, 'the three connections reach the page').toBe(true)
    await waitFor(() => !existsSync(join(profile, 'model-connections.json')), 30_000)
    const state = await modelsState(page)
    expect(state.rows.map((row) => [row.id, row.on])).toEqual([[plan, true], [hosted, true], [local, false]])
    expect(state.paid).toBe(true)
    expect(state.rows.map((row) => row.name)).toEqual(earlier.connections.length === 3 ? expect.arrayContaining(['OpenAI key', 'My server']) : [])
    expect(existsSync(join(profile, 'model-connections.json')), 'the earlier file is gone').toBe(false)
    const vault = JSON.parse(readFileSync(join(profile, 'model-credentials.json'), 'utf8')) as { secrets: Record<string, string> }
    expect(Object.keys(vault.secrets), 'only what the browser keeps for itself stays').toEqual(['site-model-ids'])
    for (const [path, text] of filesOf(profile)) expect(text, `no key in the clear in ${path}`).not.toMatch(PLAIN)
    // The hosted connection's key arrived where its row can use it: the page says it needs no new key.
    expect(state.rows.find((row) => row.id === hosted)?.state).toBe('connected')
    expect((await askModels(page, { type: 'change', connection: local, on: true })).ok).toBe(true)
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)
