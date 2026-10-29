// Visual QA of the confirmation sheet: a calm one, a high-risk one and a severe one, each over a page the wash dims, in
// light and in dark, audited, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for
// a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { afterAll, expect, it } from 'vitest'
import type { ConfirmSpec } from '../../src/main/shell/confirm-sheet/confirm-spec.js'
import { askConfirm, finishConfirm, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { closeElectron, assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { html, launchShell, QA_TEST_TIMEOUT_MS, startServer, visit } from '../support/qa-helpers.js'
import type { FixtureServer } from '../support/qa-helpers.js'
import { runPhase } from '../support/e2e-helpers.js'
import { captureState, checkState, prepareWindow } from '../support/qa-visual.js'
import { popoverShown, waitFor } from '../support/smoke-helpers.mjs'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

const servers: FixtureServer[] = []
afterAll(async () => {
  for (const server of servers) await server.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const PAGE = `<!doctype html><meta charset="utf-8"><title>Bisq exchange</title>
<body style="margin:0;font:16px sans-serif;background:#f4f1ea;color:#222"><h1 style="padding:24px">Bisq exchange</h1><p style="padding:0 24px">Your open offers appear here.</p>
<div style="margin:24px;padding:24px;background:#fff;border:1px solid #ccc;width:420px">Sell 0.50 ETH for 1,310 EUR</div></body>`

const NEUTRAL: ConfirmSpec = {
  asker: { kind: 'site', origin: 'https://bisq.eth', scoreLevel: 4, provider: 'Attila' },
  verb: 'sign a message',
  code: 'SIGN_MESSAGE',
  facts: { headline: 'Sign a message', rows: [{ label: 'Account', value: 'Main account' }, { label: 'Message', value: 'Log in to Bisq at 14:02', payload: true }], chips: [] },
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
    rows: [{ label: 'Token', value: 'USDC' }, { label: 'Allowance', value: 'Unlimited' }],
    chips: [{ kind: 'danger', text: 'Unlimited allowance' }, { kind: 'danger', text: 'Address never seen before' }]
  },
  operationScore: { level: 1 },
  risk: 'severe',
  body: { kind: 'shell' }
}

for (const scheme of SCHEMES) {
  it(`the confirmation sheet looks right calm, at high risk and at severe risk, over the dimmed page (${scheme})`, async () => {
    const server = await startServer((_request, response) => { html(response, PAGE) })
    servers.push(server)
    const { app, chrome } = await launchShell({ scheme })
    try {
      await visit(app, chrome, `${server.origin}/`)
      await runPhase('visual states of the confirmation sheet', async (check) => {
        const shapes: Array<{ name: string, spec: ConfirmSpec, expected: string }> = [
          {
            name: `confirm-sheet-neutral-${scheme}`,
            spec: NEUTRAL,
            expected: 'The page "Bisq exchange" is dimmed under a translucent dark wash that covers the whole tab area and stops at the address bar and the tab strip, which stay clear. On it, centred horizontally and high in the tab area, one sheet in a card with a thin border and a soft shadow. A header: a round letter mark "B", the origin "bisq.eth" and a small shield badge "L4 · Attila" on the right of it, then "asks you to sign a message", and at the right "Operation L4 (Attila)". Under it a framed facts strip with a thin neutral stripe on its left edge: the headline "Sign a message" in bold with the plain word "Low risk" at its right, a two-row list "Account: Main account", and a lighter box captioned "From the request" holding "Message: Log in to Bisq at 14:02". No chips, nothing red or amber anywhere. A Details section reading "Asked by bisq.eth" and "Through SIGN_MESSAGE". A footer: the small line "Only Reject and Confirm here answer" and two buttons on the right, a plain "Reject" and an accent "Sign". The text is sharp, nothing wraps badly or overlaps, and the buttons are not greyed.'
          },
          {
            name: `confirm-sheet-red-${scheme}`,
            spec: RED,
            expected: 'The same page, dimmed the same way, with a sheet whose facts strip has a red stripe on its left edge and the word "High risk" in red at the right of its bold headline "Send 0.50 ETH to 0x12ab...90ef". The header reads "bisq.eth", a badge "L2 · Attila", "asks you to send 0.50 ETH" and "Operation not rated". Two plain rows "Network: Ethereum" and "Fee: about 0.0004 ETH", a lighter box "From the request" with "Note: Order 4471", and one amber chip "First time you pay this address". The accepting button reads "Sign (press twice)" and is drawn in the warning colour, and "Reject" is plain. Nothing overlaps or is cut off.'
          },
          {
            name: `confirm-sheet-severe-${scheme}`,
            spec: SEVERE,
            expected: 'The page dimmed the same way, with a sheet whose stripe is a strong red and whose risk word "Severe risk" is shown with a small stop mark. The header reads "claim-airdrop.example", a "Not rated" badge, "asks you to let it spend all your USDC" and "Operation L1". The bold headline reads "Let 0x9f..21 spend all your USDC, with no limit", then rows "Token: USDC" and "Allowance: Unlimited", then two red chips "Unlimited allowance" and "Address never seen before", each with a stop mark. The accepting button reads "Sign (press twice)" in the strong warning colour. The whole sheet fits in the tab area without a scrollbar and nothing overlaps.'
          }
        ]
        for (const shape of shapes) {
          const n = await askConfirm(app, shape.spec)
          const sheet = await waitConfirm(app)
          check(`${shape.name}: the sheet and its wash are on screen`, await waitFor(async () => await popoverShown(app, 'overlay=confirm-cover')) && (await readConfirm(sheet)).headline.length > 0)
          await prepareWindow(app)
          checkState(check, await captureState(app, shape.name, {
            expected: shape.expected,
            action: `Opened a page and put a ${shape.name.split('-')[2] ?? ''} confirmation to it, then waited out the sheet's guard.`,
            audit: { pages: [sheet], verticalScroll: 'forbid' }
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
