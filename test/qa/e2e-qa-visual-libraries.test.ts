// Visual QA of the Libraries page of orivon://settings/integrations when the shared-library store cannot do its work as usual: the list of libraries cannot be
// read, its file is nearly as large as this version reads, copies lie in the folder that the list does not show, a listed copy is damaged, and a
// Remove is refused for want of room. Each profile is seeded with the files
// of the state, the page is opened as a person does, and the state is audited, compared with a machine-local pixel baseline and written to
// qa-artifacts/latest/states/ for a reader (npm run qa:report lists them), in light and in dark.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { openIntegrations, waitDisarmed } from '../support/integrations-page-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type StateSpec } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

const LIMIT = 8 * 1024 * 1024

/** A module of `bytes` bytes that starts as WebAssembly does, with the hash it is kept under. */
function moduleOf (seed: string, bytes: number): { readonly sha256: string, readonly body: Buffer } {
  const body = Buffer.concat([Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]), Buffer.alloc(bytes - 8, seed)])
  return { sha256: createHash('sha256').update(body).digest('hex'), body }
}

const entryFor = (name: string, version: string, module: { readonly sha256: string, readonly body: Buffer }, usedBy: readonly string[]): Record<string, unknown> =>
  ({ id: `lib.${name}`, version, sha256: module.sha256, bytes: module.body.byteLength, firstFetchMs: 1_700_000_000_000, usedBy })

/** The libraries folder of a profile: the modules, and the text of `index.json`. */
function seedLibraries (dir: string, modules: ReadonlyArray<{ readonly sha256: string, readonly body: Buffer }>, index: string): void {
  const root = join(dir, 'libraries')
  mkdirSync(root, { recursive: true })
  for (const module of modules) writeFileSync(join(root, `${module.sha256}.wasm`), module.body)
  writeFileSync(join(root, 'index.json'), index)
}

const SQLITE = moduleOf('s', 1_200_000)
const HASHER = moduleOf('h', 90_000)
const LEFT_A = moduleOf('a', 400_000)
const LEFT_B = moduleOf('b', 2_100_000)
const LEFT_C = moduleOf('c', 6_000)
const LEFT_D = moduleOf('d', 3_000)
const LEFT_E = moduleOf('e', 2_000)

const openLibraries = async (app: ElectronApplication, chrome: Page): Promise<Page> => {
  const page = await openIntegrations(app, chrome, '/type/library')
  await page.waitForSelector('.irow.library-row, .empty-state')
  return page
}

for (const scheme of SCHEMES) {
  it(`the Libraries page says the list of libraries cannot be read, what the browser does and how to mend it, and not that nothing is here (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, seedProfile: (dir: string) => { seedLibraries(dir, [SQLITE], '{"version":2,"copies":[]}') } })
    try {
      await runPhase('visual state of the Libraries page with a list that cannot be read', async (check) => {
        const page = await openLibraries(app, chrome)
        await page.waitForSelector('.empty-state strong')
        const words = await page.locator('.empty-state').allTextContents()
        check('the page names the list that cannot be read', words.join(' ').includes('The list of libraries cannot be read'), words.join(' '))
        check('the page never says nothing is here', !words.join(' ').includes('Nothing here yet'))
        check('no Remove button is offered while the list cannot be read', (await page.getByRole('button', { name: /^Remove/ }).count()) === 0)
        await state(check, app, `libraries-unreadable-${scheme}`, {
          expected: 'orivon://settings/integrations is open on "Libraries": the Settings sidebar with its one line "Integrations" highlighted and a small orange dot at its right end, no line nested under it. The pane shows a small link "Integrations" with a chevron pointing left before it over the title "Libraries", a sentence that says what a library is, and one notice box with the bold title "The list of libraries cannot be read" over grey sentences that say the browser leaves that file and the copies beside it as they are, keeps no new library, and that closing Orivon and mending the file or moving it out of the folder leaves the copies either way. There is no list of rows, no "Nothing here yet" and no button. The box is inside the pane, not cut, with its text readable in light and in dark',
          action: 'Started a profile whose libraries folder holds one module and an index.json of another version, and opened Libraries.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the Libraries page says the file of the list is nearly as large as is read, that removing a library frees little of it, and the way out that works (${scheme})`, async () => {
    const made = (filler: number): string => `{"version":1,"libraries":${JSON.stringify([entryFor('sqlite3', '3.46.0', SQLITE, ['https://a.example', 'https://b.example'])])},"filler":"${'x'.repeat(filler)}"}`
    const { app, chrome } = await launchShell({ scheme, seedProfile: (dir: string) => { seedLibraries(dir, [SQLITE], made(LIMIT - 100 - made(0).length)) } })
    try {
      await runPhase('visual state of the Libraries page with a list nearly as large as it may be', async (check) => {
        const page = await openLibraries(app, chrome)
        await page.waitForSelector('.empty-state strong')
        const words = (await page.locator('.empty-state').allTextContents()).join(' ')
        check('the page says the list is full', words.includes('The list of libraries is full'), words)
        check('the page says removing a library frees little of it and names the way out', words.includes('frees little of it') && words.includes('move index.json out of the libraries folder'), words)
        check('the copy that is listed is still listed', (await page.locator('.irow.library-row').count()) === 1)
        await state(check, app, `libraries-full-by-size-${scheme}`, {
          expected: 'orivon://settings/integrations is open on "Libraries". Above the list is one notice box with the bold title "The list of libraries is full" over grey sentences that say removing a library below frees little of it, that nothing in this window empties the rest, and that the way out is to close Orivon, move index.json out of the libraries folder of the profile and start it again. Under it is one row, "sqlite3 3.46.0", with a coloured letter tile, the grey line "used by 2 Web3sites · 1.2 MB · sha256:" followed by four characters and two dots, and a red "Remove" button at the right. Nothing overlaps and nothing is cut',
          action: 'Started a profile whose index.json lists one library and is 100 bytes short of the size this version reads, and opened Libraries.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the Libraries page shows the copies in the folder that the list does not show, with their count and size, and asks twice before it removes them (${scheme})`, async () => {
    const index = JSON.stringify({ version: 1, libraries: [entryFor('sqlite3', '3.46.0', SQLITE, ['https://a.example']), entryFor('hasher', '1.0.2', HASHER, ['https://a.example', 'https://b.example'])], later: { note: 'a member of a later version' } })
    let profile = ''
    const { app, chrome } = await launchShell({ scheme, seedProfile: (dir: string) => { profile = dir; seedLibraries(dir, [SQLITE, HASHER, LEFT_A, LEFT_B, LEFT_C], index) } })
    /** The copies in the folder, by file name. */
    const folder = (): string[] => readdirSync(join(profile, 'libraries')).filter((name) => name.endsWith('.wasm')).sort()
    const named = (...modules: Array<{ readonly sha256: string }>): string[] => modules.map((module) => `${module.sha256}.wasm`).sort()
    try {
      await runPhase('visual state of the Libraries page with copies the list does not show', async (check) => {
        const page = await openLibraries(app, chrome)
        await page.waitForSelector('.empty-state strong')
        const words = (await page.locator('.empty-state').allTextContents()).join(' ')
        check('the page counts the three copies and their size', words.includes('3 copies are in the folder and not in the list') && words.includes('They take 2.5 MB'), words)
        check('the two listed copies are drawn as rows', (await page.locator('.irow.library-row').count()) === 2)
        const all = page.getByRole('button', { name: 'Remove all 3' })
        check('the button reads Remove all 3', (await all.count()) === 1)
        await all.click()
        check('the first press arms the button', await waitFor(async () => (await page.getByRole('button', { name: 'Press again to remove 3' }).count()) === 1))
        check('the first press removes nothing: all five copies are in the folder', folder().join() === named(SQLITE, HASHER, LEFT_A, LEFT_B, LEFT_C).join(), folder().join())
        await page.mouse.move(1230, 420)
        await state(check, app, `libraries-unlisted-armed-${scheme}`, {
          expected: 'orivon://settings/integrations is open on "Libraries". Above the list is one box with the bold title "3 copies are in the folder and not in the list" over grey sentences that give their size (2.5 MB), say the browser could not be sure that nothing needs them, and say removing them frees the space and cannot be undone; under the sentences is a red button that reads "Press again to remove 3", drawn in its pressed-once look. Under the box are two rows, "hasher 1.0.2" (used by 2 Web3sites, 90 kB) and "sqlite3 3.46.0" (used by 1 Web3site, 1.2 MB), each with a red "Remove" button. Nothing overlaps and nothing is cut',
          action: 'Started a profile whose libraries folder holds two listed modules and three the list does not show, with a member in index.json of a later version, opened Libraries and pressed Remove all once.'
        })
        // The capture may have taken longer than the first press stays armed: the two presses are made again, one after the other.
        await waitDisarmed(page.getByRole('button', { name: 'Press again to remove 3' }))
        await page.getByRole('button', { name: 'Remove all 3' }).click()
        await page.getByRole('button', { name: 'Press again to remove 3' }).click()
        check('the second press removes the copies and the box goes', await waitFor(async () => (await page.locator('.empty-state strong').count()) === 0))
        check('the page says what the press removed', await waitFor(async () => (await page.locator('p.muted').filter({ hasText: 'Removed 3 copies that the list did not show.' }).count()) === 1))
        check('the two listed copies stay, on the page and in the folder', (await page.locator('.irow.library-row').count()) === 2 && folder().join() === named(SQLITE, HASHER).join(), folder().join())
        await page.mouse.move(1230, 420)
        await state(check, app, `libraries-unlisted-removed-${scheme}`, {
          expected: 'orivon://settings/integrations is open on "Libraries". Under the title and the sentence that says what a library is, one grey line reads "Removed 3 copies that the list did not show." The two rows stay under it, "hasher 1.0.2" and "sqlite3 3.46.0", each with a red "Remove" button. The box about copies in the folder is gone and so is "Nothing here yet". Nothing overlaps and nothing is cut',
          action: 'Pressed Remove all a second time, within the time the first press stays armed.'
        })
        check('the line on the page is no live region, so that a screen reader is told once', (await page.locator('p.muted[role="status"]').count()) === 0)
        await page.getByRole('button', { name: 'Remove hasher' }).click()
        check('the next press on the list clears what the removal said', await waitFor(async () => (await page.locator('p.muted').filter({ hasText: 'Removed 3 copies' }).count()) === 0))
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}

for (const scheme of SCHEMES) {
  it(`the Libraries page marks, on its own row, a listed copy that is damaged, and marks no other (${scheme})`, async () => {
    const index = JSON.stringify({ version: 1, libraries: [entryFor('sqlite3', '3.46.0', SQLITE, ['https://a.example']), entryFor('hasher', '1.0.2', HASHER, ['https://a.example', 'https://b.example'])] })
    const { app, chrome } = await launchShell({
      scheme,
      seedProfile: (dir: string) => {
        seedLibraries(dir, [SQLITE], index)
        writeFileSync(join(dir, 'libraries', `${HASHER.sha256}.wasm`), HASHER.body.subarray(0, 40_000))
      }
    })
    try {
      await runPhase('visual state of the Libraries page with a damaged copy', async (check) => {
        const page = await openLibraries(app, chrome)
        await page.waitForSelector('.irow.library-row')
        const rows = page.locator('.irow.library-row')
        check('both listed copies are drawn as rows', (await rows.count()) === 2)
        const damaged = page.locator('.irow.library-row', { hasText: 'hasher 1.0.2' })
        const whole = page.locator('.irow.library-row', { hasText: 'sqlite3 3.46.0' })
        check('the damaged copy says so in words', (await damaged.innerText()).includes('This copy is damaged or missing, so no Web3site uses it'), await damaged.innerText())
        check('the whole copy says nothing of it', !(await whole.innerText()).includes('damaged'), await whole.innerText())
        check('the damaged copy can be removed from its own row', (await damaged.getByRole('button', { name: 'Remove hasher' }).count()) === 1)
        await page.mouse.move(1230, 420)
        await state(check, app, `libraries-damaged-copy-${scheme}`, {
          expected: 'orivon://settings/integrations is open on "Libraries". Under the title and the sentence that says what a library is, two rows. "hasher 1.0.2" has a coloured letter tile, the grey line "used by 2 Web3sites · 90 kB · sha256:" followed by four characters and two dots, and under it a third line in a warm orange-brown ink that reads "This copy is damaged or missing, so no Web3site uses it. A kept Web3site that loads this library with a good copy of its own puts it back; you can also remove it." The line wraps inside the row and is not cut. "sqlite3 3.46.0" has a coloured letter tile and its grey line "used by 1 Web3site · 1.2 MB · sha256:" followed by four characters and two dots, and no third line. Each row has a red "Remove" button at the right. There is no notice box',
          action: 'Started a profile whose index.json lists two libraries and whose libraries folder holds the whole file of one and a file of the other cut short, and opened Libraries.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the Libraries page says a Remove was refused for want of room in the list, that nothing was removed, and how to make room (${scheme})`, async () => {
    const entry = { ...entryFor('sqlite3', '3.46.0', SQLITE, ['https://a.example']), mirror: 7 }
    const made = (filler: number): string => `{"version":1,"libraries":${JSON.stringify([entry])},"filler":"${'x'.repeat(filler)}"}`
    const beside = [LEFT_A, LEFT_B, LEFT_C, LEFT_D, LEFT_E]
    let profile = ''
    const { app, chrome } = await launchShell({ scheme, seedProfile: (dir: string) => { profile = dir; seedLibraries(dir, [SQLITE, ...beside], made(LIMIT - 60 - made(0).length)) } })
    const folder = (): string[] => readdirSync(join(profile, 'libraries')).filter((name) => name.endsWith('.wasm')).sort()
    const everything = [SQLITE, ...beside].map((module) => `${module.sha256}.wasm`).sort()
    try {
      await runPhase('visual state of the Libraries page with a Remove refused for want of room', async (check) => {
        const page = await openLibraries(app, chrome)
        await page.waitForSelector('.irow.library-row')
        await page.getByRole('button', { name: 'Remove sqlite3' }).click()
        check('the first press arms the button', await waitFor(async () => (await page.getByRole('button', { name: 'Confirm removing sqlite3' }).count()) === 1))
        await page.getByRole('button', { name: 'Confirm removing sqlite3' }).click()
        const banner = page.getByRole('alert').filter({ hasText: 'Nothing was removed' })
        check('the page says nothing was removed and that the list has no room', await waitFor(async () => (await banner.isVisible()) && (await banner.innerText()).includes('Nothing was removed: the list of libraries has no room left to keep safe the copies beside this one')), await banner.innerText())
        const words = await banner.innerText()
        check('the page says how to make room', words.includes('not in the list may make room') && words.includes('move index.json out of the libraries folder of the profile and start it again'), words)
        check('the page does not stop at "could not be saved"', !words.includes('could not be saved'), words)
        check('the library is still listed', (await page.locator('.irow.library-row').count()) === 1)
        check('every copy is still in the folder', folder().join() === everything.join(), folder().join())
        await page.mouse.move(1230, 420)
        await state(check, app, `libraries-remove-no-room-${scheme}`, {
          expected: 'orivon://settings/integrations is open on "Libraries". Under the page heading "Integrations" and the small link "Integrations" with a chevron pointing left, at the top of the pane\'s content, is a red error bar that reads "Nothing was removed: the list of libraries has no room left to keep safe the copies beside this one. Removing copies this page shows as not in the list may make room. Otherwise close Orivon, move index.json out of the libraries folder of the profile and start it again: the copies stay, and are then listed here as not in the list." Under it are the title "Libraries", the sentence that says what a library is, a notice box with the bold title "The list of libraries is full", and a box about "5 copies are in the folder and not in the list" with a red button "Remove all 5". Last, one row, "sqlite3 3.46.0", with a red "Remove" button (not pressed). Nothing overlaps and nothing is cut, and the error bar wraps inside the pane',
          action: 'Started a profile whose index.json lists one library with a key this version does not know, is 60 bytes short of the size this version reads and has five more copies beside it, opened Libraries and pressed Remove twice on the row.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
