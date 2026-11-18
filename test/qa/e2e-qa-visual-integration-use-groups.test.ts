// Visual QA of "Uses from your browser" on the page of one installed integration, with a line for each group of each code it uses: the
// standard's words, a chip for the group's risk and, at the right end, a switch that is on or off, a "Required" label for a group the
// integration cannot do without, or an "Off" label for a group an integration of its kind cannot be given. Light and dark, audited,
// compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { afterAll, expect, it } from 'vitest'
import type { Integration } from '../../src/contracts/index.js'
import { runPhase } from '../support/e2e-helpers.js'
import { ALL_BUILT_INS, CODE, SITE, describeBuiltIns, entryPath, installedRow, openIntegrations, seedGrant, seedInstalled } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow } from '../support/qa-visual.js'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** A network node that may use two chains in full and a code that reaches the person's keys, which a node is never given. */
const DESK: Integration = {
  type: 'network-node',
  id: 'desk',
  name: 'Price desk',
  codes: [CODE],
  uses: [
    { code: 'ETH_NET_0_1', optional: true, why: 'Reads and sends on Ethereum' },
    { code: 'BTC_NET_0_1', optional: true, why: 'Reads bitcoin balances' },
    { code: 'ETH_0_1', optional: true, why: 'Asks for your address' }
  ]
}

for (const scheme of SCHEMES) {
  it(`each group of each code the integration uses is a line with its risk and a switch, a Required label or an Off label (${scheme})`, async () => {
    const { app, chrome } = await launchShell({
      scheme,
      seedProfile: (dir: string) => {
        seedInstalled(dir, [installedRow(DESK, CODE)], [], ALL_BUILT_INS)
        seedGrant(dir, DESK, {
          grants: [{ id: 'network-node', risk: 5, optional: false, on: true }],
          uses: [{ code: 'ETH_NET_0_1', groups: ['read', 'broadcast'] }, { code: 'BTC_NET_0_1', groups: ['read'] }]
        })
      }
    })
    try {
      await runPhase('visual state of the groups of the codes an integration uses', async (check) => {
        await describeBuiltIns(app, ALL_BUILT_INS)
        const page = await openIntegrations(app, chrome, entryPath(`${SITE}#desk`))
        await page.waitForSelector('#section-uses .use-row')
        const groups = await page.locator('#section-uses .use-row').evaluateAll((items) => items.map((item) => {
          const toggle = item.querySelector('.switch')
          return [item.getAttribute('title'), item.querySelector('.risk-chip')?.textContent ?? null, toggle === null ? item.querySelector('.grant-state')?.textContent : toggle.getAttribute('aria-checked') === 'true' ? 'on' : 'off']
        }))
        check('Ethereum has both its groups switched on, Bitcoin its read group on and its broadcast group off, and the code that reaches the keys has three groups that are Off labels; only a high group wears a risk chip', JSON.stringify(groups) === JSON.stringify([
          ['Read the Ethereum blockchain: balances, transactions and contract data', null, 'on'],
          ['Send transactions you have signed to the Ethereum network', null, 'on'],
          ['Read your Bitcoin balances and history', null, 'on'],
          ['Send Bitcoin transactions you have signed', null, 'off'],
          ['See your Ethereum address', null, 'Off'],
          ['Ask you to sign Ethereum messages and transactions', 'High', 'Off'],
          ['Ask you to confirm a series of Ethereum transactions once, which your browser then signs and sends one after another', 'High', 'Off']
        ]), JSON.stringify(groups))
        await page.locator('#section-uses').evaluate((section) => { section.scrollIntoView({ block: 'start' }) })
        await page.mouse.move(1230, 420)
        await prepareWindow(app)
        checkState(check, await captureState(app, `integrations-use-groups-${scheme}`, {
          expected: 'The page of "Price desk" at orivon://settings/integrations, its content column scrolled to its end, so that the card "Uses from your browser" of the wide column has its heading, in capital letters in the condensed face, near the top of the pane; the Settings sidebar stays whole at the left with Integrations lit and its orange dot, and one scrollbar stands at the right edge. Under the heading a dim intro line reads "Switch off anything you do not want this integration to use. It can ask again.", and, in a well coloured as the site-info popup is, one rounded row stands for each group of each code, drawn as the site-info popup draws a site\'s rows: a small outline glyph at the left, the words with a small grey "Optional" chip after them, the code and who answers it in dim small type under them, and a control at the right end. "Ethereum network (read)" (ETH_NET_0_1 \u00b7 No provider yet, with the dim reason "Reads and sends on Ethereum") and "Ethereum network (broadcast)" each have a switch that is on (blue track, knob at the right). "Bitcoin network (read)" (BTC_NET_0_1 \u00b7 mempool.space (Bitcoin), reason "Reads bitcoin balances") has a switch that is on, and "Bitcoin network (broadcast)" a switch that is off (grey track, knob at the left) with its words dimmer. "Ethereum (addresses)" (ETH_0_1 \u00b7 Orivon Ethereum, reason "Asks for your address"), "Ethereum (sign)" and "Ethereum (series)" are dimmer still and each has a small grey "Off" label in place of a switch, because a network node is never given a code that reaches the person\'s keys; the last two also wear a red "High" chip beside "Optional", and no other row has a risk chip. In the narrow column at the right stand the end of the card "Private windows" (its sentences) and under it "Actions" with a small outline button "Remove" with red words across the card; the card of the rows ends under the last row with room under it. Nothing overlaps or is cut at a side, the chips and the dim text are readable in this colour scheme, a switch that is on is told from one that is off by its track and its knob, and no row is lit as if the pointer were on it.',
          action: 'Seeded a network node that uses Ethereum and Bitcoin in full and a code that reaches keys, with Ethereum\'s two groups and Bitcoin\'s read group granted, and opened its page.'
        }))
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
