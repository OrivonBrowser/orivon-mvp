// Visual QA of the confirmation sheet: a calm one, a high-risk one and a severe one, each over a page the wash dims, in
// light and in dark, audited, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for
// a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { afterAll, expect, it } from 'vitest'
import type { ConfirmSpec } from '../../src/main/shell/confirm-sheet/confirm-spec.js'
import { runCommand } from '../support/auth-support.js'
import { askConfirm, finishConfirm, readConfirm, waitConfirm } from '../support/confirm-support.js'
import type { Page } from 'playwright'
import { closeElectron, assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { html, launchShell, QA_TEST_TIMEOUT_MS, startServer, visit } from '../support/qa-helpers.js'
import type { FixtureServer } from '../support/qa-helpers.js'
import { runPhase } from '../support/e2e-helpers.js'
import { captureState, checkState, prepareWindow, type Rect } from '../support/qa-visual.js'
import { popoverShown, waitFor } from '../support/smoke-helpers.mjs'
import { LINK_NOTICE_TITLE } from '../../src/main/payments/pay-link.js'
import { NO_ROUTE_WORDS } from '../../src/packages/wallet/links/plan.js'
import { noticeQuestion } from '../../src/main/wallet/shell-places.js'
import { factsFromLine, withRows, withWarnings } from '../../src/main/wallet/confirm-facts.js'
import { GOES_AFTER } from '../../src/main/wallet/site-transaction.js'
import { decodeEth } from '../../src/packages/coin-lib/eth/eth-decoder.js'
import { ethPayload } from '../../src/packages/coin-lib/sign-payloads/eth.js'
import { screenEth } from '../../src/packages/wallet/eth/risk.js'
import { answerQuestion, askDevQuestion, devQuestionResults, noNativeDialogs, panelFits, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { providerNameShown, QUALIFIER } from '../../src/trust/provider-name.js'
import { LONG_FACTS, PANEL_SPEC, PANEL_URL, TALLEST_HEAD, launchPanelSite, waitForPageAt, windowViews } from '../integrations/panel-support.js'
import { HID_PANEL_URL, askFromPanel, launchHidSite, openHidPanelSheet, plugKey } from '../integrations/hid-panel-support.js'
import { virtualHidAvailable } from '../support/virtual-hid/index.ts'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

const TALLEST_HEAD_EXPECTED = 'The page "Bisq exchange" dimmed under a translucent wash that stops at the address bar and the tab strip. On it, one tall sheet centred in the tab area. Its head, on a white ground, fills the top of it: the origin in bold, a run of letters from "https://" over four lines, behind a small round mark "A"; under it a badge row with a green shield and "L4 · PPPP..." in bold; "asks you to vvvv..." on one line; "for" and a second origin of letters, grey, over three lines; and a line of "ssss..." in the accent colour. At the right of the head a narrow grey column reads "Operation L3 (QQQQ..." over nine short lines. Under the head, the facts strip with a red stripe on its left edge: a bold headline of two lines, "Sign a message that has a headline long enough to take several lines in the facts strip of the sheet, one after another until it reaches the cap of the sheet", with a red pill "High risk" at its right, and the red "Unprotected" mark with its two-line note beside it. The strip is cut by the lower edge of the top band, where a scrollbar at the right of the sheet shows that the band scrolls to the four chips and the rows under what is drawn. Then the line "SHOWN BY FIXTURE LEDGER (HTTPS://PANELSITE.ETH)", the box with the Account\'s own page, and in the foot, never moved, the words "Only Reject and Sign here answer" with the buttons Reject and "Sign (press twice)".'

const servers: FixtureServer[] = []
afterAll(async () => {
  for (const server of servers) await server.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The address text of the fixture page: its port changes on every run. */
const FIXTURE_ADDRESS: Rect = { x: 240, y: 44, width: 260, height: 24 }

const PAGE = `<!doctype html><meta charset="utf-8"><title>Bisq exchange</title>
<body style="margin:0;font:16px sans-serif;background:#f4f1ea;color:#222"><h1 style="padding:24px">Bisq exchange</h1><p style="padding:0 24px">Your open offers appear here.</p>
<div style="margin:24px;padding:24px;background:#fff;border:1px solid #ccc;width:420px">Sell 0.50 ETH for 1,310 EUR</div></body>`

const NEUTRAL: ConfirmSpec = {
  asker: { kind: 'site', origin: 'https://bisq.eth', scoreLevel: 4, provider: 'Attila' },
  verb: 'sign a message',
  code: 'SIGN_MESSAGE',
  facts: { headline: 'Sign a message', rows: [{ label: 'From', value: 'Main account' }, { label: 'Message', value: 'Log in to Bisq at 14:02', payload: true }], chips: [] },
  operationScore: { level: 4, provider: 'Attila' },
  risk: 'low',
  body: { kind: 'shell' }
}
const RED: ConfirmSpec = {
  asker: { kind: 'site', origin: 'https://bisq.eth', scoreLevel: 2, provider: 'Attila' },
  verb: 'send 0.50 ETH',
  code: 'ETH_0_1',
  facts: {
    headline: 'Send 0.50 ETH to 0x12ab...90ef',
    rows: [{ label: 'Network', value: 'Ethereum' }, { label: 'Fee', value: 'about 0.0004 ETH' }, { label: 'Note', value: 'Order 4471', payload: true }],
    chips: [{ kind: 'caution', text: 'First time you pay this address' }]
  },
  operationScore: 'not rated',
  risk: 'high',
  body: { kind: 'shell' }
}
const SEVERE: ConfirmSpec = {
  asker: { kind: 'site', origin: 'https://claim-airdrop.example', scoreLevel: null },
  verb: 'let it spend all your USDC',
  code: 'ERC20_APPROVE_MAX',
  facts: {
    headline: 'Let 0x9f..21 spend all your USDC, with no limit',
    rows: [{ label: 'Spender', value: '0x9f4c...a321' }, { label: 'Token', value: 'USDC', payload: true }, { label: 'Allowance', value: 'Unlimited', payload: true }],
    chips: [{ kind: 'danger', text: 'Unlimited allowance' }, { kind: 'danger', text: 'Address never seen before' }]
  },
  operationScore: { level: 1 },
  risk: 'severe',
  body: { kind: 'shell' }
}

/**
 * A site's transaction that goes behind an earlier transaction of its address, as the wallet puts it: the rows its decoder read from the bytes (the nonce is
 * the request's own, so it sits in the dashed box) and the shell's own row about the order, which the sheet draws among its facts.
 */
const QUEUED: ConfirmSpec = {
  asker: { kind: 'site', origin: 'https://bisq.eth', scoreLevel: 4, provider: 'Attila' },
  verb: 'sign a transaction',
  code: 'ETH_0_1',
  facts: withRows({
    headline: 'Send 0.50 ETH to 0x12ab...90ef',
    rows: [{ label: 'Network', value: 'Ethereum' }, { label: 'Fee', value: 'about 0.0004 ETH' }, { label: 'Nonce', value: '8' }],
    chips: []
  }, [GOES_AFTER]),
  operationScore: 'not rated',
  risk: 'high',
  body: { kind: 'shell' }
}

/** What the built-in wallet puts to a person who clicked a bitcoin: link, as the wallet's own call builds it: the amount and the address the link states, what comes back, and the link's words in the request's own box. */
const BITCOIN_LINK: ConfirmSpec = {
  asker: { kind: 'site', origin: 'https://shop.example', scoreLevel: 3, provider: 'Attila' },
  verb: 'send 0.001 BTC',
  code: 'BTC_0_1',
  facts: {
    headline: 'Send 0.001 BTC to bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4.',
    rows: [
      { label: 'Details', value: '0.00099718 BTC comes back to you. Fee 282 sats (2 sat/vB, 0.3% of the amount). Can be replaced by a higher fee.' },
      { label: 'The link says', value: 'Order: 1042', payload: true }
    ],
    chips: []
  },
  operationScore: 'not rated',
  risk: 'high',
  body: { kind: 'shell' },
  confirmLabel: 'Send'
}

for (const scheme of SCHEMES) {
  it(`the confirmation sheet looks right calm, at high risk and at severe risk, and for a bitcoin: link, over the dimmed page (${scheme})`, async () => {
    const server = await startServer((_request, response) => { html(response, PAGE) })
    servers.push(server)
    const { app, chrome } = await launchShell({ scheme })
    try {
      await visit(app, chrome, `${server.origin}/`)
      await runPhase('visual states of the confirmation sheet', async (check) => {
        const shapes: Array<{ name: string, spec: ConfirmSpec, expected: string, action?: string }> = [
          {
            name: `confirm-sheet-neutral-${scheme}`,
            spec: NEUTRAL,
            expected: 'The page "Bisq exchange" is dimmed under a translucent dark wash that covers the whole tab area (its heading and card still show faintly through) and stops at the address bar and the tab strip, which stay clear. On it, one sheet centred in the tab area, a card with a thin border and a soft shadow. Header: a round grey letter mark "B", the bold origin "https://bisq.eth", a green shield badge "L4 · Attila", the line "asks you to sign a message", and at the right "Operation L4 (Attila)". Under it a framed facts strip with a thin dark stripe on its left edge: the bold headline "Sign a message" with a grey pill "Low risk" at its right, a plain row "From  Main account", and a dashed box captioned "From the request" holding the monospace row "Message  Log in to Bisq at 14:02". No chips, nothing red or amber. A "Details" block reading "Asked by https://bisq.eth" and "Through SIGN_MESSAGE". A footer: the small grey line "Only Reject and Sign here answer" and two buttons at the right, an outlined "Reject" and an accent-coloured "Sign". Text is sharp, nothing wraps badly or overlaps, no button is greyed.'
          },
          {
            name: `confirm-sheet-red-${scheme}`,
            spec: RED,
            expected: 'The same page, dimmed the same way, with a sheet whose facts strip has a red stripe on its left edge and a red pill "High risk" at the right of its bold headline "Send 0.50 ETH to 0x12ab...90ef". The header reads "https://bisq.eth", an orange shield badge "L2 · Attila", "asks you to send 0.50 ETH" and, at the right, "Operation not rated". Two plain rows "Network  Ethereum" and "Fee  about 0.0004 ETH", a dashed box "From the request" with the monospace row "Note  Order 4471", and one amber chip "First time you pay this address". The accepting button reads "Sign (press twice)" in the accent colour and "Reject" is outlined. Nothing overlaps or is cut off.'
          },
          {
            name: `confirm-sheet-severe-${scheme}`,
            spec: SEVERE,
            expected: 'The page dimmed the same way, with a sheet whose stripe is red and whose pill "Severe" carries a small circled mark. The header reads "https://claim-airdrop.example", a grey shield badge "Not rated", "asks you to let it spend all your USDC" and, at the right, "Operation L1". The bold headline reads "Let 0x9f..21 spend all your USDC, with no limit", then a plain row "Spender  0x9f4c...a321", a dashed box "From the request" with the monospace rows "Token  USDC" and "Allowance  Unlimited", then two red chips, "Unlimited allowance" and "Address never seen before", each with a small circled mark. The accepting button reads "Sign (press twice)". The whole sheet fits in the tab area without a scrollbar and nothing overlaps.'
          },
          {
            name: `confirm-sheet-queued-${scheme}`,
            spec: QUEUED,
            action: 'Opened a page and put to it the confirmation of a site\'s transaction that goes after an earlier transaction of the same address (the rows the wallet adds), then waited out the sheet\'s guard.',
            expected: 'The page "Bisq exchange" dimmed the same way, with a sheet whose facts strip has a red stripe on its left edge and a red pill "High risk" at the right of its bold headline "Send 0.50 ETH to 0x12ab...90ef". The header reads "https://bisq.eth", a green shield badge "L4 · Attila", "asks you to sign a transaction" and, at the right, "Operation not rated". Three plain rows in the shell\'s own labels: "Network  Ethereum", "Fee  about 0.0004 ETH" and "Order  Goes after an earlier transaction from this address that is not in a block yet" (the last may wrap onto a second line inside the strip). Below them the dashed box "From the request" holds only the monospace row "Nonce  8"; "Order" is not in it. No chip. The accepting button reads "Sign (press twice)" in the accent colour and "Reject" is outlined. Nothing overlaps or is cut off.'
          },
          {
            name: `bitcoin-link-sheet-${scheme}`,
            spec: BITCOIN_LINK,
            action: 'Opened a page and put to it the confirmation a clicked bitcoin: link raises (a payment of 0.001 BTC, with the words of the link in the request\'s own box), then waited out the sheet\'s guard.',
            expected: 'The page "Bisq exchange" dimmed the same way, with a sheet whose facts strip has a red stripe on its left edge and a red pill "High risk" at the right of its bold headline "Send 0.001 BTC to bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4." (the long address may wrap onto a second line inside the strip). The header reads "https://shop.example", a shield badge "L3 · Attila", "asks you to send 0.001 BTC" and, at the right, "Operation not rated". Under the headline a dashed box captioned "From the request" holds two monospace rows: "Details" whose sentence says 0.00099718 BTC comes back to you and gives the fee of 282 sats, and "The link says  Order: 1042"; the link\'s words are never in the header or the headline. No chip. The accepting button reads "Send (press twice)" in the accent colour and "Reject" is outlined. Nothing overlaps or is cut off.'
          }
        ]
        for (const shape of shapes) {
          const n = await askConfirm(app, shape.spec)
          const sheet = await waitConfirm(app)
          check(`${shape.name}: the sheet and its wash are on screen`, await waitFor(async () => await popoverShown(app, 'overlay=confirm-cover')) && (await readConfirm(sheet)).headline.length > 0)
          await prepareWindow(app)
          checkState(check, await captureState(app, shape.name, {
            expected: shape.expected,
            action: shape.action ?? `Opened a page and put a ${shape.name.split('-')[2] ?? ''} confirmation to it, then waited out the sheet's guard.`,
            audit: { pages: [sheet], verticalScroll: 'forbid' },
            ignore: [FIXTURE_ADDRESS]
          }))
          await finishConfirm(app, n)
          check(`${shape.name}: the sheet and its wash are gone`, await waitFor(async () => !(await popoverShown(app, 'overlay=confirm-sheet')) && !(await popoverShown(app, 'overlay=confirm-cover'))))
        }
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS * 3)
}

/** The sheet the wallet draws for a sign-in with a long statement, an address on another site and eight resources, made by the wallet's own readers. */
function signInSpec (): ConfirmSpec {
  const asking = 'https://login.example'
  const statement = `${'I accept the terms of this service and the privacy policy of the site. '.repeat(9)}I also give the key 0xAbCd1234 full control of this account.`
  const text = [
    'login.example wants you to sign in with your Ethereum account:', '0xCD2a3d9F938E13CD947Ec05AbC7FE734Df8DD826', '', statement, '', 'URI: https://api.other.example/login',
    'Version: 1', 'Chain ID: 1', 'Nonce: abcd1234efgh', 'Issued At: 2030-01-01T00:00:00.000Z',
    'Resources:', '- https://files.other.example/v1/photos', '- ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi', '- urn:recap:eyJhdHQiOnt9fQ',
    ...Array.from({ length: 5 }, (_, at) => `- https://files.other.example/v1/documents/${(at + 1).toString()}`)
  ].join('\n')
  const payload = ethPayload('eth-personal-message', new TextEncoder().encode(text))
  const screening = screenEth('eth-personal-message', payload, asking)
  if (screening === null) throw new Error('the request was not read')
  return {
    asker: { kind: 'site', origin: asking, scoreLevel: 3, provider: 'Attila' },
    verb: 'sign a message',
    code: 'ETH_0_1',
    facts: withWarnings(factsFromLine(decodeEth(payload) ?? '', 'parts'), screening.warnings),
    operationScore: 'not rated',
    risk: screening.risk,
    body: { kind: 'shell' }
  }
}

const SIGN_IN_EXPECTED: Record<'light' | 'dark', string> = {
  light: 'The page "Bisq exchange" is dimmed under a translucent wash that stops at the address bar and the tab strip. On it, one sheet centred in the tab area. Header: a round grey letter mark "L", the bold origin "https://login.example", an amber shield badge "L3 · Attila", the line "asks you to sign a message" and, at the right, "Operation not rated". Under it the framed facts strip with a red stripe on its left edge: the bold headline "Sign in to "login.example"" with a red pill "High risk", three amber chips "The statement is 699 characters: read it to the end", "The address it is for is not on the site it names" and "It also gives the site permissions to act for you", a plain row "Network  Ethereum (1)", and a dashed box captioned "From the request" holding monospace rows: Site "login.example", Account 0xCD2a3d9F938E13CD947Ec05AbC7FE734Df8DD826, URI "https://api.other.example/login", and Statement, a quoted paragraph of about ten wrapped lines that repeats "I accept the terms of this service and the privacy policy of the site." and ends "I also give the key 0xAbCd1234 full control of this account." with no "..." in it, then the Resources in order from Resource 1 "https://files.other.example/v1/photos", Resource 2 the ipfs:// address and Resource 3 "urn:recap:eyJhdHQiOnt9fQ", as many as fit, the last of them cut through by the bottom edge of the strip. A thin scrollbar thumb at the strip\'s right edge shows the rows go on below. Under the strip a "Details" block reading "Asked by  https://login.example" and "Through  ETH_0_1", fully shown. Footer: "Only Reject and Confirm here answer" and two buttons at the right, an outlined "Reject" and an accent-coloured "Sign (press twice)". Nothing overlaps and the buttons are not pushed out of the sheet.',
  dark: 'The same sheet in the dark scheme: the dimmed page, the sheet with its header ("https://login.example", the shield badge "L3 · Attila", "asks you to sign a message", "Operation not rated"), the facts strip with a red stripe, the headline "Sign in to "login.example"" and a red pill "High risk", the three amber chips "The statement is 699 characters: read it to the end", "The address it is for is not on the site it names" and "It also gives the site permissions to act for you", the row "Network  Ethereum (1)", and the dashed box "From the request" in light monospace text on a dark ground with the rows Site, Account, URI "https://api.other.example/login", the Statement of about ten wrapped lines ending "I also give the key 0xAbCd1234 full control of this account." with no "...", then the Resources in order, as many as fit, the last of them cut by the strip\'s bottom edge, with a thin scrollbar thumb at its right edge. Under it the "Details" block with "Asked by  https://login.example" and "Through  ETH_0_1", then the footer with an outlined "Reject" and the accent "Sign (press twice)". Nothing overlaps and the text is legible on the dark ground.'
}

for (const scheme of SCHEMES) {
  it(`the confirmation sheet of a sign-in lists its whole statement, the address it is for and each resource, and its rows scroll inside the strip (${scheme})`, async () => {
    const server = await startServer((_request, response) => { html(response, PAGE) })
    servers.push(server)
    const { app, chrome } = await launchShell({ scheme })
    try {
      await visit(app, chrome, `${server.origin}/`)
      await runPhase('visual state of the confirmation sheet of a sign-in', async (check) => {
        const n = await askConfirm(app, signInSpec())
        const sheet = await waitConfirm(app)
        check('the sheet and its wash are on screen', await waitFor(async () => await popoverShown(app, 'overlay=confirm-cover')) && (await readConfirm(sheet)).headline.length > 0)
        const read = await readConfirm(sheet)
        check('the statement ends with its last clause and nothing in it is cut', read.payloadRows.some((row) => row.startsWith('Statement: ') && row.endsWith('full control of this account."')))
        check('the address and the eight resources are rows', read.payloadRows.some((row) => row.startsWith('URI: ')) && read.payloadRows.filter((row) => row.startsWith('Resource ')).length === 8)
        await prepareWindow(app)
        checkState(check, await captureState(app, `confirm-sheet-sign-in-${scheme}`, {
          expected: SIGN_IN_EXPECTED[scheme],
          action: 'Opened a page and put to it the confirmation of a sign-in with a long statement, an address on another site and eight resources, then waited out the sheet\'s guard.',
          audit: { pages: [sheet], verticalScroll: 'allow' },
          ignore: [FIXTURE_ADDRESS]
        }))
        await finishConfirm(app, n)
        check('the sheet and its wash are gone', await waitFor(async () => !(await popoverShown(app, 'overlay=confirm-sheet')) && !(await popoverShown(app, 'overlay=confirm-cover'))))
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}

const WITH_PANEL: Record<'light' | 'dark', string> = {
  light: 'The page "Bisq exchange" is dimmed under a translucent wash that stops at the address bar and the tab strip. On it, one tall sheet centred in the tab area. Header: a round grey letter mark "B", the bold origin "https://bisq.eth", a green shield badge "L4 · Attila", the line "asks you to send 0.50 ETH" and, at the right, "Operation L3 (Attila)". Under it the framed facts strip with an orange stripe: the bold headline "Send 0.50 ETH to 0x12ab...90ef" with an orange pill "High risk", the plain rows "Network  Ethereum" and "Fee  0.0004 ETH", a dashed box "From the request" with the monospace row "Memo  thanks for the coffee", and one amber chip "New address". Under the strip the small capitals line "SHOWN BY FIXTURE LEDGER (HTTPS://PANELSITE.ETH)". Below it a box, a little inside the sheet on every side, holds a different page, the Account\'s own: a heading "Fixture Ledger", a numbered list "Connect and unlock your device", "Open the Ethereum app", "Review and approve on the device", a line with the operation "Send 0.50 ETH to 0x12ab...90ef (ETH_0_1)" and "Your device host answered.", and a text field with its label, which has the keyboard (an orange outline). The box takes every pixel the tall sheet has between the line above it and the footer, so under the field the page\'s three buttons "Confirm", "Reject" and "Continue on device" show in a row, and a scrollbar at the right of the box shows the page still goes on below them. The page is on a warm cream ground, not the sheet\'s colour. Under the box, the footer: "Only Reject and Sign here answer" and two buttons at the right, an outlined "Reject" and an accent-coloured "Sign (press twice)". Nothing of the page overlaps the facts, the line above it or the footer.',
  dark: 'The same sheet and panel in the dark scheme: the dimmed page, the tall sheet with its header, facts strip and the line "SHOWN BY FIXTURE LEDGER (HTTPS://PANELSITE.ETH)", then the box with the Account\'s own page on a dark grey ground with light text (the heading "Fixture Ledger", the three numbered steps, the operation line, the answer line, the labelled field and, in a row under it, the three buttons "Confirm", "Reject" and "Continue on device", with a scrollbar showing the page goes on below them), then the footer with "Only Reject and Sign here answer", an outlined "Reject" and the accent "Sign (press twice)". Nothing overlaps, and the panel stays inside its box.'
}

for (const scheme of SCHEMES) {
  it(`the confirmation sheet draws the signing Account\'s own page between its facts and its buttons (${scheme})`, async () => {
    const server = await startServer((_request, response) => { html(response, PAGE) })
    servers.push(server)
    const run = await launchPanelSite({ scheme })
    try {
      await visit(run.app, run.chrome, `${server.origin}/`)
      await prepareWindow(run.app)
      await runPhase('visual state of the confirmation sheet with an Account\'s panel', async (check) => {
        const n = await askConfirm(run.app, PANEL_SPEC)
        const sheet = await waitConfirm(run.app)
        check('the panel is laid over the sheet', await waitFor(async () => (await windowViews(run.app)).panel?.visible === true, 30_000))
        const panel = await waitForPageAt(run.app, PANEL_URL)
        check('the panel has drawn the operation it was told', await waitFor(async () => ((await panel.locator('#operation').textContent()) ?? '').includes('ETH_0_1') && ((await panel.locator('#heard').textContent()) ?? '') !== ''))
        await waitConfirm(run.app)
        checkState(check, await captureState(run.app, 'confirm-sheet-integration-panel-' + scheme, {
          expected: WITH_PANEL[scheme],
          action: 'Opened a page, installed the fixture Account, and put a high-risk send to it whose body is the Account\'s panel, then waited out the sheet\'s guard.',
          audit: { pages: [sheet], verticalScroll: 'forbid' },
          ignore: [FIXTURE_ADDRESS]
        }))
        await finishConfirm(run.app, n)
        check('the sheet, its panel and its wash are gone', await waitFor(async () => !(await popoverShown(run.app, 'overlay=confirm-sheet')) && !(await popoverShown(run.app, 'overlay=confirm-cover')) && (await windowViews(run.app)).panel === null))
      })
    } finally {
      await run.close()
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}

it('the confirmation sheet draws the tallest head a site can make over a long headline and four chips, and the band scrolls to the rows (light)', async () => {
  const server = await startServer((_request, response) => { html(response, PAGE) })
  servers.push(server)
  const run = await launchPanelSite({ scheme: 'light' })
  try {
    await visit(run.app, run.chrome, `${server.origin}/`)
    await prepareWindow(run.app)
    await runPhase('visual state of the confirmation sheet with the tallest head', async (check) => {
      const n = await askConfirm(run.app, { ...PANEL_SPEC, ...TALLEST_HEAD, facts: LONG_FACTS, unprotected: true })
      const sheet = await waitConfirm(run.app)
      check('the panel is laid over the sheet', await waitFor(async () => (await windowViews(run.app)).panel?.visible === true, 30_000))
      await waitConfirm(run.app)
      checkState(check, await captureState(run.app, 'confirm-sheet-tallest-head-light', {
        expected: TALLEST_HEAD_EXPECTED,
        action: 'Opened a page, installed the fixture Account, and put a sign request to it from an origin of 300 characters, for another of 300, with a 60-character provider, a 80-character verb and step, a headline of 160 characters, four chips and the note about a page nothing checked, then waited out the sheet\'s guard.',
        audit: { pages: [sheet], verticalScroll: 'allow' },
        ignore: [FIXTURE_ADDRESS]
      }))
      await finishConfirm(run.app, n)
      check('the sheet, its panel and its wash are gone', await waitFor(async () => !(await popoverShown(run.app, 'overlay=confirm-sheet')) && !(await popoverShown(run.app, 'overlay=confirm-cover')) && (await windowViews(run.app)).panel === null))
    })
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS * 2)

/** Where the parts of a sheet whose rows are longer than its room stand once its last row is scrolled into view: inside `within`, the box the rows must not push them out of. */
async function reachOf (sheet: Page, within: string): Promise<{ rowsScroll: boolean, bandScrolls: boolean, lastWithin: boolean, headlineWithin: boolean, pillWithin: boolean, chipsWithin: boolean, buttonsInPage: boolean }> {
  return await sheet.evaluate((boxSelector) => {
    const strip = document.querySelector<HTMLElement>('.cs-facts-scroll')
    const box = document.querySelector<HTMLElement>(boxSelector)
    const last = Array.from(document.querySelectorAll<HTMLElement>('.cs-payload-rows dd')).at(-1)
    if (strip === null || box === null || last === undefined) return { rowsScroll: false, bandScrolls: true, lastWithin: false, headlineWithin: false, pillWithin: false, chipsWithin: false, buttonsInPage: false }
    last.scrollIntoView({ block: 'end' })
    const frame = box.getBoundingClientRect()
    const within = (element: Element): boolean => { const at = element.getBoundingClientRect(); return at.height > 0 && at.top >= frame.top - 1 && at.bottom <= frame.bottom + 1 }
    const strips = strip.getBoundingClientRect()
    const buttons = Array.from(document.querySelectorAll<HTMLElement>('.cs-reject, .cs-confirm')).map((button) => button.getBoundingClientRect())
    return {
      rowsScroll: strip.scrollHeight > strip.clientHeight,
      bandScrolls: box.scrollHeight > box.clientHeight + 1,
      lastWithin: last.getBoundingClientRect().bottom <= strips.bottom + 1 && last.getBoundingClientRect().top >= strips.top - 1,
      headlineWithin: within(document.querySelector('.cs-headline') as Element),
      pillWithin: within(document.querySelector('.cs-risk') as Element),
      chipsWithin: Array.from(document.querySelectorAll('.cs-chip')).every(within),
      buttonsInPage: buttons.length === 2 && buttons.every((at) => at.top >= 0 && at.bottom <= window.innerHeight && at.height > 0)
    }
  }, within)
}

it('keeps the headline, the pill, the chips and the buttons in view while the rows of a long sign-in scroll, on a sheet with an Account\'s page and on one in a window too short for it', async () => {
  const server = await startServer((_request, response) => { html(response, PAGE) })
  servers.push(server)
  const run = await launchPanelSite({ scheme: 'light' })
  const spec: ConfirmSpec = { ...PANEL_SPEC, facts: signInSpec().facts }
  try {
    await visit(run.app, run.chrome, `${server.origin}/`)
    await prepareWindow(run.app)
    await runPhase('reach of the parts of a sign-in sheet with an Account\'s page and in a short window', async (check) => {
      const tall = await askConfirm(run.app, spec)
      const sheet = await waitConfirm(run.app)
      check('the panel is laid over the sheet', await waitFor(async () => (await windowViews(run.app)).panel?.visible === true, 30_000))
      check('the rows scroll inside the facts, and the band above the page does not: the headline, the pill and the chips stay put', JSON.stringify(await reachOf(sheet, '.cs-top')) === JSON.stringify({ rowsScroll: true, bandScrolls: false, lastWithin: true, headlineWithin: true, pillWithin: true, chipsWithin: true, buttonsInPage: true }))
      await finishConfirm(run.app, tall)
      check('the sheet is gone', await waitFor(async () => !(await popoverShown(run.app, 'overlay=confirm-sheet')) && (await windowViews(run.app)).panel === null))
      await prepareWindow(run.app, { width: 900, height: 560 })
      const short = await askConfirm(run.app, spec)
      const plain = await waitConfirm(run.app)
      check('the window has no room for the page, so the sheet draws the shell\'s own body', await waitFor(async () => (await windowViews(run.app)).panel === null && (await plain.locator('.cs[data-panel]').count()) === 0))
      check('the sheet fits its view and its rows scroll under the headline, the pill and the chips, with both buttons in view', JSON.stringify(await reachOf(plain, '.cs-facts-main')) === JSON.stringify({ rowsScroll: true, bandScrolls: false, lastWithin: true, headlineWithin: true, pillWithin: true, chipsWithin: true, buttonsInPage: true }))
      await finishConfirm(run.app, short)
    })
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS * 2)

for (const scheme of SCHEMES) {
  it(`a bitcoin: link the wallet cannot pay says so in a notice that names the page and closes with one button (${scheme})`, async () => {
    const server = await startServer((_request, response) => { html(response, PAGE) })
    servers.push(server)
    const { app, chrome } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await visit(app, chrome, `${server.origin}/`)
      await runPhase('visual state of the notice for a Lightning-only bitcoin: link', async (check) => {
        await askDevQuestion(app, noticeQuestion('https://shop.example', { title: LINK_NOTICE_TITLE, message: NO_ROUTE_WORDS }))
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the heading, the sentence and the page asking are shown, with a Close and nothing else to press', said.title === LINK_NOTICE_TITLE && said.message === NO_ROUTE_WORDS && said.origin.includes('shop.example') && said.buttons.join('|') === 'Close' && !said.warning, JSON.stringify(said))
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        await prepareWindow(app)
        checkState(check, await captureState(app, `bitcoin-link-lightning-only-${scheme}`, {
          expected: 'A question panel under the address pill, its header naming "shop.example". Under the origin the heading reads "Payment link" and under it, in bold, the sentence "This link asks for a Lightning payment. Orivon cannot pay over Lightning yet." One button, "Close", at the right of the card, outlined with the focus ring because it holds the keyboard focus. No list, no switch, no ticked box, and nothing in the warning style. The sentence wraps inside the card without being cut off.',
          action: 'Asked the panel the notice the wallet shows for a bitcoin: link that has only a Lightning instruction, through the test hook.',
          audit: { pages: [panel], verticalScroll: 'forbid' },
          ignore: [FIXTURE_ADDRESS]
        }))
        await answerQuestion(app, 'Close')
        check('Close answers the notice', await waitFor(async () => (await devQuestionResults(app)).length === 1))
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}

interface QualifierReach {
  /** How many times the words are drawn in the page. */
  readonly found: number
  /** Every one is on one line, inside the page's view and inside every ancestor that clips. */
  readonly whole: boolean
  readonly detail: string
}

/**
 * Where the words a provider's qualifier is written in (`(as it names itself)`) are drawn in `page`, wherever it is a panel's badge or a sheet's asker:
 * a person must be able to read them whole, so each occurrence has one line box and lies inside the view, inside the card (`card`, the box a person sees
 * as the question or the sheet, which does not hide what runs past it) and inside every ancestor that hides overflow.
 */
async function qualifierReach (page: Page, words: string, card: string): Promise<QualifierReach> {
  return await page.evaluate(({ qualifier, cardSelector }) => {
    const problems: string[] = []
    const cardBox = document.querySelector(cardSelector)?.getBoundingClientRect()
    if (cardBox === undefined) problems.push(`no ${cardSelector} to hold the qualifier`)
    let found = 0
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const text = node.textContent ?? ''
      for (let at = text.indexOf(qualifier); at !== -1; at = text.indexOf(qualifier, at + 1)) {
        found++
        const range = document.createRange()
        range.setStart(node, at)
        range.setEnd(node, at + qualifier.length)
        const rects = Array.from(range.getClientRects())
        const where = `${node.parentElement?.className ?? '?'} #${String(found)}`
        const first = rects[0]
        if (first === undefined || rects.length !== 1) { problems.push(`${where} is drawn on ${String(rects.length)} lines`); continue }
        if (first.left < -0.5 || first.right > window.innerWidth + 0.5) problems.push(`${where} spans ${first.left.toFixed(0)}-${first.right.toFixed(0)} in a view ${String(window.innerWidth)} wide`)
        if (cardBox !== undefined && (first.left < cardBox.left - 0.5 || first.right > cardBox.right + 0.5)) problems.push(`${where} spans ${first.left.toFixed(0)}-${first.right.toFixed(0)}, past the ${cardSelector} card at ${cardBox.left.toFixed(0)}-${cardBox.right.toFixed(0)}`)
        for (let el = node.parentElement; el !== null; el = el.parentElement) {
          const style = getComputedStyle(el)
          if (style.overflowX === 'visible' && style.overflowY === 'visible') continue
          const box = el.getBoundingClientRect()
          if (first.right > box.right + 0.5 || first.left < box.left - 0.5) problems.push(`${where} spans ${first.left.toFixed(0)}-${first.right.toFixed(0)}, past the ${el.className} that clips at ${box.left.toFixed(0)}-${box.right.toFixed(0)}`)
        }
      }
    }
    return { found, whole: problems.length === 0, detail: problems.length === 0 ? `${String(found)} drawn whole` : problems.join('; ') }
  }, { qualifier: words, cardSelector: card })
}

/** A provider that names itself like the browser, with a name as long as a qualified name may be and drawn in a bar that is wider than the letters around it. */
const WIDE_PROVIDER = providerNameShown(`Orivon ${'―'.repeat(32)}`, [])
const QUALIFIER_WORDS = QUALIFIER.trim()
/** The narrowest window the shell keeps, and a window wide enough for the side panel that leaves the page area 480 px (the panel is 360 px). */
const SMALLEST_WINDOW = 500
const WINDOW_WITH_PANEL = 840
const PAGE_AREA_WITH_PANEL = 480

for (const scheme of SCHEMES) {
  it(`a provider that names itself like the browser keeps its qualifier whole in the question and in the confirmation sheet, however wide its name draws (${scheme})`, async () => {
    const server = await startServer((_request, response) => { html(response, PAGE) })
    servers.push(server)
    const { app, chrome } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await visit(app, chrome, `${server.origin}/`)
      const card = scheme === 'dark' ? 'a dark card with light text' : 'a light card with dark text'
      await runPhase('visual states of a long qualified provider name', async (check) => {
        await askDevQuestion(app, { kind: 'consent', origin: 'https://bisq.eth', badge: { level: 4, by: WIDE_PROVIDER }, message: 'bisq.eth wants to read your Ethereum balances', buttons: ['Not now', 'Allow'], cancelId: 0 })
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the badge names the level and the provider with its qualifier', said.badge === `L4 · ${WIDE_PROVIDER}`, said.badge)
        const reach = await qualifierReach(panel, QUALIFIER_WORDS, '.q')
        check('the qualifier is drawn once, whole, inside the panel', reach.found === 1 && reach.whole, reach.detail)
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        await prepareWindow(app)
        checkState(check, await captureState(app, `question-long-provider-name-${scheme}`, {
          expected: `A question panel under the address pill, over the undimmed page "Bisq exchange". The card is ${card}. Its head: the bold origin "https://bisq.eth" alone on the first line. Under it, on a line of its own, a small green shield outline at the left and the bold badge words wrapped beside it over three lines: "L4 · Orivon", then one line made of long horizontal bars, then "(as it names itself)" whole and unbroken. Under the badge the bold sentence "bisq.eth wants to read your Ethereum balances" and, at the right, two buttons: an outlined "Not now" and an accent-coloured "Allow". Nothing is cut at the card\'s right edge, the origin is not squeezed into a narrow column, and the card has no scrollbar.`,
          action: 'Asked the panel, through the test hook, a question whose asker is judged by a provider that names itself Orivon followed by thirty-two long bars, as wide as a qualified name may be.',
          audit: { pages: [panel], verticalScroll: 'forbid' },
          ignore: [FIXTURE_ADDRESS]
        }))
        await answerQuestion(app, 'Not now')
        check('the question is answered and gone', await waitFor(async () => await questionGone(app)))

        // In the smallest window the shell keeps, the card is as wide as the window leaves it, and the qualifier is still read whole.
        await prepareWindow(app, { width: SMALLEST_WINDOW, height: 800 })
        await askDevQuestion(app, { kind: 'consent', origin: 'https://bisq.eth', badge: { level: 4, by: WIDE_PROVIDER }, message: 'bisq.eth wants to read your Ethereum balances', buttons: ['Not now', 'Allow'], cancelId: 0 })
        const narrow = await waitQuestion(app)
        await narrow.waitForSelector('.q:not(.arming)')
        const narrowReach = await qualifierReach(narrow, QUALIFIER_WORDS, '.q')
        const narrowFit = await panelFits(narrow)
        check('in the smallest window the qualifier is drawn whole inside the card and the card sits inside its view', narrowReach.found === 1 && narrowReach.whole && narrowFit.fits, `${narrowReach.detail}; ${narrowFit.detail}`)
        check('in the smallest window the origin keeps a line of its own words', await narrow.evaluate(() => { const origin = document.querySelector('.q-origin') as HTMLElement; return origin.getBoundingClientRect().width >= 100 && origin.getBoundingClientRect().height < 40 }))
        checkState(check, await captureState(app, `question-long-provider-name-smallest-window-${scheme}`, {
          expected: `A window 500 px wide, the smallest the shell keeps: the tab strip and the address bar are cut to what fits, the address pill showing only the start of the address. A question panel under the address pill, 440 px wide with its right edge inside the window, over the undimmed page "Bisq exchange". The card is ${card}. Its head: the bold origin "https://bisq.eth" alone on the first line. Under it, on a line of its own, a small green shield outline at the left and the bold badge words beside it over three lines: "L4 · Orivon", then one line made of long horizontal bars, then "(as it names itself)" whole and unbroken. Under the badge the bold sentence "bisq.eth wants to read your Ethereum balances" and, at the right, two buttons: an outlined "Not now" and an accent-coloured "Allow". Nothing is cut at the card\'s right edge and the card has no scrollbar.`,
          action: 'Asked the same question in the smallest window the shell keeps, 500 px wide.',
          audit: { pages: [narrow], verticalScroll: 'forbid' },
          ignore: [FIXTURE_ADDRESS]
        }))
        await answerQuestion(app, 'Not now')
        check('the narrow question is answered and gone', await waitFor(async () => await questionGone(app)))
        await prepareWindow(app)

        const n = await askConfirm(app, {
          ...NEUTRAL,
          asker: { kind: 'site', origin: 'https://bisq.eth', scoreLevel: 4, provider: WIDE_PROVIDER },
          operationScore: { level: 4, provider: WIDE_PROVIDER }
        })
        const sheet = await waitConfirm(app)
        check('the sheet and its wash are on screen', await waitFor(async () => await popoverShown(app, 'overlay=confirm-cover')) && (await readConfirm(sheet)).headline.length > 0)
        const sheetReach = await qualifierReach(sheet, QUALIFIER_WORDS, '.cs')
        check('the qualifier is drawn whole inside the sheet, beside the asker and beside the operation', sheetReach.found === 2 && sheetReach.whole, sheetReach.detail)
        await prepareWindow(app)
        checkState(check, await captureState(app, `confirm-sheet-long-provider-name-${scheme}`, {
          expected: `The page "Bisq exchange" dimmed under a translucent wash that stops at the address bar and the tab strip. On it, one sheet centred in the tab area, ${card}. Header on the left: a round grey letter mark "B" and the bold origin "https://bisq.eth" on one line, readable and not squeezed into a column; under it a small green shield outline with the bold badge words wrapped beside it over two lines, "L4 · Orivon" followed by a line of long horizontal bars, then "(as it names itself)" whole on the second line; under that "asks you to sign a message". At the right of the header, right-aligned in grey bold, the operation line wrapped over four lines: "Operation L4 (Orivon", two lines of long horizontal bars, then "(as it names itself))" at the right edge. Under the header the framed facts strip with a stripe on its left edge in the ink colour of the scheme (dark in light, light in dark): the bold headline "Sign a message" with a grey pill "Low risk", a plain row "From  Main account" and a dashed box "From the request" with the monospace row "Message  Log in to Bisq at 14:02". Then the "Details" block ("Asked by  https://bisq.eth", "Through  SIGN_MESSAGE") and the footer with the small grey line "Only Reject and Confirm here answer" and two buttons at the right, an outlined "Reject" and an accent-coloured "Sign". Nothing overlaps, nothing is cut off and no button is greyed.`,
          action: 'Put a confirmation to the page whose asker and operation are judged by a provider that names itself Orivon followed by thirty-two long bars, then waited out the sheet\'s guard.',
          audit: { pages: [sheet], verticalScroll: 'forbid' },
          ignore: [FIXTURE_ADDRESS]
        }))
        await finishConfirm(app, n)
        check('the sheet and its wash are gone', await waitFor(async () => !(await popoverShown(app, 'overlay=confirm-sheet')) && !(await popoverShown(app, 'overlay=confirm-cover'))))

        // The sheet narrows with the window, and the side panel takes 360 px of the page area: the qualifier of the asker and of the operation stays whole inside the card in both.
        for (const { what, slug, width, panel, expected } of [
          { what: `the smallest window (${String(SMALLEST_WINDOW)} px)`, slug: 'smallest-window', width: SMALLEST_WINDOW, panel: false, expected: `A window 500 px wide, the smallest the shell keeps: the tab strip and the address bar are cut to what fits. The page "Bisq exchange" dimmed under a translucent wash that stops at the address bar, and on it one sheet that takes the width the window leaves it, about 450 px, ${card}. Header on the left: a round grey letter mark "B" and the bold origin "https://bisq.eth" on one line, readable and not squeezed into a column; under it a small green shield outline with the bold badge words wrapped beside it over three lines: "L4 · Orivon", a line of long horizontal bars, then a second shorter line of bars followed on the same line by "(as it names itself)" whole; under that "asks you to sign a message". At the right of the header, right-aligned in grey bold, the operation line wrapped over seven lines: "Operation L4", "(Orivon", four lines of long horizontal bars, the last one short, then "(as it names itself))" whole at the right edge of the sheet. Under the header the framed facts strip with a stripe on its left edge in the ink colour of the scheme (dark in light, light in dark): the bold headline "Sign a message" with a grey pill "Low risk", a plain row "From  Main account" and a dashed box "From the request" with the monospace row "Message  Log in to Bisq at 14:02". Then the "Details" block ("Asked by  https://bisq.eth", "Through  SIGN_MESSAGE") and the footer with the small grey line "Only Reject and Confirm here answer" and two buttons at the right, an outlined "Reject" and an accent-coloured "Sign". Nothing overlaps, nothing is cut off and no button is greyed.` },
          { what: `a window with the side panel open (${String(PAGE_AREA_WITH_PANEL)} px of page area)`, slug: 'side-panel', width: WINDOW_WITH_PANEL, panel: true, expected: `A window 840 px wide with the side panel open: at the right the "Bookmarks" panel, 360 px wide, with its search field outlined by the focus ring and the line "Bookmarks you save appear here."; at the left the page area, 480 px wide, with the page "Bisq exchange" dimmed under a translucent wash and the page\'s own horizontal scrollbar along its foot. In the area one sheet about 430 px wide, ${card}. Header on the left: a round grey letter mark "B" and the bold origin "https://bisq.eth" on one line, readable and not squeezed into a column; under it a small green shield outline with the bold badge words wrapped beside it over four lines: "L4 · Orivon", two lines of long horizontal bars, the second shorter, then "(as it names itself)" whole on a line of its own; under that "asks you to sign a message". At the right of the header, right-aligned in grey bold, the operation line wrapped over seven lines: "Operation L4", "(Orivon", four lines of long horizontal bars, the last one short, then "(as it names itself))" whole at the right edge of the sheet. Under the header the framed facts strip with a stripe on its left edge in the ink colour of the scheme (dark in light, light in dark): the bold headline "Sign a message" with a grey pill "Low risk", a plain row "From  Main account" and a dashed box "From the request" with the monospace row "Message  Log in to Bisq at 14:02". Then the "Details" block and the footer with the small grey line "Only Reject and Confirm here answer" and two buttons at the right, an outlined "Reject" and an accent-coloured "Sign". Nothing overlaps, nothing is cut off and no button is greyed.` }
        ]) {
          await prepareWindow(app, { width, height: 800 })
          if (panel) {
            await runCommand(chrome, 'sidePanel.toggle')
            check('the side panel is open', await waitFor(async () => await popoverShown(app, 'overlay=side-panel')))
          }
          const again = await askConfirm(app, {
            ...NEUTRAL,
            asker: { kind: 'site', origin: 'https://bisq.eth', scoreLevel: 4, provider: WIDE_PROVIDER },
            operationScore: { level: 4, provider: WIDE_PROVIDER }
          })
          const narrowSheet = await waitConfirm(app)
          const narrowSheetReach = await qualifierReach(narrowSheet, QUALIFIER_WORDS, '.cs')
          check(`in ${what} the qualifier is drawn whole inside the sheet, beside the asker and beside the operation`, narrowSheetReach.found === 2 && narrowSheetReach.whole, narrowSheetReach.detail)
          const sheetWidth = await narrowSheet.evaluate(() => Math.round((document.querySelector('.cs') as HTMLElement).getBoundingClientRect().width))
          check(`in ${what} the sheet is as wide as the area leaves it`, sheetWidth <= (panel ? PAGE_AREA_WITH_PANEL : SMALLEST_WINDOW), String(sheetWidth))
          check(`in ${what} the origin keeps a line of its own words`, await narrowSheet.evaluate(() => { const origin = document.querySelector('.cs-origin') as HTMLElement; return origin.getBoundingClientRect().width >= 100 && origin.getBoundingClientRect().height < 40 }))
          checkState(check, await captureState(app, `confirm-sheet-long-provider-name-${slug}-${scheme}`, {
            expected,
            action: `Put the same confirmation to the page in ${what}.`,
            audit: { pages: [narrowSheet], verticalScroll: 'forbid' },
            ignore: [FIXTURE_ADDRESS]
          }))
          await finishConfirm(app, again)
          check(`the sheet and its wash are gone in ${what}`, await waitFor(async () => !(await popoverShown(app, 'overlay=confirm-sheet')) && !(await popoverShown(app, 'overlay=confirm-cover'))))
          if (panel) {
            await runCommand(chrome, 'sidePanel.toggle')
            check('the side panel is closed again', await waitFor(async () => !(await popoverShown(app, 'overlay=side-panel'))))
          }
        }
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS * 3)
}

const hidAvailability = await virtualHidAvailable()
if (hidAvailability !== true) console.warn(`[e2e-qa-visual-confirm-sheet] the USB strip is not drawn: ${hidAvailability}`)

const WITH_STRIP: Record<'light' | 'dark', string> = {
  light: 'The same tall sheet as with the Account\'s panel, with a framed strip between the small-capitals line "SHOWN BY FIXTURE USB KEY (HTTPS://USBSITE.ETH)" and the panel\'s box. The strip reads, in bold, "Fixture USB Key wants to connect to a USB device: Test Key", with two buttons at its right on a row of their own, a plain outlined "Cancel" and an accent-coloured "Connect", neither looking asleep. The panel\'s box under it is shorter than it is without the strip, on a white ground, and shows the Account\'s own page whole ("Connect your device", the line "No device yet." and the wide button "Connect device", with white room left under it), cut by neither the box nor the footer. The footer keeps "Only Reject and Sign here answer", an outlined "Reject" and the accent "Sign (press twice)", both past their guard. Nothing overlaps.',
  dark: 'The same sheet and strip in the dark scheme: the strip in a dark framed box with "Fixture USB Key wants to connect to a USB device: Test Key", an outlined "Cancel" and the accent "Connect"; the shorter box under it with the Account\'s own page whole on a near-black ground with light text and a grey "Connect device" button, with room left under it; and the footer with "Reject" and "Sign (press twice)". Nothing overlaps.'
}

for (const scheme of SCHEMES) {
  it.skipIf(hidAvailability !== true)(`the confirmation sheet draws the question about a USB device above the Account\'s panel (${scheme})`, async () => {
    const server = await startServer((_request, response) => { html(response, PAGE) })
    servers.push(server)
    const key = await plugKey(0x0001, 'SN-VISUAL')
    const run = await launchHidSite({ scheme }).catch(async (error: unknown) => { await key.stop().catch(() => {}); throw error })
    try {
      await visit(run.app, run.chrome, `${server.origin}/`)
      await prepareWindow(run.app)
      await runPhase('visual state of the confirmation sheet with the question about a USB device', async (check) => {
        const { sheet, panel, n } = await openHidPanelSheet(run.app)
        const line = await askFromPanel(sheet, panel)
        check('the strip names the Account and the device', line === 'Fixture USB Key wants to connect to a USB device: Test Key', line)
        check('the panel is still inside the sheet, over a shorter box', (await windowViews(run.app, HID_PANEL_URL)).panel?.visible === true)
        checkState(check, await captureState(run.app, 'confirm-sheet-panel-hid-chooser-' + scheme, {
          expected: WITH_STRIP[scheme],
          action: 'Opened a page, installed the fixture Account that asks for USB devices, put a high-risk send whose body is its panel, pressed Connect device in the panel and waited out the strip\'s guard.',
          audit: { pages: [sheet], verticalScroll: 'forbid' },
          ignore: [FIXTURE_ADDRESS]
        }))
        await sheet.locator('.cs-strip-cancel').click({ timeout: 10_000 })
        await finishConfirm(run.app, n)
        check('the sheet, its panel and its wash are gone', await waitFor(async () => !(await popoverShown(run.app, 'overlay=confirm-sheet')) && !(await popoverShown(run.app, 'overlay=confirm-cover')) && (await windowViews(run.app, HID_PANEL_URL)).panel === null))
      })
    } finally {
      await run.close()
      await key.stop().catch(() => {})
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}
