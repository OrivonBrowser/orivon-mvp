// What an earlier build of the agent left in a profile, moved to the storage of its new address: the real shell at the old address keeps a
// conversation and three files with their checkpoints, then the move runs over that profile in a browser process of its own, which holds
// the two real sessions. The new storage then holds the same records, the old one holds nothing, and a second run changes nothing.
// The browser does not start the move by itself yet: this launch calls it.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/agent/e2e/e2e-agent-carry.test.ts
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'esbuild'
import { _electron } from 'playwright'
import type { ElectronApplication } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { launchModelsWithNode } from './builtin-agent-codes-support.js'
import { INDEX_SECOND, PROMPT, startWithFiles } from './builtin-agent-workspace-support.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { profileOf } from '../../../../test/web3/app-update-support.js'
import type { DatabaseDump } from '../main/carry-pages.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 30 + APP_CLOSE_RACE_MS * 4 + 300_000

const scratch = mkdtempSync(join(tmpdir(), 'agent-carry-e2e-'))
let profile: string | undefined

afterAll(async () => {
  rmSync(scratch, { recursive: true, force: true })
  if (profile !== undefined) rmSync(profile, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** A browser process that runs nothing but the move and the reader, on the profile it is given: the code under test, bundled as it is. */
async function mover (): Promise<string> {
  const outfile = join(scratch, 'main.cjs')
  await build({
    bundle: true, platform: 'node', format: 'cjs', external: ['electron'], outfile, logLevel: 'warning',
    stdin: {
      resolveDir: join(import.meta.dirname, '../main'),
      loader: 'ts',
      contents: `
        import { app, session } from 'electron'
        import { agentCarryFor, inPageOf } from './carry-lend.js'
        import { readDatabases, writeDatabases } from './carry-pages.js'
        import { partitionOfKind } from '../../../main/integration-host/host-partition.js'
        app.on('window-all-closed', () => {})
        const partition = (origin) => partitionOfKind('installed', origin, 'agent')
        globalThis.seed = async (from, to) => {
          const read = await inPageOf(session.fromPartition(partition(from)), from, '(' + readDatabases.toString() + ')()')
          const written = await inPageOf(session.fromPartition(partition(to)), to, '(' + writeDatabases.toString() + ')(' + JSON.stringify(read.text) + ', [])')
          await session.fromPartition(partition(from)).clearStorageData()
          return written
        }
        globalThis.dump = async (origin) => JSON.parse((await inPageOf(session.fromPartition(partition(origin)), origin, '(' + readDatabases.toString() + ')()')).text)
        globalThis.move = async (to) => { await agentCarryFor({ folder: app.getPath('userData'), isPrivate: false, to: { origin: to, declarationId: 'agent' } })() }
      `
    }
  })
  return outfile
}

const OLD = 'https://agent.orivon.invalid'
const NEW = 'https://agent.orivon.eth'
const records = (dumps: readonly DatabaseDump[]): number => dumps.reduce((sum, database) => sum + database.stores.reduce((each, store) => each + store.records.length, 0), 0)

async function onProfile<T> (main: string, run: (app: ElectronApplication) => Promise<T>): Promise<T> {
  const { ELECTRON_RUN_AS_NODE: _unset, ...env } = process.env as Record<string, string>
  const app = await _electron.launch({ args: [main, `--user-data-dir=${profile as string}`, '--no-sandbox', '--mute-audio'], env })
  try {
    await app.evaluate(async ({ app: electron }) => { await electron.whenReady() })
    return await run(app)
  } finally {
    await app.close()
  }
}

const dump = async (app: ElectronApplication, origin: string): Promise<DatabaseDump[]> =>
  await app.evaluate(async (_electron, at) => await (globalThis as unknown as { dump: (origin: string) => Promise<DatabaseDump[]> }).dump(at), origin)
const move = async (app: ElectronApplication): Promise<void> => {
  await app.evaluate(async (_electron, to) => { await (globalThis as unknown as { move: (to: string) => Promise<void> }).move(to) }, NEW)
}

it('the conversations, workspace and counts an earlier build kept are all at the new address after the move, gone from the old one, and a second run changes nothing', async () => {
  const run = await launchModelsWithNode()
  try {
    await startWithFiles(run)
    profile = profileOf(run.app)
    await closeElectron(run.app, { keepProfile: true })
  } finally {
    await run.close().catch(() => undefined)
  }
  const main = await mover()

  // What an earlier version kept stood at the address it had, so what this run's agent wrote is put there and taken from the new one.
  const before = await onProfile(main, async (app) => {
    expect(await app.evaluate(async (_electron, [from, to]) => await (globalThis as unknown as { seed: (from: string, to: string) => Promise<string> }).seed(from as string, to as string), [NEW, OLD])).toBe('written')
    const old = await dump(app, OLD)
    expect(old.map((database) => database.name).sort()).toEqual(['orivon-agent', 'orivon-agent-codes', 'orivon-agent-workspace'])
    expect(JSON.stringify(old)).toContain(PROMPT)
    expect(JSON.stringify(old)).toContain(JSON.stringify(INDEX_SECOND).slice(1, -1))
    await move(app)
    return old
  })
  expect(JSON.parse(readFileSync(join(profile as string, 'agent-carry.json'), 'utf8'))).toEqual({ state: 'done' })

  await onProfile(main, async (app) => {
    expect(await dump(app, NEW)).toEqual(before)
    expect(records(await dump(app, OLD))).toBe(0)
    await move(app)
    expect(await dump(app, NEW)).toEqual(before)
  })
  expect(existsSync(join(profile as string, 'Partitions'))).toBe(true)
}, TEST_TIMEOUT_MS)
