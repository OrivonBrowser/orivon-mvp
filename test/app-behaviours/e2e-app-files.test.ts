// What an app can count on from its own files beyond reading and writing them, driven from a real page over the real
// preload, IPC, broker and disk: the files folder listed, entries with their kinds, an empty folder removed, dates set,
// and many files held open. One launch; every check carries its behaviour's id (test/app-behaviours/catalogue.md).
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-files.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import { LIMITS } from '../../src/contracts/index.js'
import { appManifest, grantApp, pageCall, startAppServer, type AppServer } from './app-behaviour-support.js'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'

/** More files than all sites may hold between them, and more than a Windows process can open (8,192, the C runtime's own limit). */
const PROCESS_PROBE_FILES = 12_000

let server: AppServer

beforeAll(async () => { server = await startAppServer() })
afterAll(async () => {
  await server.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:fs-lists-its-own-root] [app:fs-readdir-says-kinds] [app:fs-rmdir-removes-only-empty-folders] [app:fs-utimes-sets-dates] [app:fs-holds-1024-open-files] [app:fs-chmod-sets-permission-bits] what an app does with its own files', async () => {
  const { app, chrome } = await launchShell()
  try {
    await runPhase('the app files', async (check) => {
      await grantApp(app, server.origin, appManifest('files', { fs: {} }), [{ capability: 'fs', patterns: [] }])
      const view = await visit(app, chrome, `${server.origin}/`)
      const out = await pageCall(server, view, async (ceiling: number) => {
        type Entry = { name: string, isFile: boolean, isDirectory: boolean }
        type Times = { atimeMs?: number, mtimeMs?: number }
        interface Sync { readdir: (p: string, o?: { kinds: boolean }) => unknown[], stat: (p: string) => { isDirectory: boolean, mtimeMs: number, mode: number }, mkdir: (p: string) => void, rmdir: (p: string) => void, utimes: (p: string, t: Times) => void, chmod: (p: string, m: number) => void }
        const orivon = (window as unknown as { orivon: {
          fs: {
            writeFile: (p: string, d: Uint8Array) => Promise<void>
            mkdir: (p: string) => Promise<void>
            rm: (p: string, o?: { recursive: boolean }) => Promise<void>
            readdir: (p: string, o?: { kinds: boolean }) => Promise<unknown[]>
            stat: (p: string) => Promise<{ isDirectory: boolean, mtimeMs: number, mode: number }>
            chmod: (p: string, m: number) => Promise<void>
            rmdir: (p: string) => Promise<void>
            utimes: (p: string, t: Times) => Promise<void>
            open: (p: string, f: string) => Promise<{ close: () => Promise<void> }>
          }
        } }).orivon
        const fs = orivon.fs
        const sync = (orivon as unknown as Record<symbol, { fs: Sync }>)[Symbol.for('orivon.synchronous')]!.fs
        const failure = async (run: () => unknown): Promise<string> => {
          try {
            await run()
            return 'ok'
          } catch (error) {
            const e = error as { code?: string, platformCode?: string }
            return e.platformCode === undefined ? String(e.code) : `${String(e.code)}/${e.platformCode}`
          }
        }
        const out: Record<string, unknown> = {}

        out['emptyRoot'] = await fs.readdir('.')
        await fs.writeFile('file.txt', new Uint8Array([1]))
        await fs.mkdir('full')
        await fs.writeFile('full/inner', new Uint8Array([2]))
        await fs.mkdir('empty')
        out['root'] = (await fs.readdir('.') as string[]).sort()
        out['rootStat'] = (await fs.stat('.')).isDirectory
        out['rootRemove'] = [await failure(async () => { await fs.rm('.', { recursive: true }) }), await failure(async () => { await fs.rmdir('.') })]

        const byName = (entries: Entry[]): Entry[] => entries.sort((a, b) => a.name.localeCompare(b.name))
        out['kinds'] = byName(await fs.readdir('.', { kinds: true }) as Entry[])
        out['syncKinds'] = byName(sync.readdir('.', { kinds: true }) as Entry[])

        out['rmdir'] = [
          await failure(async () => { await fs.rmdir('full') }),
          await failure(async () => { await fs.rmdir('file.txt') }),
          await failure(async () => { await fs.rmdir('gone') }),
          await failure(async () => { await fs.rmdir('empty') })
        ]
        sync.mkdir('again')
        sync.rmdir('again')
        out['afterRmdir'] = (await fs.readdir('.') as string[]).sort()

        const when = 1_234_567_890_000
        await fs.utimes('file.txt', { mtimeMs: when })
        out['dated'] = (await fs.stat('file.txt')).mtimeMs
        sync.utimes('full', { atimeMs: when, mtimeMs: when })
        out['syncDated'] = sync.stat('full').mtimeMs
        out['badDate'] = await failure(async () => { await fs.utimes('file.txt', { mtimeMs: -1 }) })
        await fs.writeFile('file.txt', new Uint8Array([3, 4]))
        out['rewritten'] = (await fs.stat('file.txt')).mtimeMs > when

        await fs.chmod('file.txt', 0o755)
        sync.chmod('full', 0o750)
        out['modes'] = [(await fs.stat('file.txt')).mode, sync.stat('full').mode]
        out['badModes'] = [await failure(async () => { await fs.chmod('file.txt', 0o444) }), await failure(async () => { await fs.chmod('file.txt', 0o4755) }), await failure(async () => { sync.chmod('full', 0o600) })]

        // Opens past the rate wait their turn; one refused for the rate all the same is made again.
        const open: Array<{ close: () => Promise<void> }> = []
        let refusal = ''
        while (refusal === '') {
          try {
            open.push(await fs.open('file.txt', 'r'))
          } catch (error) {
            const e = error as { code?: string, message?: string }
            if (e.code === 'limit' && e.message?.includes('too frequently') === true) await new Promise<void>((resolve) => { setTimeout(resolve, 250) })
            else refusal = `${String(e.code)} after ${String(open.length)}`
          }
          if (open.length > ceiling) refusal = 'no ceiling'
        }
        out['held'] = refusal
        for (const file of open) await file.close().catch(() => {})
        return out
      }, LIMITS.concurrentFileHandles) as unknown as Record<string, unknown>

      const is = (key: string, value: unknown): boolean => JSON.stringify(out[key]) === JSON.stringify(value)
      const show = (...keys: string[]): string => keys.map((key) => `${key}=${JSON.stringify(out[key])}`).join(' ')
      check("[app:fs-lists-its-own-root] readdir('.') answers for an empty files folder and lists it once written, stat('.') says a folder, and neither rm nor rmdir takes it", is('emptyRoot', []) && is('root', ['empty', 'file.txt', 'full']) && is('rootStat', true) && is('rootRemove', ['denied', 'denied']), show('emptyRoot', 'root', 'rootStat', 'rootRemove'))
      const kinds = [{ name: 'empty', isFile: false, isDirectory: true }, { name: 'file.txt', isFile: true, isDirectory: false }, { name: 'full', isFile: false, isDirectory: true }]
      check('[app:fs-readdir-says-kinds] readdir with kinds names each entry and what it is, on the asynchronous and synchronous calls', is('kinds', kinds) && is('syncKinds', kinds), show('kinds', 'syncKinds'))
      check('[app:fs-rmdir-removes-only-empty-folders] rmdir refuses a full folder, a file and a missing name, each by its errno, and removes an empty one', is('rmdir', ['exists/ENOTEMPTY', 'invalid/ENOTDIR', 'notFound/ENOENT', 'ok']) && is('afterRmdir', ['file.txt', 'full']), show('rmdir', 'afterRmdir'))
      check('[app:fs-utimes-sets-dates] stat answers the date utimes set, a later write moves it on, and a date before 1970 is refused', Math.abs((out['dated'] as number) - 1_234_567_890_000) < 1 && Math.abs((out['syncDated'] as number) - 1_234_567_890_000) < 1 && is('badDate', 'invalid') && is('rewritten', true), show('dated', 'syncDated', 'badDate', 'rewritten'))
      // Windows has no permission bits to answer with: the refusals are the same there, the modes are the system's.
      const modes = is('modes', process.platform === 'win32' ? [0o666, 0o666] : [0o755, 0o750])
      check('[app:fs-chmod-sets-permission-bits] stat answers the mode chmod set, and a mode that takes the owner\'s access or sets a special bit is refused', modes && is('badModes', ['invalid', 'invalid', 'invalid']), show('modes', 'badModes'))
      check('[app:fs-holds-1024-open-files] an app holds 1,024 open files and the next is refused as limit', is('held', `limit after ${String(LIMITS.concurrentFileHandles)}`), show('held'))

      const descriptors = await app.evaluate((_electron, most) => {
        const { closeSync, openSync } = process.getBuiltinModule('node:fs')
        const open: number[] = []
        let refusal = 'none'
        try {
          while (open.length < most) open.push(openSync(process.execPath, 'r'))
        } catch (error) {
          refusal = String((error as NodeJS.ErrnoException).code)
        } finally {
          for (const descriptor of open) closeSync(descriptor)
        }
        return { opened: open.length, refusal }
      }, PROCESS_PROBE_FILES)
      check('[app:fs-holds-1024-open-files] the browser\'s own process can open as many files as all sites may hold between them', descriptors.opened >= LIMITS.sharedFileHandles, `${process.platform}: ${JSON.stringify(descriptors)}`)
    })
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 3)
