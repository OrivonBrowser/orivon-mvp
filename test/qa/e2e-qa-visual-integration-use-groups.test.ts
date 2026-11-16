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
          expected: 'The page of "Price desk" at orivon://settings/integrations, its content column scrolled so that the heading "Uses from your browser" is at the top of the pane; the Settings sidebar stays whole at the left with Integrations lit and its orange dot, and one scrollbar stands at the right edge. The heading holds one boxed list of three rows divided by thin lines. Each row is a line of words with a small grey "Optional" chip at its right end, a dim reason under it, and under that, indented a little, one line for each group of the code: the code\'s own words for the group, a chip for its risk and a control at the right end. First row "Ethereum network (read, broadcast) \u00b7 no provider yet", reason "Reads and sends on Ethereum": "Read the Ethereum blockchain: balances, transactions and contract data" with a grey "Low" chip and a switch that is on (blue track, knob at the right), and "Send transactions you have signed to the Ethereum network" with a yellow "Medium" chip and a switch that is on. Second row "Bitcoin network (read) \u00b7 answered by mempool.space (Bitcoin)", reason "Reads bitcoin balances": "Read your Bitcoin balances and history" with a "Low" chip and a switch that is on, and "Send Bitcoin transactions you have signed" with a "Medium" chip and a switch that is off (grey track, knob at the left). Third row "Ethereum \u00b7 answered by Orivon Ethereum", reason "Asks for your address": "See your Ethereum address" with a "Low" chip, "Ask you to sign Ethereum messages and transactions" with a red "High" chip and "Ask you to confirm a series of Ethereum transactions once, which your browser then signs and sends one after another" with a red "High" chip, each with a small grey "Off" label in place of a switch, because a network node is never given a code that reaches the person\'s keys. Below the box "Used by" with "No site uses it yet.", "Updates" with "Version" and eight hexadecimal characters, "Private windows" with an unchecked box and its sentences, and a small red-outlined "Remove" button at the foot. Nothing overlaps or is cut at a side, the chips and the dim text are readable in this colour scheme, a switch that is on is told from one that is off by its track and its knob, and no row is lit as if the pointer were on it.',
          action: 'Seeded a network node that uses Ethereum and Bitcoin in full and a code that reaches keys, with Ethereum\'s two groups and Bitcoin\'s read group granted, and opened its page.'
        }))
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
