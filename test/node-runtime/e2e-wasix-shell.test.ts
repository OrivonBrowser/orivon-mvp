// What a script in the shell a site is given finds in its files and leaves behind: the folders at `/`, a file another
// tab changes under an open descriptor, the threads of a script that is killed, and a hard link whose tab is closed.
// And which file the shell is to itself when the page names it by a path.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/node-runtime/e2e-wasix-shell.test.ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import type { Manifest } from '../../src/contracts/index.js'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { findChrome, HERMETIC_RESOLVER, waitFor } from '../support/smoke-helpers.mjs'
import { closeElectronApp, navigateToFixture, waitForPageGlobal } from '../support/e2e-helpers.js'
import { newTab, openSite } from '../app-behaviours/tab-tunnel-support.js'
import { bundleForApp, serveApp } from './pinned-app.js'
import type { ShellApi } from './wasix-shell-entry.js'

const PROGRAMS = fileURLToPath(new URL('../../node_modules/orivon-shim/src/shim/wasix/programs/', import.meta.url))
const ORIGIN = 'https://wasix-shell-e2e.orivon.test'
const TITLE = 'wasix shell'
/** How long a change made in another tab may take to reach a program that holds the file. */
const SEEN_WITHIN_MS = 500
/** Threads a renderer starts and ends on its own, whatever the page runs. */
const SLACK = 3
const BESIDE = 'its data\n'
/** More links than are made before the tab is closed, and few enough to be looked through at once. */
const LINKS = 400

let app: ElectronApplication
let first: Page
let shellSum: string

type Shell = { wasixShell: ShellApi }
const start = async (view: Page, script: string, inPage?: string, named?: { argv0: string, files?: object[] }): Promise<number> =>
  await view.evaluate(({ script, inPage, named }) => (globalThis as unknown as Shell).wasixShell.start(script, inPage, named), { script, inPage, named })
const printed = async (view: Page, id: number): Promise<{ text: string, ended: boolean }> => await view.evaluate((of) => (globalThis as unknown as Shell).wasixShell.printed(of), id)
const write = async (view: Page, id: number, text: string): Promise<void> => { await view.evaluate(({ id, text }) => { (globalThis as unknown as Shell).wasixShell.write(id, text) }, { id, text }) }

async function until (view: Page, id: number, text: string, ms = 30_000): Promise<string> {
  await waitFor(async () => { const state = await printed(view, id); return state.ended || state.text.includes(text) }, ms)
  return (await printed(view, id)).text
}

async function run (view: Page, script: string, inPage?: string, named?: { argv0: string, files?: object[] }): Promise<string> {
  const id = await start(view, script, inPage, named)
  expect(await waitFor(async () => (await printed(view, id)).ended, 60_000), script).toBe(true)
  return (await printed(view, id)).text
}

async function openBeside (): Promise<{ id: string, view: Page }> {
  const chrome = findChrome(app) as Page
  const id = await newTab(chrome)
  return { id, view: await openSite(app, chrome, `${ORIGIN}/`, TITLE, 'wasixShell', [first]) }
}

async function closeTab (tab: { id: string, view: Page }): Promise<void> {
  await (findChrome(app) as Page).click(`[data-id="${tab.id}"] .close`)
  expect(await waitFor(async () => tab.view.isClosed())).toBe(true)
}

beforeAll(async () => {
  app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
  const files: Record<string, Uint8Array> = {
    '/app.js': await bundleForApp(fileURLToPath(new URL('./wasix-shell-entry.ts', import.meta.url))),
    '/index.html': new TextEncoder().encode(`<!doctype html><html><head><title>${TITLE}</title><script src="/app.js"></script></head><body></body></html>`)
  }
  for (const name of readdirSync(PROGRAMS)) if (name.endsWith('.gz')) files[`/orivon-programs/${name}`] = readFileSync(join(PROGRAMS, name))
  // The shell, served as a program of the site's own: the utilities it runs are the ones every site is given.
  files['/bin/dash.wasm'] = new Uint8Array(gunzipSync(readFileSync(join(PROGRAMS, 'dash.wasm.gz'))))
  shellSum = createHash('sha256').update(files['/bin/dash.wasm'] as Uint8Array).digest('hex')
  files['/data/beside'] = new TextEncoder().encode(BESIDE)
  const manifest: Manifest = {
    orivonApiVersion: 0, id: 'app.orivon.wasix-shell-e2e', name: 'wasix shell e2e fixture', version: '1.0.0', entry: 'index.html',
    assets: Object.keys(files).map((path) => path.slice(1)).filter((path) => path !== 'index.html'), crossOriginIsolated: true,
    capabilities: { fs: { quotaBytes: 64 * 1_048_576 } }
  }
  expect(await serveApp(app, ORIGIN, manifest, 'fs', files)).toEqual({ granted: true, registered: true })
  first = await navigateToFixture(app, `${ORIGIN}/`, TITLE) as unknown as Page
  await waitForPageGlobal(first as never, 'wasixShell')
}, 120_000)

afterAll(async () => {
  await closeElectronApp(app)
  expect(await assertNoElectronSurvivors()).toEqual([])
}, 60_000)

/** The threads of the renderer the fixture's first tab runs in: every Worker of its programs is one. Linux's /proc. */
async function threads (): Promise<number> {
  const pid = await app.evaluate(({ webContents }, origin) => webContents.getAllWebContents().find((one) => one.getURL().startsWith(origin))?.getOSProcessId(), ORIGIN)
  return readdirSync(`/proc/${String(pid)}/task`).length
}

describe('a script in the shell a site is given', () => {
  it('[app:wasix-root-lists-orivon-folder] lists the folder orivon beside the files of the site, which are in /orivon/app too', async () => {
    const text = await run(first, 'echo mine > kept.txt; ls /; echo ---; ls /orivon; echo ---; cat /kept.txt /orivon/app/kept.txt')
    const [root, above, kept] = text.split('---\n')
    expect(root?.split('\n')).toEqual(expect.arrayContaining(['kept.txt', 'orivon']))
    expect(above?.split('\n')).toContain('app')
    expect(kept).toBe('mine\nmine\n')
  }, 90_000)

  it('[app:wasix-open-file-sees-another-tab] reads through an open descriptor what a program of another tab writes, and after that program moves the file', async () => {
    // The holder reads on without a pause and without anything being sent to it: whatever arrives from outside a
    // program makes it look at its files again, which would hide what is tested.
    const wait = (name: string): string => `until read ${name} <&3; do :; done; echo "got $${name}"`
    const holder = await start(first, `echo one > held; exec 3<held; ${wait('a')}; ${wait('b')}; ${wait('c')}`)
    expect(await until(first, holder, 'got one\n')).toBe('got one\n')
    const other = await openBeside()
    for (const [script, line] of [['echo two >> held', 'two'], ['mv held moved; echo three >> moved', 'three']] as const) {
      await run(other.view, script)
      await new Promise((resolve) => { setTimeout(resolve, SEEN_WITHIN_MS) })
      expect((await printed(first, holder)).text).toContain(`got ${line}\n`)
    }
    await closeTab(other)
  }, 120_000)

  // The count of threads is read from /proc.
  it.skipIf(process.platform !== 'linux')('[app:wasix-killed-script-leaves-no-threads] keeps no thread of a script killed while it starts programs, nor of those programs', async () => {
    await run(first, '(sleep 0; true) & wait')
    const before = await threads()
    for (const after of [1, 3, 6, 10, 15]) {
      const id = await start(first, 'i=0; while [ $i -lt 30 ]; do (sleep 300; true) & i=$((i+1)); echo "n$i"; done; wait')
      expect(await until(first, id, `n${after}\n`)).toContain(`n${after}\n`)
      // The programs have threads of their own here, or the count below would prove nothing. The script goes on starting them meanwhile.
      expect(await waitFor(async () => await threads() > before + SLACK, 10_000), 'the programs got no threads').toBe(true)
      await first.evaluate((of) => { (globalThis as unknown as Shell).wasixShell.killAll(of) }, id)
      const gone = await waitFor(async () => await threads() <= before + SLACK, 30_000)
      expect(gone, `${String(await threads())} threads after ${String(after)} starts were killed, ${String(before)} before any`).toBe(true)
    }
  }, 180_000)

  it('[app:wasix-hard-link-whole-or-absent] leaves a hard link whole or not there when the tab that makes it is closed', async () => {
    for (const after of [1, 5, 11, 17, 29, 41]) {
      const folder = `links-${after}`
      // Sixteen lines of seventeen bytes: 272 bytes, which every name of the file has to lead to.
      await run(first, `mkdir ${folder}; i=0; while [ $i -lt 16 ]; do echo 0123456789abcdef; i=$((i+1)); done > ${folder}/source`)
      const tab = await openBeside()
      // In the tab's own page, so that closing the tab ends it in the middle of its links.
      const id = await start(tab.view, `i=0; while [ $i -lt ${LINKS} ]; do ln ${folder}/source ${folder}/$i; i=$((i+1)); echo "n$i"; done; sleep 300`, shellSum)
      expect(await until(tab.view, id, `n${after}\n`)).toContain(`n${after}\n`)
      await closeTab(tab)
      expect(await run(first, `find ${folder} -type f ! -size 272c; echo checked`)).toBe('checked\n')
      // The source and the links made: the program ended with its tab, before it made them all.
      const names = Number(await run(first, `ls ${folder} | wc -l`))
      expect(names).toBeGreaterThan(after)
      expect(names, 'the program ran on after its tab was closed').toBeLessThan(LINKS)
    }
  }, 180_000)

  it('[app:wasix-program-is-the-file-argv0-names] answers /proc/self/exe with the path the page names it by, and finds what lies beside it', async () => {
    const own = '/usr/lib/shell-e2e/sh'
    const files = [
      { path: own, url: '/bin/dash.wasm', sha256: shellSum, executable: true },
      { path: '/usr/lib/shell-e2e/beside', url: '/data/beside', sha256: createHash('sha256').update(BESIDE).digest('hex'), size: BESIDE.length }
    ]
    // Asked in a substitution: a shell given one command becomes that program.
    const itself = 'exe=$(readlink /proc/$$/exe); echo "$exe"'
    expect(await run(first, `${itself}; cat "\${exe%/*}/beside"`, shellSum, { argv0: own, files })).toBe(`${own}\n${BESIDE}`)
    // A bare name changes nothing, and neither does a path where another file is.
    expect(await run(first, itself, shellSum, { argv0: 'sh' })).toBe('/bin/dash.wasm\n')
    await run(first, 'echo other > /orivon/app/taken')
    expect(await run(first, itself, shellSum, { argv0: '/orivon/app/taken' })).toBe('/bin/dash.wasm\n')
  }, 120_000)
})
