// Visual QA of "Uses from your browser" on the page of one installed integration, with a line for each group of each code it uses: the
// standard's words, a chip for the group's risk and, at the right end, a switch that is on or off, a "Required" label for a group the
// integration cannot do without, or an "Off" label for a group an integration of its kind cannot be given; and the same page after the person switched
// off the standard of one of the codes it holds, where each group it holds of that code is dim with "Off in Standards" under it and its switch still on.
// Light and dark, audited, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { afterAll, expect, it } from 'vitest'
import { codeGrantStorageFor } from '../../src/broker/grants/node-code-grant-storage.js'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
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

/**
 * A network node that may use two chains in full. A node is never given a code that reaches the person's keys, and a rule of this version leaves such a use off together with every use beside
 * it that can send data out, so the node that uses the keys code is a second integration (`VAULT`) and the two pages stand side by side.
 */
const DESK: Integration = {
  type: 'network-node',
  id: 'desk',
  name: 'Price desk',
  codes: [CODE],
  uses: [
    { code: 'ETH_NET_0_1', optional: true, why: 'Reads and sends on Ethereum' },
    { code: 'BTC_NET_0_1', optional: true, why: 'Reads bitcoin balances' }
  ]
}

/** A network node that asks for the code that reaches the person's keys: every group of it is an Off label, since a node of its kind cannot be given it. */
const VAULT: Integration = {
  type: 'network-node',
  id: 'vault',
  name: 'Key desk',
  codes: [CODE],
  uses: [{ code: 'ETH_0_1', optional: true, why: 'Asks for your address' }]
}

for (const scheme of SCHEMES) {
  it(`each group of each code the integration uses is a line with its risk and a switch, a Required label or an Off label (${scheme})`, async () => {
    const { app, chrome } = await launchShell({
      scheme,
      seedProfile: (dir: string) => {
        seedInstalled(dir, [installedRow(DESK, CODE), installedRow(VAULT, CODE)], [], ALL_BUILT_INS)
        seedGrant(dir, DESK, {
          grants: [{ id: 'network-node', risk: 5, optional: false, on: true }],
          uses: [{ code: 'ETH_NET_0_1', groups: ['read', 'broadcast'] }, { code: 'BTC_NET_0_1', groups: ['read'] }]
        })
        seedGrant(dir, VAULT, { grants: [{ id: 'network-node', risk: 5, optional: false, on: true }], uses: [] })
        // A start judges the record's groups by what the code-grant ledger holds, so the groups the desk was given are rows of the ledger too.
        const granted = { grantedAt: Date.UTC(2026, 9, 3), askedAtInstall: true }
        codeGrantStorageFor(dir, false).write(integrationPrincipal(SITE, DESK.id) ?? '', [
          { code: 'ETH_NET_0_1', group: 'read', ...granted },
          { code: 'ETH_NET_0_1', group: 'broadcast', ...granted },
          { code: 'BTC_NET_0_1', group: 'read', ...granted }
        ])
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
        check('Ethereum has both its groups switched on and Bitcoin its read group on and its broadcast group off; no group wears a risk chip', JSON.stringify(groups) === JSON.stringify([
          ['Read the Ethereum blockchain: balances, transactions and contract data', null, 'on'],
          ['Send transactions you have signed to the Ethereum network', null, 'on'],
          ['Read your Bitcoin balances and history', null, 'on'],
          ['Send Bitcoin transactions you have signed', null, 'off']
        ]), JSON.stringify(groups))
        await page.locator('#section-uses').evaluate((section) => { section.scrollIntoView({ block: 'start' }) })
        await page.mouse.move(1230, 420)
        await prepareWindow(app)
        checkState(check, await captureState(app, `integrations-use-groups-${scheme}`, {
          expected: 'The page of "Price desk" at orivon://settings/integrations, its content column scrolled to its end, so that the card "Uses from your browser" of the wide column has its heading, in capital letters in the condensed face, near the top of the pane; the Settings sidebar stays whole at the left with Integrations lit and its orange dot, and one scrollbar stands at the right edge. Under the heading a dim intro line reads "Switch off anything you do not want this integration to use. It can ask again.", and, in a well coloured as the site-info popup is, one rounded row stands for each group of each code, drawn as the site-info popup draws a site\'s rows: a small outline glyph at the left, the words with a small grey "Optional" chip after them, the code and who answers it in dim small type under them, and a control at the right end. "Ethereum network (read)" (ETH_NET_0_1 \u00b7 No provider yet, with the dim reason "Reads and sends on Ethereum") and "Ethereum network (broadcast)" each have a switch that is on (blue track, knob at the right). "Bitcoin network (read)" (BTC_NET_0_1 \u00b7 mempool.space (Bitcoin), reason "Reads bitcoin balances") has a switch that is on, and "Bitcoin network (broadcast)" a switch that is off (grey track, knob at the left) with its words dimmer. No row has a risk chip or an "Off" label. In the narrow column at the right stand the end of the card "Private windows" (its sentences) and under it "Actions" with a small outline button "Remove" with red words across the card; the card of the rows ends under the last row with room under it. Nothing overlaps or is cut at a side, the chips and the dim text are readable in this colour scheme, a switch that is on is told from one that is off by its track and its knob, and no row is lit as if the pointer were on it.',
          action: 'Seeded a network node that uses Ethereum and Bitcoin in full, with Ethereum\'s two groups and Bitcoin\'s read group granted, and opened its page.'
        }))

        // A node that asks for the code that reaches the person's keys is given none of its groups, and each is an Off label with the reason a rule of this version gives.
        const vault = await openIntegrations(app, chrome, entryPath(`${SITE}#vault`))
        await vault.waitForSelector('#section-uses .use-row')
        const refused = await vault.locator('#section-uses .use-row').evaluateAll((items) => items.map((item) => [item.getAttribute('title'), item.querySelector('.risk-chip')?.textContent ?? null, item.querySelector('.switch') === null ? item.querySelector('.grant-state')?.textContent : 'a switch']))
        check('the code that reaches the keys has its four groups as Off labels with no switch; only a high group wears a risk chip', JSON.stringify(refused) === JSON.stringify([
          ['See your Ethereum address', null, 'Off'],
          ['Ask you to sign Ethereum messages and transactions', 'High', 'Off'],
          ['Ask you to confirm a series of Ethereum transactions once, which your browser then signs and sends one after another', 'High', 'Off'],
          ['Store data on Ethereum: a planned series of transactions, confirmed once, which your browser signs and sends', 'High', 'Off']
        ]), JSON.stringify(refused))
        await vault.locator('#section-uses').evaluate((section) => { section.scrollIntoView({ block: 'start' }) })
        await vault.mouse.move(1230, 420)
        await prepareWindow(app)
        checkState(check, await captureState(app, `integrations-use-groups-keys-${scheme}`, {
          expected: 'The page of "Key desk" at orivon://settings/integrations, its content column scrolled to its end, so that the card "Uses from your browser" of the wide column has its heading, in capital letters in the condensed face, near the top of the pane; the Settings sidebar stays whole at the left with Integrations lit and its orange dot, and one scrollbar stands at the right edge. Under the heading a dim intro line reads "Switch off anything you do not want this integration to use. It can ask again.", and, in a well coloured as the site-info popup is, four rounded rows stand for the groups of the one code the node asks for, drawn as the site-info popup draws a site\'s rows: a small outline glyph at the left, the words with a small grey "Optional" chip after them, the code and who answers it in dim small type under them (the dim reason "Asks for your address" under the first only), and at the right end a small grey "Off" label in place of a switch, because a network node is never given a code that reaches the person\'s keys. The rows are "Ethereum (addresses)", "Ethereum (sign)", "Ethereum (series)" and "Ethereum (plan)", each dimmer than a row with a switch; the last three also wear a red "High" chip beside "Optional", and the first has no risk chip. No row has a switch. In the narrow column at the right stand the end of the card "Private windows" (its sentences) and under it "Actions" with a small outline button "Remove" with red words across the card; the card of the rows ends under the last row with room under it. Nothing overlaps or is cut at a side, the chips and the dim text are readable in this colour scheme, and no row is lit as if the pointer were on it.',
          action: 'Seeded a network node that asks for the Ethereum code that reaches keys, granted nothing, and opened its page.'
        }))

        // The person switches off the standard of Ethereum's code in Settings > Integrations > Standards: the desk keeps its grants of it and they serve nothing.
        const switched = await app.evaluate(() => (globalThis as unknown as { __orivonDevIntegrations?: { switchOff: (id: string, key: string) => boolean } }).__orivonDevIntegrations?.switchOff('builtin:std-ETH_NET_0_1', 'standard') ?? null)
        check('the standard of ETH_NET_0_1 is switched off', switched === true)
        const off = await openIntegrations(app, chrome, entryPath(`${SITE}#desk`))
        await off.reload()
        await off.waitForSelector('#section-uses .use-row')
        const rows = await off.locator('#section-uses .use-row').evaluateAll((items) => items.map((item) => [item.querySelector('.use-words')?.textContent, item.classList.contains('off'), item.querySelector('.use-standard-off')?.textContent ?? null, item.querySelector('.switch')?.getAttribute('aria-checked') ?? null]))
        check('the two Ethereum groups are dim, say they are off in Standards and keep a switch that is on; Bitcoin\'s read group is as it was, its broadcast group is off', JSON.stringify(rows.slice(0, 4)) === JSON.stringify([
          ['Ethereum network (read)', true, 'Off in Standards', 'true'],
          ['Ethereum network (broadcast)', true, 'Off in Standards', 'true'],
          ['Bitcoin network (read)', false, null, 'true'],
          ['Bitcoin network (broadcast)', true, null, 'false']
        ]), JSON.stringify(rows))
        await off.locator('#section-uses').evaluate((section) => { section.scrollIntoView({ block: 'start' }) })
        await off.mouse.move(1230, 420)
        await prepareWindow(app)
        checkState(check, await captureState(app, `integrations-use-groups-standard-off-${scheme}`, {
          expected: 'The same page of "Price desk" scrolled the same way, with the card "Uses from your browser" near the top of the pane, and the same rows in the same order and places. The two Ethereum rows, "Ethereum network (read)" and "Ethereum network (broadcast)", are dim as a row that is switched off is: the glyph and the words in the muted colour, the words in a lighter weight. Under each, after the dim line with the code (ETH_NET_0_1 \u00b7 No provider yet) and the dim reason "Reads and sends on Ethereum" (under the first only), stands one more dim small line, "Off in Standards". Each still has a switch that is on (blue track, knob at the right), at the right end, so the person can take the grant back. "Bitcoin network (read)" is plain, with its switch on and no extra line, and "Bitcoin network (broadcast)" is dim with its switch off and no extra line. Nothing overlaps or is cut at a side, the extra line is readable in this colour scheme, and no row is lit as if the pointer were on it.',
          action: 'Switched off the standard of ETH_NET_0_1, as the person does in Settings > Integrations > Standards, and opened the desk\'s page again.'
        }))
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
