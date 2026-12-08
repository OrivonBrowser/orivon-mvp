// Visual QA of the Gnosis Chain server rows in Settings > Web3, in light and in dark, audited, compared with a machine-local pixel baseline and
// written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them). The states: the choice on its own while Orivon's servers are
// asked; Your own servers with an execution address and a beacon address listed, their keys hidden; and the execution list refusing an address in
// the validator's words. Nothing reads the chain, so nothing is asked of any server. The release's checkpoint is taken to be the same age in every run, so
// the row that names it reads the same whatever the date, and the same picture an hour later is checked; the row that changes from run to run (the ports of the
// nodes on this computer) is left out of the comparison, and so is the checkpoint's row, which was recorded before its age was still.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.

import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { captureState, checkSamePicture, checkState, prepareWindow, repaintWindow, SCHEMES, type Check, type Rect, type StateSpec } from '../../../../test/support/qa-visual.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { openSettings } from '../../../../test/support/web3sites-kept-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const OWN_SERVERS = {
  'web3.gnosisServers': 'custom',
  'web3.gnosisRpcs': 'https://rpc.gnosis.example/v3/FAKE-KEY-0123456789abcdef\nhttp://192.168.1.20:8545',
  'web3.gnosisBeacon': 'https://beacon.gnosis.example/FAKE-KEY-0123456789abcdef'
}

/** A test build takes the release's own checkpoint to be this many days old, whenever the run is: the row that names its age reads "12 hours" on every date. */
const STILL_CHECKPOINT = { ORIVON_TEST_SHIPPED_CHECKPOINT_AGE_DAYS: '0.5' }

const AN_HOUR_MS = 3_600_000

/**
 * The box of a row of the page, once the row holds the words the node's status gives it. The page is drawn again when that status arrives, which a launch under load delays, and a box read from
 * the row drawn before is null by the time it is asked for: the row is measured once it holds its words, and asked again when the page was drawn between the two reads.
 */
async function boxOf (settings: Page, row: string): Promise<Rect> {
  const words = async (): Promise<string> => ((await settings.locator(`#row-${row} .value`).textContent().catch(() => null)) ?? '').trim()
  expect(await waitFor(async () => await words() !== ''), `the row ${row} holds its words`).toBe(true)
  const boxes: Rect[] = []
  expect(await waitFor(async () => {
    const found = await settings.locator(`#row-${row}`).boundingBox()
    if (found !== null) boxes.push(found)
    return found !== null
  }), `the row ${row} has a box`).toBe(true)
  return boxes[0] as Rect
}

/** The words of the checkpoint's row once the page has them, and the page as it is drawn. */
async function checkpointRow (app: ElectronApplication, settings: Page): Promise<{ words: string, picture: Buffer, servers: Rect }> {
  const rowWords = async (): Promise<string> => ((await settings.locator('#row-web3-checkpoint').textContent()) ?? '').trim()
  await waitFor(async () => (await rowWords()).includes('Checkpoint '))
  await repaintWindow(app, settings)
  const box = await boxOf(settings, 'web3-servers')
  return { words: await rowWords(), picture: await settings.screenshot(), servers: { x: Math.floor(box.x), y: Math.floor(box.y), width: Math.ceil(box.width) + 1, height: Math.ceil(box.height) + 1 } }
}

/** Moves the main process's clock on by an hour, opens the page again, and says whether the row and the whole page read as they did before. */
async function sameAnHourLater (check: Check, name: string, app: ElectronApplication, settings: Page): Promise<void> {
  const before = await checkpointRow(app, settings)
  await app.evaluate((_electron, ms) => { const real = Date.now; Date.now = () => real() + ms }, AN_HOUR_MS)
  await settings.reload()
  await settings.waitForSelector('#row-web3-gnosis-servers select')
  await showRows(settings)
  const after = await checkpointRow(app, settings)
  check(`the checkpoint row reads the same an hour later (${before.words} / ${after.words})`, before.words === after.words && before.words.includes('Checkpoint 12 hours old, shipped with this release.'))
  await checkSamePicture(check, `${name}: and the page is the same picture, pixel for pixel, but for the row of the nodes' ports`, before.picture, after.picture, [before.servers])
}

/** The window is taller for the lists, so the whole of the three rows is in the picture. */
const TALL = { width: 1280, height: 1000 }

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec, size?: { width: number, height: number }): Promise<void> {
  await prepareWindow(app, size)
  checkState(check, await captureState(app, name, spec))
}

/** A row's box in window coordinates: the Settings page is a view of the window, so its own coordinates are moved by the view's. */
async function rectOf (app: ElectronApplication, settings: Page, row: string): Promise<Rect> {
  const box = await boxOf(settings, row)
  const view = await app.evaluate(({ BaseWindow }) => {
    const [win] = BaseWindow.getAllWindows()
    const views = (win?.contentView.children ?? []) as unknown as Array<{ getBounds: () => { x: number, y: number }, webContents?: { getURL: () => string } }>
    return views.find((v) => (v.webContents?.getURL() ?? '').startsWith('orivon://settings'))?.getBounds() ?? { x: 0, y: 0 }
  })
  // Whole pixels, grown outwards: the comparison writes into the picture by pixel.
  const x = Math.floor(view.x + box.x)
  const y = Math.floor(view.y + box.y)
  return { x, y, width: Math.ceil(view.x + box.x + box.width) - x, height: Math.ceil(view.y + box.y + box.height) - y }
}

/** Shows the page with the Gnosis rows at its top, nothing focused and the pointer in the empty margin, so no control wears its hover or focus look. */
async function showRows (settings: Page): Promise<void> {
  await settings.evaluate(() => { document.getElementById('row-web3-gnosis-servers')?.scrollIntoView({ block: 'start' }); const active = document.activeElement; if (active instanceof HTMLElement) active.blur() })
  await settings.mouse.move(1270, 20)
}

for (const scheme of SCHEMES) {
  it(`Settings > Web3 shows the Gnosis Chain choice on its own while Orivon's servers are asked (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, env: STILL_CHECKPOINT })
    try {
      await runPhase('visual state of the Gnosis Chain choice', async (check) => {
        const settings = await openSettings(app, chrome, '/web3')
        await settings.waitForSelector('#row-web3-gnosis-servers select')
        await prepareWindow(app)
        await showRows(settings)
        check('the choice reads Orivon\'s servers and no list is drawn', await settings.locator('#row-web3-gnosis-servers select').inputValue() === 'orivon' && await settings.locator('#row-web3-gnosis-rpcs').count() === 0 && await settings.locator('#row-web3-gnosis-beacon').count() === 0)
        await state(check, app, `settings-web3-gnosis-servers-orivon-${scheme}`, {
          expected: 'orivon://settings/web3 is open with the row "Gnosis Chain servers" at the top of the page: its help text, which says Orivon\'s servers are the ones asked by default, that with your own they are asked instead and Orivon\'s are not tried when yours fail, that every answer is still checked on this computer, what a server learns, that a server of this computer or a home network is reached directly, that a private window through Nym always uses Orivon\'s servers, and that a change applies at once; on the right a select reading "Orivon\'s servers". No list and no field is drawn under it. The rows "Where it started from", "What the servers learn" and "Servers it asks" follow.',
          action: 'Opened orivon://settings/web3 on a fresh profile and scrolled the Gnosis Chain servers row to the top.',
          ignore: [await rectOf(app, settings, 'web3-checkpoint'), await rectOf(app, settings, 'web3-servers')]
        })
        await sameAnHourLater(check, `settings-web3-gnosis-servers-orivon-${scheme}`, app, settings)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`Settings > Web3 lists the person's own Gnosis Chain servers with their keys hidden, and the list refuses a bad address in words (${scheme})`, async () => {
    const { app, chrome } = await launchShell({
      scheme,
      env: STILL_CHECKPOINT,
      seedProfile: async (dir: string) => {
        await mkdir(dir, { recursive: true })
        await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: OWN_SERVERS }))
      }
    })
    try {
      await runPhase('visual states of the Gnosis Chain lists', async (check) => {
        const settings = await openSettings(app, chrome, '/web3')
        await settings.waitForSelector('#row-web3-gnosis-rpcs .host-list-item')
        await prepareWindow(app, TALL)
        await showRows(settings)
        const shown = (await settings.locator('#row-web3-gnosis-rpcs .host-list-item').allTextContents()).join(' ')
        const beacon = (await settings.locator('#row-web3-gnosis-beacon .host-list-item').allTextContents()).join(' ')
        check('both addresses are listed and neither shows its key', shown.includes('rpc.gnosis.example/••••') && shown.includes('http://192.168.1.20:8545') && beacon.includes('beacon.gnosis.example/••••') && !shown.includes('FAKE-KEY') && !beacon.includes('FAKE-KEY'))
        await state(check, app, `settings-web3-gnosis-servers-own-${scheme}`, {
          expected: 'orivon://settings/web3 is open with three rows at the top of the page. "Gnosis Chain servers" has a select reading "Your own servers". "Your Gnosis Chain servers" has its help (up to four addresses, asked in the order listed) and, under a field with an Add button, a list of two addresses: "https://rpc.gnosis.example/••••" and "http://192.168.1.20:8545", each with a remove button at its right. "Your Gnosis Chain beacon server" has its help (optional, the one server asked for a checkpoint) and a field that is disabled with the placeholder "Remove the address to add another", above one listed address "https://beacon.gnosis.example/••••". The word FAKE-KEY appears nowhere.',
          action: 'Opened orivon://settings/web3 on a profile saved with Your own servers, two execution addresses and a beacon address, and scrolled the Gnosis Chain servers row to the top.',
          ignore: [await rectOf(app, settings, 'web3-checkpoint'), await rectOf(app, settings, 'web3-servers')]
        }, TALL)

        await settings.locator('#row-web3-gnosis-rpcs input.host-list-field').fill('ftp://gnosis.example/key')
        await settings.locator('#row-web3-gnosis-rpcs button', { hasText: 'Add' }).click()
        check('the list refuses the address with the validator\'s words', await waitFor(async () => (await settings.locator('#row-web3-gnosis-rpcs .problem').textContent()) === 'An address starts with https://, or http:// for a computer of yours.'))
        await showRows(settings)
        await state(check, app, `settings-web3-gnosis-servers-refused-${scheme}`, {
          expected: 'The same page and rows as the previous state, with the field of "Your Gnosis Chain servers" holding "ftp://gnosis.example/key" and, under it and above the list, one line in the error colour reading "An address starts with https://, or http:// for a computer of yours." The list still holds the same two addresses. No other row changed.',
          action: 'Typed ftp://gnosis.example/key into the execution list\'s field and pressed Add.',
          ignore: [await rectOf(app, settings, 'web3-checkpoint'), await rectOf(app, settings, 'web3-servers')]
        }, TALL)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
