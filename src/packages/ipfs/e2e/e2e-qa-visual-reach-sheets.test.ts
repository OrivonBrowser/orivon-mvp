// Visual QA of the sheets that tell the person who can open a site published from this computer: the sheet before the announce, with the line
// that says whose address visitors and the network will see when the router's port is the way in (and the same sheet when a hole is punched in the
// router that opens no port), and the notice that says visitors cannot open the site, why, and what can be done, in order (and the two notices for a
// hole that could not be punched, as they are while the node punches and as they are once it listens on its port again). Each is audited in light and in dark, compared with a machine-local pixel baseline and written to
// qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { answerQuestion, askDevQuestion, devQuestionResults, noNativeDialogs, panelFits, readQuestion, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { captureState, checkState, prepareWindow } from '../../../../test/support/qa-visual.js'
import type { Check, StateSpec } from '../../../../test/support/qa-visual.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import type { ElectronApplication } from 'playwright'
import { PUBLISH, PUNCHED_WAY, TITLE, yesSheet } from '../../../main/announce/yes-sheet.js'
import { GOT_IT, UNREACHABLE_TITLE, WHY, unreachableSheet } from '../../../main/announce/reach-sheet.js'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const SHORT = `${CID.slice(0, 8)}...${CID.slice(-6)}`
const ORIGIN = 'https://garden.example'
const PORT = 51_234

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

for (const scheme of SCHEMES) {
  it(`the sheet before announcing a folder through the router's port says whose address visitors and the network will see (${scheme})`, async () => {
    const { app } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the sheet when the router\'s port is the way in', async (check) => {
        await askDevQuestion(app, yesSheet(CID, ORIGIN, undefined, { relay: false, port: true }))
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the title and the two answers are there, Not now first', said.title === TITLE && said.buttons.join('|') === 'Not now|Publish', JSON.stringify([said.title, said.buttons]))
        check('the folder is named in its short form', said.facts.some((fact) => fact === `Folder: ${SHORT}`), JSON.stringify(said.facts))
        check('it says the folder is reached directly once the router opens a port, and names no relay', said.facts.some((fact) => fact.startsWith('Reachable: from this computer, directly once your router opens a port for it, while Orivon is running')), JSON.stringify(said.facts))
        check('it says visitors and the network will see this computer\'s public internet address, and that a relay the person names hides it', said.detail.startsWith("Visitors and the network will see this computer's public internet address.") && said.detail.includes('A relay you name in Settings hides it from visitors'), said.detail)
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut, and does not scroll', fit.fits, fit.detail)
        await state(check, app, `announce-sheet-port-${scheme}`, {
          expected: `A question panel floats under the address pill with a warning look. Its header names the site that asks, garden.example. The heading reads "Publish this site?"; under it the sentence "This site wants to announce a folder it keeps on this computer to the IPFS network, so anyone with its address can fetch it." Four short lines follow: "Folder: ${SHORT}", "Reachable: from this computer, directly once your router opens a port for it, while Orivon is running", "Linkable: every site you publish from this browser is announced under one identity" and "It cannot be taken back: copies other people fetch stay with them". Under them a link reads "Open a preview of what will be published", and under the link a muted paragraph reads "Visitors and the network will see this computer's public internet address. A relay you name in Settings hides it from visitors, and sees it itself." Two buttons at the bottom: Not now on the left, outlined and carrying the focus ring, and Publish on the right in the filled accent style. The full content id is not shown. Nothing is cut and the card does not scroll.`,
          action: 'Asked the panel the sheet the announcer draws when the router\'s port is a way in and no relay is named, through the test hook.',
          pointer: 'keep'
        })
        await answerQuestion(app, 'Publish')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
        check('Publish is the answer the announcer reads as yes', (await devQuestionResults(app))[0]?.response === PUBLISH)
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the notice that visitors cannot open the site gives the reason and the options in order, with the port to forward (${scheme})`, async () => {
    const { app } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the notice that visitors cannot open the site', async (check) => {
        await askDevQuestion(app, unreachableSheet('no-port-mapping', PORT, ORIGIN))
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the title and the one answer are there', said.title === UNREACHABLE_TITLE && said.buttons.join('|') === GOT_IT, JSON.stringify([said.title, said.buttons]))
        check('it says why in plain words', said.message === WHY['no-port-mapping'], said.message)
        const steps = said.detail.split('\n').filter((line) => /^\d\. /.test(line))
        check('five options, in the order that costs least, the second naming the port', steps.length === 5 && /UPnP or NAT-PMP/.test(steps[0] ?? '') && (steps[1] ?? '') === `2. Forward TCP port ${String(PORT)} to this computer, by hand, in your router` && /IPv6/.test(steps[2] ?? '') && /relay/.test(steps[3] ?? '') && /pinning service/.test(steps[4] ?? ''), JSON.stringify(steps))
        check('the relay option says what the relay sees and that it must not limit the connections it carries', (steps[3] ?? '').endsWith("it sees this computer's address and every visit, so it must not limit the connections it carries"), steps[3] ?? '')
        check('it asks in the warning look', said.warning, String(said.warning))
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut, and does not scroll', fit.fits, fit.detail)
        await state(check, app, `unreachable-notice-${scheme}`, {
          expected: `A question panel floats under the address pill with a warning look. Its header names the site, garden.example. The heading reads "Visitors cannot open this site now"; under it the sentence "Your router does not offer automatic port opening, so nobody outside your network can dial this computer." Then the lines "What you can do, in this order:" and five numbered options: 1 switch on UPnP or NAT-PMP in your router, 2 forward TCP port ${String(PORT)} to this computer by hand, 3 use IPv6, 4 name a relay in Settings under Web3 (it sees this computer's address and every visit, so it must not limit the connections it carries), 5 keep a copy at a pinning service. A last sentence says the site shows visitors and the network its public internet address when it is served from this computer directly. One button at the bottom, OK, carrying the focus ring. Nothing is cut and the card does not scroll.`,
          action: 'Asked the panel the notice the announcer draws when the router offered no port, through the test hook.',
          pointer: 'keep'
        })
        await answerQuestion(app, GOT_IT)
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the sheets about a hole punched in a router that opens no port: the question before the announce and the notice for each failure (${scheme})`, async () => {
    const { app } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the sheet when a hole is punched in the router', async (check) => {
        await askDevQuestion(app, yesSheet(CID, ORIGIN, undefined, { relay: false, port: true, punch: true }))
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the title and the two answers are there, Not now first', said.title === TITLE && said.buttons.join('|') === 'Not now|Publish', JSON.stringify([said.title, said.buttons]))
        check('it says the folder is reached directly, through a port the router opens or a hole punched in it', said.facts.some((fact) => fact === `Reachable: from this computer, ${PUNCHED_WAY}, while Orivon is running`), JSON.stringify(said.facts))
        check('it still says whose address visitors and the network will see', said.detail.startsWith("Visitors and the network will see this computer's public internet address."), said.detail)
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut, and does not scroll', fit.fits, fit.detail)
        await state(check, app, `announce-sheet-punch-${scheme}`, {
          expected: `A question panel floats under the address pill with a warning look. Its header names the site that asks, garden.example. The heading reads "Publish this site?"; under it the sentence "This site wants to announce a folder it keeps on this computer to the IPFS network, so anyone with its address can fetch it." Four short lines follow: "Folder: ${SHORT}", "Reachable: from this computer, directly, through a port your router opens or, when it opens none, a hole punched in it, while Orivon is running", "Linkable: every site you publish from this browser is announced under one identity" and "It cannot be taken back: copies other people fetch stay with them". Under them a link reads "Open a preview of what will be published", and under the link a muted paragraph reads "Visitors and the network will see this computer's public internet address. A relay you name in Settings hides it from visitors, and sees it itself." Two buttons at the bottom: Not now on the left, outlined and carrying the focus ring, and Publish on the right in the filled accent style. The full content id is not shown. Nothing is cut and the card does not scroll.`,
          action: 'Asked the panel the sheet the announcer draws when a hole is punched in a router that opens no port and no relay is named, through the test hook.',
          pointer: 'keep'
        })
        await answerQuestion(app, 'Publish')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
      for (const reason of ['no-public-relay', 'symmetric-nat'] as const) {
        const asked = (await devQuestionResults(app)).length
        await runPhase(`visual state of the notice when the hole could not be punched (${reason})`, async (check) => {
          await askDevQuestion(app, unreachableSheet(reason, PORT, ORIGIN))
          const panel = await waitQuestion(app)
          await panel.waitForSelector('.q:not(.arming)')
          const said = await readQuestion(panel)
          check('the title and the one answer are there', said.title === UNREACHABLE_TITLE && said.buttons.join('|') === GOT_IT, JSON.stringify([said.title, said.buttons]))
          check('it says why in plain words', said.message === WHY[reason], said.message)
          const steps = said.detail.split('\n').filter((line) => /^\d\. /.test(line))
          check('three options, the router, a relay the person names and a pinning service, and none that needs a port this computer listens on', steps.length === 3 && /UPnP or NAT-PMP/.test(steps[0] ?? '') && /^2\. Name a relay in Settings under Web3/.test(steps[1] ?? '') && /pinning service/.test(steps[2] ?? '') && !/Forward|IPv6/.test(said.detail), JSON.stringify(steps))
          check('it asks in the warning look', said.warning, String(said.warning))
          const fit = await panelFits(panel)
          check('the card sits inside its view, uncut, and does not scroll', fit.fits, fit.detail)
          await state(check, app, `unreachable-notice-${reason}-${scheme}`, {
            expected: `A question panel floats under the address pill with a warning look. Its header names the site, garden.example. The heading reads "Visitors cannot open this site now"; under it the sentence "${WHY[reason]}" Then the lines "What you can do, in this order:" and three numbered options: 1 switch on UPnP or NAT-PMP in your router, 2 name a relay in Settings under Web3 (it sees this computer's address and every visit, so it must not limit the connections it carries), 3 keep a copy at a pinning service. A last sentence says the site shows visitors and the network its public internet address when it is served from this computer directly. No option tells the person to forward a port. One button at the bottom, OK, carrying the focus ring. Nothing is cut and the card does not scroll.`,
            action: `Asked the panel the notice the announcer draws when the node says ${reason}, through the test hook.`,
            pointer: 'keep'
          })
          await answerQuestion(app, GOT_IT)
          expect(await waitFor(async () => (await devQuestionResults(app)).length === asked + 1)).toBe(true)
          check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
        })
      }
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the notices for a hole that could not be punched, once the node listens on its port again, add the port to forward by hand and IPv6 after the relay (${scheme})`, async () => {
    const { app } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      for (const reason of ['no-public-relay', 'symmetric-nat'] as const) {
        const asked = (await devQuestionResults(app)).length
        await runPhase(`visual state of the notice when the hole could not be punched and the node listens again (${reason})`, async (check) => {
          await askDevQuestion(app, unreachableSheet(reason, PORT, ORIGIN, true))
          const panel = await waitQuestion(app)
          await panel.waitForSelector('.q:not(.arming)')
          const said = await readQuestion(panel)
          check('the title and the one answer are there', said.title === UNREACHABLE_TITLE && said.buttons.join('|') === GOT_IT, JSON.stringify([said.title, said.buttons]))
          check('it says why in the same plain words as when the node punched', said.message === WHY[reason], said.message)
          const steps = said.detail.split('\n').filter((line) => /^\d\. /.test(line))
          check('five options: the router, a relay the person names, the port by hand naming it, IPv6 and a pinning service, in that order', steps.length === 5 && /^1\. Switch on UPnP or NAT-PMP/.test(steps[0] ?? '') && /^2\. Name a relay in Settings under Web3/.test(steps[1] ?? '') && (steps[2] ?? '') === `3. Forward TCP port ${String(PORT)} to this computer, by hand, in your router` && /^4\. Use IPv6/.test(steps[3] ?? '') && /^5\. Keep a copy at a pinning service/.test(steps[4] ?? ''), JSON.stringify(steps))
          check('it asks in the warning look', said.warning, String(said.warning))
          const fit = await panelFits(panel)
          check('the card sits inside its view, uncut, and does not scroll', fit.fits, fit.detail)
          await state(check, app, `unreachable-notice-${reason}-listening-${scheme}`, {
            expected: `A question panel floats under the address pill with a warning look. Its header names the site, garden.example. The heading reads "Visitors cannot open this site now"; under it the sentence "${WHY[reason]}" Then the lines "What you can do, in this order:" and five numbered options: 1 switch on UPnP or NAT-PMP in your router, 2 name a relay in Settings under Web3 (it sees this computer's address and every visit, so it must not limit the connections it carries), 3 forward TCP port ${String(PORT)} to this computer by hand, in your router, 4 use IPv6, 5 keep a copy at a pinning service. A last sentence says the site shows visitors and the network its public internet address when it is served from this computer directly. One button at the bottom, OK, carrying the focus ring. Nothing is cut and the card does not scroll.`,
            action: `Asked the panel the notice the announcer draws when the node said ${reason}, was started again to listen on its port, and visitors still cannot open the site, through the test hook.`,
            pointer: 'keep'
          })
          await answerQuestion(app, GOT_IT)
          expect(await waitFor(async () => (await devQuestionResults(app)).length === asked + 1)).toBe(true)
          check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
        })
      }
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
