// An Account that holds the camera grant, in its hidden host and in its panel. The panel of a sheet that shows it is given a video track when
// it asks, with no question, and the line over the panel says the camera is on from then until the panel ends; the hidden host, the
// microphone (alone or beside the camera), the screen, a frame inside the panel and an Account that does not declare the camera are
// refused; switching the grant off closes the panel and ends the host, the sheet showing its own details, and a later request is read from the ledger again. A generated
// camera stands in for the device; the flag that skips the permission question is never used.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-integration-camera.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { confirmResults, finishConfirm } from '../support/confirm-support.js'
import { assertNoElectronSurvivors, mainOutput } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { seam } from './channel-support.js'
import { CAMERA_NAME, CAMERA_ORIGIN, CAMERA_PANEL_URL, CAMERA_PRINCIPAL as PRINCIPAL, SETUP_SPEC, SIGNATURE_SPEC, askFromPanel, bandOf, bandWhen, heldTracks, launchCameraSite, openCameraPanel, shoot } from './camera-panel-support.js'
import { windowViews } from './panel-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const PLAIN_LINE = `Shown by ${CAMERA_NAME} (${CAMERA_ORIGIN})`
const CAMERA_LINE = `Shown by ${CAMERA_NAME}, camera on (${CAMERA_ORIGIN})`
const REFUSED = 'ERR:NotAllowedError'

const hostCamera = async (app: ElectronApplication): Promise<string> => await seam<string>(app, 'call', PRINCIPAL, 'hostCamera')
const panelGone = async (app: ElectronApplication): Promise<boolean> => await waitFor(async () => (await windowViews(app, CAMERA_PANEL_URL)).panel === null, 30_000)

it('[app:account-panel-camera-opens-in-its-sheet] [app:account-panel-camera-refuses-all-else] gives the panel of a signature\'s sheet the camera, says so over the panel until it ends, and refuses everything else it asks for', async () => {
  const run = await launchCameraSite()
  const { app } = run
  try {
    await stubNativeDialogs(app)
    // The host holds the grant too, yet it has no panel to show and nobody to tell, so it is refused.
    const started = await seam<{ ok: boolean, reason?: string }>(app, 'start', PRINCIPAL)
    expect(started, JSON.stringify(started)).toMatchObject({ ok: true })
    expect(await hostCamera(app)).toBe(REFUSED)

    const { sheet, panel, n } = await openCameraPanel(app, SIGNATURE_SPEC)
    expect(await bandOf(sheet)).toEqual({ title: PLAIN_LINE, camera: null })

    // Anything but video alone is refused, and a refusal does not say the camera is on.
    expect(await askFromPanel(panel, 'camMic')).toBe(REFUSED)
    expect(await askFromPanel(panel, 'mic')).toBe(REFUSED)
    expect(await askFromPanel(panel, 'screen')).toMatch(/^ERR:/)
    expect(await askFromPanel(panel, 'frame')).toBe(REFUSED)
    expect(await heldTracks(panel)).toBe('none')
    expect(await bandOf(sheet)).toEqual({ title: PLAIN_LINE, camera: null })

    // The row is the consent: no question is drawn, and the panel is given a live video track.
    expect(await askFromPanel(panel, 'cam')).toBe('tracks:video:live')
    expect(await heldTracks(panel)).toBe('video:live')
    expect(await bandWhen(sheet, true)).toBe(CAMERA_LINE)
    expect(await sheet.locator('.cs-shownby-camera').textContent()).toBe(', camera on')
    expect(await sheet.locator('.cs-strip').count()).toBe(0)
    await shoot(app, 'camera-on-signature')

    // The sheet ends and the panel with it: the line over a later panel starts with the camera off.
    expect(await confirmResults(app)).toEqual([])
    await finishConfirm(app, n)
    expect(await panelGone(app)).toBe(true)
    const next = await openCameraPanel(app, SIGNATURE_SPEC)
    expect(await bandOf(next.sheet)).toEqual({ title: PLAIN_LINE, camera: null })
    await finishConfirm(app, next.n)

    expect(await noNativeDialogs(app)).toEqual([])
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS * 4)

it('[app:account-panel-camera-opens-in-its-sheet] gives the panel of an Account\'s setup the camera, and ends it with Close', async () => {
  const run = await launchCameraSite()
  const { app } = run
  try {
    await stubNativeDialogs(app)
    const { sheet, panel } = await openCameraPanel(app, SETUP_SPEC)
    expect(await bandOf(sheet)).toEqual({ title: PLAIN_LINE, camera: null })
    expect(await askFromPanel(panel, 'cam')).toBe('tracks:video:live')
    expect(await bandWhen(sheet, true)).toBe(CAMERA_LINE)
    await shoot(app, 'camera-on-setup')
    await sheet.locator('.cs-close').click({ timeout: 10_000 })
    expect(await panelGone(app)).toBe(true)
    expect(await noNativeDialogs(app)).toEqual([])
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS * 4)

it('[app:account-panel-camera-grant-switch-ends-it] [app:account-devices-and-camera-are-ledger-grants] closes the panel and ends the host when the camera row is switched off, refuses the next request, and answers from the ledger again once it is back on', async () => {
  const run = await launchCameraSite()
  const { app } = run
  try {
    await stubNativeDialogs(app)
    const first = await openCameraPanel(app, SIGNATURE_SPEC)
    expect(await askFromPanel(first.panel, 'cam')).toBe('tracks:video:live')
    expect(await bandWhen(first.sheet, true)).toBe(CAMERA_LINE)

    // The camera the panel holds is not left running: the panel closes, the sheet drops its box and its line for the browser's own details, and the host leaves.
    await seam(app, 'setGrant', PRINCIPAL, 'capability:media.camera', false)
    expect(await panelGone(app)).toBe(true)
    expect(await bandWhen(first.sheet, false)).toBe('')
    expect(await first.sheet.locator('.cs-body-panel').count()).toBe(0)
    expect(await first.sheet.locator('.cs-body-details').count()).toBe(1)
    expect(await waitFor(async () => !(await seam<string[]>(app, 'live')).includes(PRINCIPAL), 30_000)).toBe(true)
    await finishConfirm(app, first.n)

    // A panel opened while the row is off asks and is refused, and the line stays as it was.
    const second = await openCameraPanel(app, SIGNATURE_SPEC)
    expect(await askFromPanel(second.panel, 'cam')).toBe(REFUSED)
    expect(await bandOf(second.sheet)).toEqual({ title: PLAIN_LINE, camera: null })

    // The ledger is read at each request: the same panel is given the camera once the row is on, with no restart.
    await seam(app, 'setGrant', PRINCIPAL, 'capability:media.camera', true)
    expect(await askFromPanel(second.panel, 'cam')).toBe('tracks:video:live')
    expect(await bandWhen(second.sheet, true)).toBe(CAMERA_LINE)
    await finishConfirm(app, second.n)
    expect(await panelGone(app)).toBe(true)

    expect(await noNativeDialogs(app)).toEqual([])
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS * 4)

it('[app:account-panel-camera-refuses-all-else] refuses the camera to an Account that does not declare it', async () => {
  const run = await launchCameraSite({ camera: false })
  const { app } = run
  try {
    await stubNativeDialogs(app)
    const { sheet, panel, n } = await openCameraPanel(app, SIGNATURE_SPEC)
    expect(await askFromPanel(panel, 'cam')).toBe(REFUSED)
    expect(await heldTracks(panel)).toBe('none')
    expect(await bandOf(sheet)).toEqual({ title: PLAIN_LINE, camera: null })
    await finishConfirm(app, n)
    expect(await noNativeDialogs(app)).toEqual([])
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS * 4)
