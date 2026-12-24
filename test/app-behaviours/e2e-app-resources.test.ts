// How much of this computer an app can count on: many open files with nothing declared, and more than the safe
// values once it declares them and the person allows it. One launch; every check carries its behaviour's id
// (test/app-behaviours/catalogue.md).
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-resources.test.ts
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { filePoolFrom } from '../../src/broker/handles/file-pool.js'
import { LIMITS } from '../../src/contracts/index.js'
import { appManifest, grantApp, pageCall, startAppServer, type AppServer } from './app-behaviour-support.js'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { answerQuestion, noNativeDialogs, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'

/** As many files as the browser's own process is asked to open, one over the other. */
const PROCESS_PROBE_FILES = 12_000

let plain: AppServer
let heavy: AppServer

beforeAll(async () => { plain = await startAppServer(); heavy = await startAppServer() })
afterAll(async () => {
  await plain.close()
  await heavy.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Orivon {
  app: {
    undeclaredResources?: Record<string, number>
    grants: () => Promise<Array<{ capability: string, patterns: string[] }>>
    requestGrant: (request: { capability: string }) => Promise<boolean>
  }
  fs: {
    open: (path: string, flags: string) => Promise<{
      write: (o: { position: number, data: Uint8Array }) => Promise<unknown>
      read: (o: { position: number, length: number }) => Promise<Uint8Array>
      close: () => Promise<void>
    }>
  }
}

it('[app:fs-holds-2000-open-files] [app:resources-above-the-safe-value-are-asked] [app:resources-grant-is-read-back] what an app may use of this computer', async () => {
  const { app, chrome } = await launchShell()
  try {
    await runPhase('resources', async (check) => {
      await stubNativeDialogs(app)
      // The pool the broker shares out has to fit in what the browser's own process can really open.
      const limit = await app.evaluate(() => process.platform === 'linux'
        ? Number(/^Max open files\s+(\d+)/m.exec(process.getBuiltinModule('node:fs').readFileSync('/proc/self/limits', 'utf8'))?.[1])
        : process.platform === 'darwin' ? 10_240 : 8192)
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
      console.log(`the browser process: limit ${String(limit)}, ${JSON.stringify(descriptors)}`)
      check('[app:fs-holds-2000-open-files] the browser\'s own process can open as many files as all sites may hold between them', descriptors.opened >= Math.min(PROCESS_PROBE_FILES, filePoolFrom(limit)), `${process.platform}: limit ${String(limit)} ${JSON.stringify(descriptors)}`)

      await grantApp(app, plain.origin, appManifest('plain', { fs: {} }), [{ capability: 'fs', patterns: [] }])
      const view = await visit(app, chrome, `${plain.origin}/`)
      const out = await pageCall(plain, view, async () => {
        const orivon = (window as unknown as { orivon: Orivon }).orivon
        // The call budget paces file calls past a burst, so a refusal for the rate is waited out.
        const paced = async <T>(run: () => Promise<T>): Promise<T> => {
          for (;;) {
            try {
              return await run()
            } catch (error) {
              const e = error as { code?: string, message?: string }
              if (e.code !== 'limit' || e.message?.includes('too frequently') !== true) throw error
              await new Promise<void>((resolve) => { setTimeout(resolve, 250) })
            }
          }
        }
        const files: Array<Awaited<ReturnType<Orivon['fs']['open']>>> = []
        for (let i = 0; i < 2000; i += 100) {
          files.push(...await Promise.all(Array.from({ length: 100 }, async () => await paced(async () => await orivon.fs.open('shared.bin', 'a+')))))
        }
        await paced(async () => await files[0]!.write({ position: 0, data: new Uint8Array([7]) }))
        const last = await paced(async () => await files.at(-1)!.read({ position: 0, length: 1 }))
        const held = files.length
        for (const file of files) await paced(async () => await file.close())
        return { held, read: last[0], safe: orivon.app.undeclaredResources, grants: (await orivon.app.grants()).map((grant) => grant.capability) }
      })
      check('[app:fs-holds-2000-open-files] an app that declares nothing holds 2,000 files open and works on them', out.held === 2000 && out.read === 7 && !out.grants.includes('resources'), JSON.stringify(out))
      check('[app:resources-grant-is-read-back] the page reads the safe values from orivon.app', JSON.stringify(out.safe) === JSON.stringify(LIMITS.undeclaredResources), JSON.stringify(out.safe))

      await grantApp(app, heavy.origin, appManifest('heavy', { fs: {}, resources: { openFiles: 200_000, programs: 8, threads: 1000 } }), [{ capability: 'fs', patterns: [] }])
      const big = await visit(app, chrome, `${heavy.origin}/`)
      const asked = pageCall(heavy, big, async () => await (window as unknown as { orivon: Orivon }).orivon.app.requestGrant({ capability: 'resources' }))
      const panel = await waitQuestion(app)
      const said = await readQuestion(panel)
      mkdirSync(join('qa-artifacts', 'latest'), { recursive: true })
      await panel.screenshot({ path: join('qa-artifacts', 'latest', 'resources-question.png') })
      check('[app:resources-above-the-safe-value-are-asked] the question is a warning naming only what is above the safe values', said.warning && said.message.includes('Use a lot of this computer: up to 200,000 open files and 1,000 threads at once') && said.detail.includes('This can slow down or stop other programs.') && !said.message.includes('programs and'), JSON.stringify(said))
      await answerQuestion(app, 'Allow')
      const after = await pageCall(heavy, big, async () => (await (window as unknown as { orivon: Orivon }).orivon.app.grants()).filter((grant) => grant.capability === 'resources').map((grant) => grant.patterns))
      check('[app:resources-grant-is-read-back] the page reads back what was granted', await asked === true && JSON.stringify(after) === JSON.stringify([['openFiles:200000', 'threads:1000']]), JSON.stringify(after))
      expect(await noNativeDialogs(app)).toEqual([])
    })
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 3)
