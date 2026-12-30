// A page in Orivon sees what a page in Chromium of the same version sees: the globals and every interface's members,
// `window.chrome`, the navigator, the permissions and the request headers, against a reference recorded from Chrome for
// Testing. Each difference left is written down with its reason in ../support/chromium-parity/differences.json, and one
// that is not, or no longer is, fails. A site that checks that its browser is what it says refuses one that is not.
//
// The reference is recorded on Linux; other systems compare the headers and `window.chrome` only. After an Electron
// upgrade: node scripts/qa/record-chromium-reference.mjs, then mend what this spec lists.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/page/e2e-chromium-parity.test.ts
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { factsOf, problemsOf } from '../support/chromium-parity/facts.mjs'
import { PARITY_HOST, PARITY_LANGUAGE_ENV, startParityServer } from '../support/chromium-parity/server.mjs'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { selfSigned } from '../support/self-signed.js'

const read = (file: string): unknown => JSON.parse(readFileSync(fileURLToPath(new URL(`../support/chromium-parity/${file}`, import.meta.url)), 'utf8'))

let app: ElectronApplication
let dir: string
let server: Awaited<ReturnType<typeof startParityServer>>
let told: ReturnType<typeof factsOf>
let chromiumHere: string

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-parity-'))
  const { cert, key, spki } = selfSigned(dir, [PARITY_HOST])
  server = await startParityServer({ cert, key })
  const launched = await launchShell({ args: server.args(spki), env: PARITY_LANGUAGE_ENV })
  app = launched.app
  chromiumHere = await app.evaluate(() => process.versions.chrome)
  await visit(app, launched.chrome, server.address)
  told = factsOf(await server.result)
}, 180_000)

afterAll(async () => {
  await closeElectron(app)
  await server.close()
  rmSync(dir, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:page-sees-what-chromium-shows] a page sees what a page in Chromium of the same version sees, but for the differences written down', () => {
  const reference = read('reference.json') as { chromium: string, groups: typeof told }
  expect(chromiumHere.split('.')[0], `Electron has Chromium ${chromiumHere} and the reference is ${reference.chromium}: run node scripts/qa/record-chromium-reference.mjs and mend what this spec then lists`)
    .toBe(reference.chromium.split('.')[0])
  const problems = problemsOf(reference.groups, told, read('differences.json') as Parameters<typeof problemsOf>[2], process.platform)
  expect(problems.join('\n')).toBe('')
}, QA_TEST_TIMEOUT_MS)
