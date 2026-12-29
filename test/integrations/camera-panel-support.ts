// What the specs of an Account's camera share: a site that offers the fixture Account (test/apps/integrations/camera-fixture/), a launch
// with a generated camera that installs it, the sheet that carries its panel (a signature's or the Account's setup), and the panel's buttons,
// each of which asks one question of the browser and keeps the answer for a spec to read.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import type { ConfirmSpec } from '../../src/main/shell/confirm-sheet/confirm-spec.js'
import { cameraFixtureSiteFiles } from '../apps/integrations/camera-fixture/site.mjs'
import { askConfirm, waitConfirm } from '../support/confirm-support.js'
import { snapshotWindows } from '../support/qa-evidence.mjs'
import { waitFor } from '../support/smoke-helpers.mjs'
import { PANEL_SPEC, launchPanelSite, waitForPageAt, windowViews } from './panel-support.js'
import type { PanelRun } from './panel-support.js'

export const CAMERA_SITE = 'camsite.eth'
export const CAMERA_ORIGIN = `https://${CAMERA_SITE}`
export const CAMERA_PANEL_URL = `${CAMERA_ORIGIN}/panel.html`
export const CAMERA_PRINCIPAL = integrationPrincipal(CAMERA_ORIGIN, 'camkey') ?? ''
export const CAMERA_NAME = 'Fixture Camera Account'
/** A generated test pattern for the camera. Never the flag that answers the permission question for the page: the question is what is measured. */
const FAKE_DEVICES = '--use-fake-device-for-media-stream'

/** Launches the shell with a generated camera on a site that offers the fixture Account, installs it and leaves its host stopped. */
export async function launchCameraSite (options: { readonly camera?: boolean } = {}): Promise<PanelRun> {
  return await launchPanelSite({
    site: { name: CAMERA_SITE, files: cameraFixtureSiteFiles({ camera: options.camera ?? true }), appId: 'app.orivon.integrations.camera' },
    ids: ['camkey'],
    args: [FAKE_DEVICES]
  })
}

/** The sheet an Account's setup is shown in, as `setupSpecOf` builds it. */
export const SETUP_SPEC: ConfirmSpec = {
  asker: { kind: 'internal', label: CAMERA_NAME },
  verb: 'be set up',
  code: 'ACCOUNT_0_1',
  facts: { headline: `${CAMERA_NAME} setup`, rows: [], chips: [] },
  operationScore: 'not rated',
  risk: 'low',
  body: { kind: 'integration', origin: CAMERA_ORIGIN, path: '/panel.html' },
  setup: true
}

/** A signature's sheet whose body is the fixture Account's panel. */
export const SIGNATURE_SPEC: ConfirmSpec = { ...PANEL_SPEC, body: { kind: 'integration', origin: CAMERA_ORIGIN, path: '/panel.html' } }

/** Asks for `spec` and waits for the panel to be laid over its body and loaded. */
export async function openCameraPanel (app: ElectronApplication, spec: ConfirmSpec): Promise<{ readonly sheet: Page, readonly panel: Page, readonly n: number }> {
  const n = await askConfirm(app, spec)
  const sheet = await waitConfirm(app, false)
  expect(await waitFor(async () => (await windowViews(app, CAMERA_PANEL_URL)).panel?.visible === true, 30_000)).toBe(true)
  const panel = await waitForPageAt(app, CAMERA_PANEL_URL)
  await panel.waitForLoadState('load')
  return { sheet, panel, n }
}

export type Question = 'cam' | 'camMic' | 'mic' | 'screen' | 'frame'
const BUTTON: Record<Question, string> = { cam: '#cam', camMic: '#cam-mic', mic: '#mic', screen: '#screen', frame: '#frame' }

/** Presses the panel's button for `question` and resolves to what it settled to, once it is not pending. */
export async function askFromPanel (panel: Page, question: Question): Promise<string> {
  await panel.evaluate((key) => { (window as unknown as { __r: Record<string, string | null> }).__r[key] = null }, question)
  await panel.click(BUTTON[question], { noWaitAfter: true, timeout: 15_000 })
  let result = 'pending'
  expect(await waitFor(async () => {
    result = await panel.evaluate((key) => String((window as unknown as { __r: Record<string, string | null> }).__r[key]), question)
    return result !== 'pending' && result !== 'null'
  }, 30_000), `${question}: ${result}`).toBe(true)
  return result
}

/** The state of the tracks of the stream the panel was last given: `video:live`, or `none`. */
export async function heldTracks (panel: Page): Promise<string> {
  return await panel.evaluate(() => {
    const stream = (window as unknown as { __stream: MediaStream | null }).__stream
    return stream === null ? 'none' : stream.getTracks().map((track) => `${track.kind}:${track.readyState}`).join(',')
  })
}

/** What the line over the panel says: the words in its title (the whole line) and whether the camera part is drawn. */
export async function bandOf (sheet: Page): Promise<{ readonly title: string, readonly camera: string | null }> {
  return await sheet.evaluate(() => ({
    title: document.querySelector('.cs-shownby')?.getAttribute('title') ?? '',
    camera: document.querySelector('.cs-shownby-camera')?.textContent ?? null
  }))
}

/** Waits until the camera part of the line is drawn (or gone), and resolves to the line. */
export async function bandWhen (sheet: Page, cameraOn: boolean): Promise<string> {
  expect(await waitFor(async () => ((await bandOf(sheet)).camera !== null) === cameraOn, 20_000), `the line over the panel should ${cameraOn ? 'say' : 'stop saying'} that the camera is on`).toBe(true)
  return (await bandOf(sheet)).title
}

/** Writes the window as the person sees it, with the panel over the sheet, when `ORIVON_UI_SHOTS_DIR` is set. */
export async function shoot (app: ElectronApplication, name: string): Promise<void> {
  const dir = process.env['ORIVON_UI_SHOTS_DIR']
  if (dir === undefined) return
  mkdirSync(dir, { recursive: true })
  const snap = await snapshotWindows(app)
  const composite = snap.composites[0]?.png
  if (composite !== undefined) writeFileSync(join(dir, `${name}.png`), composite)
}
