// Visual QA of what the wallet adds to the consent question and to the site info popover: the question that asks a site for a wallet
// code names the address it would be given and offers an address of its own (and, when more than one list is on, the list the
// address comes from); the Uses page shows the address a connected site was given; the page behind its Change link picks the main
// address or one of its own and the list. Each state is audited in light and in dark, compared with a machine-local pixel baseline and
// written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { ACCOUNT_NAME } from '../../src/packages/wallet/integration/declaration.js'
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, askDevQuestion, devQuestionResults, noNativeDialogs, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type Rect, type StateSpec } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import type { ElectronApplication, Page } from 'playwright'
import { PHRASE } from '../../src/wallet/btc/tests/psbt-fixtures.js'
import { accountSpecificQuestion } from '../../src/main/consent/account-specific-words.js'
import { codeGrantQuestion } from '../../src/main/consent/code-grant-words.js'
import { NEEDS_SETUP_WORDS, noticeSpec } from '../../src/main/wallet/wallet-notice.js'
import type { CodeGrantContent, WalletAdditions } from '../../src/main/consent/code-grant-words.js'
import { askUseTracked, closeSiteInfo, openSiteInfo, registerBareSite, startAppServer } from '../integrations/use-support.js'
import { verifierListening } from '../integrations/code-support.js'
import { WALLET_ACCOUNT_NAME } from '../integrations/wallet-package-support.js'

/** The address text of a fixture page: its port changes on every run. */
const FIXTURE_ADDRESS: Rect = { x: 240, y: 44, width: 260, height: 24 }
/** The title of the page that changes an address names the fixture site, whose port is different on every run. */
const FIXTURE_TITLE: Rect = { x: 252, y: 86, width: 345, height: 24 }
const ETH_ADDRESS_0 = '0x9858Ef…aEda94'
const LEGACY_ADDRESS = '0xB8Fd42…45FD6A'
const BTC_ADDRESS_0 = 'bc1qcr8t…306fyu'

/** The wallet's offer for an Ethereum code: the address, an address of its own, and three lists the address may come from. */
const ETH_WALLET: WalletAdditions = {
  lines: [`Address: ${ETH_ADDRESS_0} (Main account)`],
  separateLabel: 'Use a separate address for this site',
  lists: {
    selected: 'builtin:eth-metamask',
    offers: [
      { id: 'builtin:eth-metamask', label: 'Ethereum (MetaMask path)', address: ETH_ADDRESS_0 },
      { id: 'builtin:eth-ledger-live', label: 'Ledger Live path', address: ETH_ADDRESS_0 },
      { id: 'builtin:eth-legacy', label: 'Legacy path', address: LEGACY_ADDRESS }
    ]
  }
}

/** What a 1024 by 768 screen leaves a window: the 737 px of content a macOS frame has under a Dock. */
const SHORT_WINDOW = { width: 1280, height: 737 }
/** A window far shorter than any screen's, where the card has to give up much more than a few pixels. */
const VERY_SHORT_WINDOW = { width: 1280, height: 480 }

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

/** The panel's card sits whole inside its own view: nothing is clipped at an edge and nothing scrolls. */
async function panelFits (panel: Page): Promise<{ fits: boolean, detail: string }> {
  const m = await panel.evaluate(() => {
    const card = (document.querySelector('.q') as HTMLElement).getBoundingClientRect()
    const root = document.documentElement
    return { left: card.left, top: card.top, right: window.innerWidth - card.right, bottom: window.innerHeight - card.bottom, scrolls: root.scrollHeight > root.clientHeight || root.scrollWidth > root.clientWidth }
  })
  return { fits: m.left >= 0 && m.top >= 0 && m.right >= 0 && m.bottom >= 0 && !m.scrolls, detail: JSON.stringify(m) }
}

/** What the card shows of itself in the view it has: how tall both are, how far its words scroll, and which buttons cannot be pressed where they stand. */
async function reach (panel: Page): Promise<{ view: number, card: number, scrolls: number, unreachable: string[] }> {
  return await panel.evaluate(() => {
    const view = window.innerHeight
    const card = (document.querySelector('.q') as HTMLElement).getBoundingClientRect()
    const body = document.querySelector('.q-body') as HTMLElement
    const unreachable = [...document.querySelectorAll<HTMLElement>('.q .btn-row .btn')].filter((button) => {
      const box = button.getBoundingClientRect()
      if (box.top < 0 || box.bottom > view) return true
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
      return hit === null || !button.contains(hit)
    }).map((button) => button.textContent ?? '')
    return { view, card: card.height, scrolls: body.scrollHeight - body.clientHeight, unreachable }
  })
}

/** Scrolls the card's words to their end, and says whether the last line of them is whole inside the box that scrolls. */
async function lastLineInReach (panel: Page): Promise<boolean> {
  return await panel.evaluate(() => {
    const body = document.querySelector('.q-body') as HTMLElement
    body.scrollTop = body.scrollHeight
    const last = body.lastElementChild?.getBoundingClientRect()
    const box = body.getBoundingClientRect()
    return last !== undefined && last.top >= box.top - 1 && last.bottom <= box.bottom + 1
  })
}

/** The question a site is asked for one wallet code, as the prompt composes it from the rows of the plan and the wallet's offer. */
function walletQuestion (code: string, title: string, coin: string, wallet: WalletAdditions, thisTimeOnly = false): ReturnType<typeof codeGrantQuestion> {
  const content: CodeGrantContent = {
    title: `shop.example wants to use your ${title}`,
    message: 'Switch off anything you do not want it to use.',
    choices: [
      { id: 'r0', icon: 'code-network', message: `See your ${coin} address`, tag: code, detail: `Answered by ${ACCOUNT_NAME}`, on: true, risk: 'low' },
      { id: 'r1', icon: 'code-network', message: `Ask you to sign ${coin} messages and transactions`, tag: code, detail: `Answered by ${ACCOUNT_NAME}`, on: true, risk: 'high' }
    ],
    rows: [{ code, group: 'addresses' }, { code, group: 'sign' }],
    softened: false
  }
  return codeGrantQuestion('shop.example', content, { level: undefined, badge: undefined }, [], wallet, thisTimeOnly)
}

for (const scheme of SCHEMES) {
  it(`the question for a wallet code names the address, offers one of its own and no list when one list is on (${scheme})`, async () => {
    const { app } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the wallet question with an address and an address of its own', async (check) => {
        const wallet: WalletAdditions = { lines: [`Address: ${BTC_ADDRESS_0} (Main account)`], separateLabel: 'Use a separate address for this site' }
        await askDevQuestion(app, walletQuestion('BTC_0_1', 'Bitcoin account', 'Bitcoin', wallet))
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the address the site would be given is one of the lines under the message', said.facts.includes(`Address: ${BTC_ADDRESS_0} (Main account)`), JSON.stringify(said.facts))
        check('the switch for an address of its own is there, off, and no list is offered', (await panel.locator('.q-check span').textContent()) === 'Use a separate address for this site' && !(await panel.locator('.q-check input').isChecked()) && said.options.length === 0)
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        await state(check, app, `wallet-grant-prompt-address-${scheme}`, {
          expected: 'A question panel floats under the address pill. Its heading reads "shop.example wants to use your Bitcoin account" with the grey sentence "Switch off anything you do not want it to use." Under it, one grey line "Address: bc1qcr8t…306fyu (Main account)". Then two rounded rows with a switch each, both on: "See your Bitcoin address" with a Low chip and "Ask you to sign Bitcoin messages and transactions" with a High chip, each with its code BTC_0_1 and a dim line. Under the rows a checkbox, not ticked, with "Use a separate address for this site". Not now, Only this time and Allow on this site sit at the bottom; the last two ask for a second press because a High row is on. Nothing is cut or scrolled.',
          action: 'Asked the panel the question the wallet code prompt draws for one Bitcoin code, through the test hook.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS]
        })
        await answerQuestion(app, 'Not now')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the question for a wallet code while the switch-offs are not known has no Allow on this site and says why (${scheme})`, async () => {
    const { app } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the wallet question while what the person switched off is not known', async (check) => {
        const wallet: WalletAdditions = { lines: [`Address: ${BTC_ADDRESS_0} (Main account)`], separateLabel: 'Use a separate address for this site' }
        await askDevQuestion(app, walletQuestion('BTC_0_1', 'Bitcoin account', 'Bitcoin', wallet, true))
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the note says why, that the connection holds for this time only, that an address picked is kept, and where to look', ['cannot tell which connections you switched off for this site', 'holds for this time only', 'An address you pick here is kept all the same', 'Wallet > Connections'].every((words) => said.detail.includes(words)), said.detail)
        check('only Not now and Only this time are offered', said.buttons.join('|') === 'Not now|Only this time', said.buttons.join('|'))
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        await state(check, app, `wallet-grant-prompt-this-time-only-${scheme}`, {
          expected: 'A question panel floats under the address pill. Its heading reads "shop.example wants to use your Bitcoin account" with the grey sentence "Switch off anything you do not want it to use." Under it, one grey line "Address: bc1qcr8t…306fyu (Main account)". Then two rounded rows with a switch each, both on, a Low chip and a High chip. Under the rows a checkbox, not ticked, "Use a separate address for this site", and a dim note "Orivon cannot tell which connections you switched off for this site, so the connection holds for this time only. An address you pick here is kept all the same. Wallet > Connections says why." A red line "Press Only this time twice: a high-risk row is on." sits above the buttons, and only two buttons sit at the bottom, Not now and Only this time; there is no Allow on this site. Nothing is cut or scrolled.',
          action: 'Asked the panel the question the wallet code prompt draws for one Bitcoin code while the wallet cannot tell which connections the person switched off for the site, through the test hook.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS]
        })
        await answerQuestion(app, 'Not now')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the question for an Ethereum code lists the address lists, the one in use selected, each with its address (${scheme})`, async () => {
    const { app } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the wallet question with the lists the address may come from', async (check) => {
        await askDevQuestion(app, walletQuestion('ETH_0_1', 'Ethereum', 'Ethereum', ETH_WALLET))
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('three lists are offered, the first selected', said.options.join('|') === 'Ethereum (MetaMask path) (default)|Ledger Live path|Legacy path' && said.picked === 'Ethereum (MetaMask path) (default)', JSON.stringify(said.options))
        check('each list says the address it gives', (await panel.locator('.q-option .q-option-detail').allTextContents()).join('|') === [ETH_ADDRESS_0, ETH_ADDRESS_0, LEGACY_ADDRESS].join('|'))
        check('the note says the list can be changed later in the site info', said.detail.includes('It can be changed later in the site info.'), said.detail)
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        await state(check, app, `wallet-grant-prompt-lists-${scheme}`, {
          expected: 'A question panel floats under the address pill. Its heading reads "shop.example wants to use your Ethereum". Under the sentence, one grey line "Address: 0x9858Ef…aEda94 (Main account)". The two switch rows ("See your Ethereum address", "Ask you to sign Ethereum messages and transactions") are on. Below them the small grey heading "Addresses from" and three radio rows: "Ethereum (MetaMask path) (default)" first, filled and outlined with the faint accent wash and the dim line "0x9858Ef…aEda94" under it, then "Ledger Live path" with the same dim address and "Legacy path" with "0xB8Fd42…45FD6A". A dim note under the list reads "The address comes from the list picked above. It can be changed later in the site info." The unticked checkbox "Use a separate address for this site" and the three buttons are at the bottom. Nothing is cut or scrolled.',
          action: 'Asked the panel the question the wallet code prompt draws for one Ethereum code with three lists of addresses on, through the test hook.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS]
        })
        await answerQuestion(app, 'Not now')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the card of the question for an Ethereum code stays inside a view the window shortens, scrolls its words and keeps its buttons where they can be pressed (${scheme})`, async () => {
    const { app } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the wallet question with the lists in windows too short for it', async (check) => {
        await askDevQuestion(app, walletQuestion('ETH_0_1', 'Ethereum', 'Ethereum', ETH_WALLET))
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        // The window the launch gave (a screen too small for the usual size gives a shorter one): what the card is, and does, in it is what it must be again after the window has been shortened and given back.
        const [, openHeight] = await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0]?.getContentSize() ?? [1280, 800]) as [number, number]
        const whole = await reach(panel)
        check('in the window it opened in the card sits inside its view and every button is in reach', whole.unreachable.length === 0 && (await panelFits(panel)).fits, JSON.stringify(whole))

        await prepareWindow(app, SHORT_WINDOW)
        check('in a window as short as a 768 px screen leaves, the card settles inside its view', await waitFor(async () => (await panelFits(panel)).fits), JSON.stringify(await panelFits(panel)))
        const short = await reach(panel)
        check('there every button is in reach', short.unreachable.length === 0, JSON.stringify(short))
        // A resize starts the guard over, and a guarded button looks dimmed until it ends: the picture is taken after it.
        await panel.waitForSelector('.q:not(.arming)')
        checkState(check, await captureState(app, `wallet-grant-prompt-lists-short-window-${scheme}`, {
          expected: 'A window 737 px tall, as a 768 px screen leaves it. The question panel floats under the address pill and ends above the window\'s bottom edge with its own rounded border, whole. Its heading reads "shop.example wants to use your Ethereum", then the grey sentence, the grey address line, the two switch rows, "Addresses from" with its three radio rows, the dim note, the unticked checkbox "Use a separate address for this site", the red line "Press Only this time or Allow on this site twice: a high-risk row is on." and the buttons Not now, Only this time and Allow on this site at the bottom, all in view and all at full strength. The card is a few pixels taller than the room the window leaves it, so a thin scrollbar stands at the right edge of its words, which are everything above the red line; the red line and the buttons are not part of what scrolls.',
          action: 'Asked the panel the question the wallet code prompt draws for one Ethereum code with three lists of addresses on, and made the window 737 px tall.',
          pointer: 'keep'
        }))

        await prepareWindow(app, VERY_SHORT_WINDOW)
        check('in a window 480 px tall the view is shorter than the card was, and the card still sits inside it', await waitFor(async () => { const now = await reach(panel); return now.view < whole.card && now.card <= now.view && (await panelFits(panel)).fits }), JSON.stringify(await reach(panel)))
        const tiny = await reach(panel)
        await panel.waitForSelector('.q:not(.arming)')
        check('the words scroll by what the card is too tall for, and every button is still in reach', tiny.scrolls >= 100 && tiny.unreachable.length === 0, JSON.stringify(tiny))
        checkState(check, await captureState(app, `wallet-grant-prompt-lists-very-short-window-${scheme}`, {
          expected: 'A window 480 px tall. The question panel is as tall as the window leaves it and is whole inside its border: the words start at the top, "shop.example wants to use your Ethereum" and what follows it, and are cut by the bottom of their own box, where a thin scrollbar stands at the right edge. Under that box, never scrolled with it, the red line "Press Only this time or Allow on this site twice: a high-risk row is on." and the buttons Not now, Only this time and Allow on this site are in view, all at full strength.',
          action: 'Made the window 480 px tall while the same question was up.',
          pointer: 'keep'
        }))
        check('scrolling the words to their end shows the last line, the checkbox, and leaves the buttons where they were', await lastLineInReach(panel) && (await reach(panel)).unreachable.length === 0 && (await panelFits(panel)).fits)
        await panel.waitForSelector('.q:not(.arming)')
        checkState(check, await captureState(app, `wallet-grant-prompt-lists-very-short-window-scrolled-${scheme}`, {
          expected: 'The same panel with its words scrolled to the end: the heading has gone up, and the last of them, the unticked checkbox "Use a separate address for this site", stands just above the red line "Press Only this time or Allow on this site twice: a high-risk row is on." and the buttons Not now, Only this time and Allow on this site, which have not moved.',
          action: 'Scrolled the words of the same question to their end.',
          pointer: 'keep'
        }))

        await prepareWindow(app, { width: 1280, height: openHeight })
        check('given back the height it opened in, the card is as tall as it was and its words scroll as far as they did', await waitFor(async () => { const now = await reach(panel); return Math.abs(now.card - whole.card) <= 1 && Math.abs(now.scrolls - whole.scrolls) <= 1 }), JSON.stringify({ now: await reach(panel), whole }))
        await answerQuestion(app, 'Not now')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the question for a Nostr code names every Account that could answer, the default first, each with where it is kept and its address (${scheme})`, async () => {
    const { app } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the wallet question with an Account to pick', async (check) => {
        const wallet: WalletAdditions = {
          lines: [],
          separateLabel: 'Use a separate address for this site',
          accounts: {
            selected: 'a0',
            offers: [
              { id: 'a0', label: 'Main account', where: 'this computer', address: 'npub1qy3x…8ge6k4' },
              { id: 'a1', label: 'Savings', where: 'keys.example', address: 'npub1w3zt…7ycm0u' },
              { id: 'a2', label: 'Account', where: 'vault.example', address: null }
            ]
          }
        }
        await askDevQuestion(app, walletQuestion('NOSTR_0_1', 'Nostr key', 'Nostr', wallet))
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('three Accounts are offered, the default first and picked', said.options.join('|') === 'Main account (default)|Savings|Account' && said.picked === 'Main account (default)', JSON.stringify(said.options))
        check('each row says where the Account is kept, then the address it gives', (await panel.locator('.q-option .q-option-detail').allTextContents()).join('|') === 'this computer · npub1qy3x…8ge6k4|keys.example · npub1w3zt…7ycm0u|vault.example', 'details')
        check('the note says where the address comes from, and promises no change the site info cannot make', said.detail.includes('The address comes from the account picked above') && !said.detail.includes('changed later'), said.detail)
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        await state(check, app, `wallet-grant-prompt-account-picker-${scheme}`, {
          expected: 'A question panel floats under the address pill. Its heading reads "shop.example wants to use your Nostr key" with the grey sentence "Switch off anything you do not want it to use." The two switch rows ("See your Nostr address" with a low chip and "Ask you to sign Nostr messages and transactions" with a high chip) are both on. There is no "Address:" line. Below them the small grey heading "Answered by" and three radio rows, the first filled and outlined with the faint accent wash: "Main account (default)" with the dim line "this computer · npub1qy3x…8ge6k4", "Savings" with "keys.example · npub1w3zt…7ycm0u", and "Account" with "vault.example" alone. A dim note under the list reads "The address comes from the account picked above." Under it the switch "Use a separate address for this site", off, and three buttons: Not now, Only this time and Allow on this site. Nothing is cut or overlaps.',
          action: 'Asked the panel the question the wallet code prompt draws for one Nostr code with three Accounts that could answer, through the test hook.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS]
        })
        await answerQuestion(app, 'Not now')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the Uses page shows the address a connected site was given, and the page behind Change picks an address of its own and a list (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, env: { ORIVON_TEST_WALLET_MNEMONIC: PHRASE, ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}) } })
    const served = await startAppServer()
    try {
      await stubNativeDialogs(app)
      expect(await verifierListening(app)).toBe(true)
      await runPhase('visual state of the wallet row of the site info and the page that changes it', async (check) => {
        await registerBareSite(app, served.origin, 'visual-wallet-row')
        const view = await visit(app, chrome, `${served.origin}/`)
        const asked = askUseTracked(served, view, ['ETH_0_1'])
        await waitQuestion(app)
        await answerQuestion(app, 'Allow on this site')
        await asked.outcome
        const popup = await openSiteInfo(app, chrome)
        await popup.click('#uses-summary')
        await popup.waitForSelector('#wallet-list .wallet-row')
        await popup.mouse.move(1, 1)
        const row = await popup.locator('#wallet-list .wallet-row').evaluate((el) => ({ title: el.querySelector('.wallet-title')?.textContent ?? '', address: el.querySelector('.wallet-address')?.textContent ?? '', meta: el.querySelector('.wallet-meta')?.textContent ?? '', change: el.querySelector('.link-button')?.textContent ?? '' }))
        check(`the row names the code, the address cut to fit, whose Account holds it and the link (${JSON.stringify(row)})`, row.title === 'Ethereum address: ' && row.address === ETH_ADDRESS_0 && row.meta.startsWith(`${WALLET_ACCOUNT_NAME} · Main address`) && row.change === 'Change')
        await state(check, app, `site-info-wallet-row-${scheme}`, {
          expected: 'The site info popup under the key button is open on its Uses page: the back arrow and the bold title "Uses from your browser", the grey sentence, three rounded rows with a switch each, all on ("Ethereum (addresses)", "Ethereum (series)" and "Ethereum (sign)", each over the grey line "ETH_0_1 · Orivon Ethereum (this computer)"), then a rule and the small grey capitals "ADDRESS FOR THIS SITE" over one row: "Ethereum address: " in grey followed by "0x9858Ef…aEda94" in medium weight, a grey line under it "Account from wallet.orivon.eth · Main address · Connected when you allowed it", and the link "Change" at the right end. The row is whole, wraps nothing out of the popup and nothing scrolls sideways.',
          action: 'Visited a registered site, allowed Ethereum addresses on it, opened the key and pressed the Uses row.',
          ignore: [FIXTURE_ADDRESS]
        })
        await popup.click('#wallet-list .wallet-row .link-button')
        await popup.waitForSelector('#address-page:not([hidden]) #address-list')
        await popup.mouse.move(1, 1)
        const radios = await popup.locator('#address-page .radio-row').evaluateAll((rows) => rows.map((el) => `${el.querySelector('.radio-label')?.textContent ?? ''}|${el.getAttribute('aria-checked') ?? ''}`))
        check(`the main address and the first list are the ones picked (${JSON.stringify(radios)})`, radios.join('/') === 'Main|true/Separate for this site|false/Ethereum (MetaMask path)|true/Ledger Live path|false/Legacy path|false')
        await state(check, app, `site-info-wallet-change-${scheme}`, {
          expected: 'The site info popup is on its page "Address for http://127.0.0.1:PORT" (the port changes with every run): the back arrow and the bold title, then the grey sentence "Ethereum address. The address this site sees. An address of its own is given to this site only." Under it a group of two radio rows: "Main" lit (filled dot, outlined, faint wash) with the dim address "0x9858Ef…aEda94" under it, and "Separate for this site" with the dim line "A new address is made when you choose this". A rule, the small grey capitals "ADDRESSES FROM" and three radio rows: "Ethereum (MetaMask path)" lit with its dim address, "Ledger Live path" and "Legacy path" each with a dim address. Nothing is cut and nothing scrolls sideways.',
          action: 'Pressed Change on the wallet row of the Uses page.',
          ignore: [FIXTURE_ADDRESS, FIXTURE_TITLE]
        })
        await closeSiteInfo(app, popup)
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
      await served.close()
    }
  }, QA_TEST_TIMEOUT_MS * 3)

  for (const [softening, label] of [[{ level: undefined, badge: undefined }, 'red'], [{ level: 4 as const, badge: { level: 4 as const, by: 'Attila' } }, 'amber']] as const) {
    it(`the question a site's own coin puts before it may use an account is ${label} and says it can derive every address (${scheme})`, async () => {
      const { app } = await launchShell({ scheme })
      try {
        await stubNativeDialogs(app)
        await runPhase(`visual state of the Account (specific) question, ${label}`, async (check) => {
          const accounts = [{ id: 'a0', label: 'Main account', where: 'this computer' }, { id: 'a1', label: 'Spare account', where: 'this computer' }]
          await askDevQuestion(app, accountSpecificQuestion('shop.example', { code: 'TOKEN_0_1@shop.example', accounts }, softening))
          const panel = await waitQuestion(app)
          await panel.waitForSelector('.q:not(.arming)')
          const said = await readQuestion(panel)
          check('the row says what the site would learn, in both colours', (await panel.locator('.q-choice').first().innerText()).includes('it can derive every address of the account you pick, so it can see all your balances and activity.'))
          check(`the accounts are the radios, the first selected (${JSON.stringify(said.options)})`, said.options.join('|') === 'Main account (default)|Spare account' && said.picked === 'Main account (default)')
          check(`the granting buttons take ${label === 'red' ? 'two presses' : 'one press'} (${said.doubleNote})`, (said.doubleNote.length > 0) === (label === 'red'))
          const fit = await panelFits(panel)
          check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
          await state(check, app, `account-specific-prompt-${label}-${scheme}`, {
            expected: `A question panel floats under the address pill. Its heading reads "shop.example wants to use your account for its own coin" with the grey sentence "Every signature it asks for still comes to you first." One rounded row with a switch, on: "Use your account to sign for TOKEN_0_1@shop.example", the tag "Account (specific)" and a ${label === 'red' ? 'High (red)' : 'Medium (amber)'} chip, over the dim line "What it learns: it can derive every address of the account you pick, so it can see all your balances and activity." ${label === 'red' ? '' : 'A grey line says the risk is shown as Medium because Attila rates the site Level 4. '}Under it the small grey heading "Use this account" and two radio rows: "Main account (default)" lit with the dim line "this computer", and "Spare account". Not now, Only this time and Allow on this site sit at the bottom${label === 'red' ? '; the last two ask for a second press' : ''}. Nothing is cut or scrolled.`,
            action: 'Asked the panel the question a site\'s own coin puts before it may use an account, through the test hook.',
            pointer: 'keep',
            ignore: [FIXTURE_ADDRESS]
          })
          await answerQuestion(app, 'Not now')
          expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
          check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
        })
      } finally {
        await closeElectron(app)
      }
    }, QA_TEST_TIMEOUT_MS)
  }

  it(`the notice a site is shown when the Account it asked to sign with needs setup says the request was not carried out and points to the Integrations page (${scheme})`, async () => {
    const { app } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the notice for an Account that needs setup', async (check) => {
        await askDevQuestion(app, noticeSpec('needs-setup', 'https://shop.example'))
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the message says the request was not carried out and the detail points to the Integrations page', said.message === NEEDS_SETUP_WORDS && said.detail.includes('Integrations page'), JSON.stringify(said))
        check('the buttons are Close and Open Integrations, and neither asks for a second press', [...said.buttons].sort().join('|') === 'Close|Open Integrations' && said.doubleNote === '', JSON.stringify(said.buttons))
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        await state(check, app, `wallet-needs-setup-notice-${scheme}`, {
          expected: 'A small question panel floats under the address pill at the left of the window, over the new tab page. Its first line, small and bold, reads "https://shop.example". Under it, in bold, "An Account this site asked to use needs setup, so its request was not carried out." Under that, one grey sentence "Open the Integrations page and read the row of the Account to see why." At the bottom right sit two buttons: a plain Close and, to its right, a filled accent button Open Integrations with a focus ring. Neither asks for a second press, and nothing is cut or scrolled.',
          action: 'Asked the panel the notice a site is shown when the Account it asked to sign with needs setup, through the test hook.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS]
        })
        await answerQuestion(app, 'Close')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
