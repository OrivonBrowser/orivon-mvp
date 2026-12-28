// Visual QA of orivon://wallet: the accounts (Saved passwords with no phrase to handle, and the line that says where the Accounts that keep a recovery phrase are set up), the panel of the wallet
// package's Account with its accounts and a recovery phrase on screen after its own press, the views of the addresses sites are given (the table of addresses with its groups, the connected
// sites, the signing log), and the wallet's three types in orivon://settings/integrations (Accounts, Crypto, Address lists), each in light and in dark, audited, compared with a machine-local
// pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { grantCode } from '../../../../test/integrations/code-support.js'
import { WALLET_PANEL_URL, accountsOf, closeSetup, launchWallet, openSetup, startWalletSetup } from '../../../../test/integrations/wallet-package-support.js'
import type { WalletSetup } from '../../../../test/integrations/wallet-package-support.js'
import { registerBareSite, startAppServer } from '../../../../test/integrations/use-support.js'
import { runPhase } from '../../../../test/support/e2e-helpers.js'
import { openIntegrations, openPlace } from '../../../../test/support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type Rect, type StateSpec } from '../../../../test/support/qa-visual.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { WALLET_ACCOUNT_ROW, launchPrivateWithWallet, launchWithRivals } from '../../../../test/support/wallet-types-support.js'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

let walletSetup: WalletSetup | undefined
/** The wallet package built and listed once for the states that open its panel. */
async function walletPackage (): Promise<WalletSetup> {
  walletSetup ??= await startWalletSetup()
  return walletSetup
}

afterAll(async () => {
  await walletSetup?.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const SAVINGS_PHRASE = 'legal winner thank year wave sausage worth useful legal winner thank yellow'

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

/** The tables of a view fit their pane: nothing is hidden behind a sideways scroll at the window's width. */
async function tablesFit (check: Check, page: Page, name: string): Promise<void> {
  const wide = await page.locator('.table-wrap').evaluateAll((wraps) => wraps.filter((wrap) => wrap.scrollWidth > wrap.clientWidth).length)
  check(`${name}: every table fits its pane with no sideways scroll`, wide === 0)
}

const ask = async (page: Page, command: object): Promise<unknown> =>
  await page.evaluate(async (sent) => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('wallet', sent), command)

async function openWallet (app: ElectronApplication, chrome: Page, path = '/'): Promise<Page> {
  await chrome.evaluate((at) => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('wallet', at) }, path)
  const wanted = path === '/' ? 'orivon://wallet' : `orivon://wallet${path}`
  expect(await waitFor(() => app.windows().some((window) => window.url().startsWith(wanted) && !window.isClosed()))).toBe(true)
  const page = app.windows().find((window) => window.url().startsWith(wanted) && !window.isClosed()) as Page
  await page.waitForLoadState('load')
  if (path === '/') await page.waitForSelector('.acard')
  else await page.locator('.view h2').waitFor()
  return page
}

for (const scheme of SCHEMES) {
  it(`orivon://wallet says where recovery phrases are kept, and the wallet package's panel lists its accounts and shows a phrase after its own press (${scheme})`, async () => {
    const run = await launchWallet(await walletPackage(), { keyring: true, scheme })
    try {
      const { app, chrome } = run
      await runPhase('visual states of the wallet page and the wallet package\'s panel', async (check) => {
        check('the first run made the account', await waitFor(async () => (await accountsOf(app)).length === 1, 60_000))
        const page = await openWallet(app, chrome)
        await page.evaluate(() => { window.scrollTo(0, 0) })
        await page.mouse.move(1270, 20)
        await state(check, app, `wallet-accounts-${scheme}`, {
          expected: 'orivon://wallet is open: the heading "Wallet" with a grey line under it, a left column with five lines "Accounts" (selected), "Send", "Addresses", "Connections" and "Activity", and on the right the heading "Accounts" with no buttons at its right. Under it a grey sentence says that Accounts that keep a recovery phrase are set up, backed up and removed in their own page, from Integrations under Accounts. Under the sentence one framed card "Saved passwords (this computer)" with the grey line "Saved passwords", a sentence about where the saved logins are kept and one button "Open Saved passwords", and no Rename or Remove. There is no "Create account" or "Import recovery phrase" button and no card of an account that keeps a recovery phrase. The words are whole, the card and the sentence share the same left edge and nothing overlaps or is cut.',
          action: 'Opened orivon://wallet in a profile whose wallet package made its first account.'
        })

        const { sheet, panel } = await openSetup(run)
        check('the panel is the wallet package\'s own', panel.url().startsWith(WALLET_PANEL_URL))
        await panel.getByLabel('Account name').fill('Savings')
        await panel.getByLabel('Recovery phrase to import').fill(SAVINGS_PHRASE)
        await panel.getByRole('button', { name: 'Import this phrase' }).click()
        check('the imported account is listed in the panel', await waitFor(async () => (await panel.locator('#accounts li').count()) === 2, 30_000))
        await sheet.mouse.move(1270, 20)
        await state(check, app, `wallet-package-panel-${scheme}`, {
          expected: 'The wallet package\'s setup is open in a sheet over the tab, headed "Orivon Wallet setup" with a "Close" button. The panel it draws holds the title "Orivon Wallet", a grey status line "Account imported.", a list of two framed rows one under the other ("Main account" with the grey line "Not backed up yet" and a button "Show recovery phrase", and "Savings" with the grey line "Backed up" and the same button), then the heading "New account" with a one-line field "Account name" and a button "Create an account", and the heading "Import a recovery phrase" with a multi-line field and a button "Import this phrase". No word of a recovery phrase is on the panel. The words are whole, the rows share the same left and right edges and nothing overlaps or is cut.',
          action: 'Opened the wallet package\'s setup from its row of the Accounts list, imported a recovery phrase under the name Savings, and waited for its row.'
        })

        await panel.locator('#accounts li', { hasText: 'Savings' }).getByRole('button', { name: 'Show recovery phrase' }).click()
        await panel.waitForSelector('.phrase')
        check('the twelve words are on the panel', (await panel.locator('.phrase').textContent()) === SAVINGS_PHRASE)
        await sheet.mouse.move(1270, 20)
        await state(check, app, `wallet-package-phrase-${scheme}`, {
          expected: 'The wallet package\'s setup is open in a sheet over the tab. Under the "Savings" row stands a group with one grey sentence ("Write these words down in order and keep them somewhere only you can reach..."), a dashed box holding the twelve words from "legal" to "yellow" in a monospace face, and two buttons, "I wrote it down" and "Hide". The group stays inside its row, no word is cut or overlaps, and the sheet\'s own buttons are still visible below.',
          action: 'Pressed "Show recovery phrase" on the Savings row of the wallet package\'s panel and waited for the words.'
        })
        await closeSetup(run, sheet)
      })
    } finally {
      await closeElectron(run.app)
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}

for (const scheme of SCHEMES) {
  it(`orivon://wallet leaves a file of Account keys that another version wrote as it is, and offers the one way out (${scheme})`, async () => {
    const { app, chrome } = await launchShell({
      scheme,
      env: { ORIVON_TEST_PASSWORD_KEYRING: '1', ORIVON_TEST_WALLET_MNEMONIC: '' },
      seedProfile: async (dir) => {
        await mkdir(join(dir, 'wallet'), { recursive: true })
        await writeFile(join(dir, 'wallet', 'account-keys.json'), JSON.stringify({ version: 2, pins: {} }))
      }
    })
    try {
      await runPhase('visual state of the wallet page over a file of Account keys of another version', async (check) => {
        const page = await openWallet(app, chrome)
        await page.locator('.view .banner.error').waitFor()
        check('the Saved passwords card is listed', await waitFor(async () => (await page.locator('.acard').count()) === 1))
        check('the page says where the copy is and offers the one way out', /a copy was kept in the wallet folder of your profile as account-keys\.json\.unreadable-\d+\./.test((await page.locator('.view .banner.error p').textContent()) ?? '') && (await page.getByRole('button', { name: 'Set the saved Account keys aside and start again...' }).count()) === 1)
        // The copy is named by the time it was made, which differs on every run: the picture holds a name of the same length.
        await page.evaluate(() => {
          const words = document.querySelector('.view .banner.error p') as HTMLElement
          words.textContent = (words.textContent ?? '').replace(/account-keys\.json\.unreadable-\d+/, 'account-keys.json.unreadable-1700000000000')
        })
        await page.mouse.move(1270, 20)
        await state(check, app, `wallet-keys-blocked-${scheme}`, {
          expected: 'orivon://wallet is open: the heading "Wallet" with a grey line under it, a left column with five lines "Accounts" (selected), "Send", "Addresses", "Connections" and "Activity", and on the right the heading "Accounts" with no buttons at its right, and a grey sentence under it about where the Accounts that keep a recovery phrase are set up. Under the sentence a framed red banner holds one paragraph that says the file of keys saved for installed Accounts is not one this version of Orivon can read, that it was left as it is, that a copy was kept in the wallet folder of the profile as account-keys.json.unreadable-1700000000000, that no Account is held to a key until this is settled, and what setting it aside means; under the paragraph, inside the banner, a plain button "Set the saved Account keys aside and start again...". Under the banner one framed card "Saved passwords (this computer)" with its sentence and the button "Open Saved passwords". The words are whole, the button sits inside the banner with space around it, the banner and the card share the same left and right edges and nothing overlaps or is cut.',
          action: 'Opened orivon://wallet in a profile whose wallet/account-keys.json is a file of version 2, which this version cannot read, and waited for the banner and the card.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}

// The fixture sites are named by their origin, whose port is different on every run: each rectangle covers the text that holds one.
const LABEL_OF_THE_SEPARATE_SITE: Rect = { x: 930, y: 408, width: 190, height: 44 }
const GROUP_OF_THE_SEPARATE_SITE: Rect[] = [{ x: 392, y: 656, width: 260, height: 26 }, { x: 392, y: 688, width: 240, height: 24 }]
const SITE_NAMES_ON_THE_CARDS: Rect[] = [{ x: 420, y: 236, width: 190, height: 26 }, { x: 420, y: 440, width: 190, height: 26 }]
const SITE_COLUMN_OF_THE_LOG: Rect = { x: 508, y: 282, width: 130, height: 172 }

const ETH = 'ETH_0_1'
const LEDGER_LIVE = 'https://wallet.orivon.eth#eth-ledger-live'
const BASE_LINE = { scheme: 'secp256k1-ecdsa', path: 'm/44\'/60\'/0\'/0/0', kind: 'sign', operation: 'eth-personal-message' }

/** A site that holds the Ethereum addresses group, as an Allow would leave it. */
async function connectedSite (app: ElectronApplication, id: string): Promise<string> {
  const site = await startAppServer()
  await registerBareSite(app, site.origin, id)
  await grantCode(app, site.origin, ETH, ['addresses'])
  servers.push(site)
  return site.origin
}

const servers: Array<{ close: () => Promise<void> }> = []
afterAll(async () => { await Promise.all(servers.map(async (server) => { await server.close() })) })

for (const scheme of SCHEMES) {
  it(`orivon://wallet shows the addresses, the connected sites and the signing log (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, env: { ORIVON_TEST_PASSWORD_KEYRING: '1' } })
    try {
      await runPhase('visual states of the addresses views', async (check) => {
        // Sites with no record of how they connected are listed by name, and a port is different on every run: the one listed first is the one given the Bitcoin address.
        const [first, second] = [await connectedSite(app, 'visual-a'), await connectedSite(app, 'visual-b')].sort((a, b) => a.localeCompare(b)) as [string, string]
        await grantCode(app, first, 'BTC_0_1', ['addresses'])
        const page = await openWallet(app, chrome)
        check('the first site was given an address of its own', (await ask(page, { type: 'connections.setSeparate', origin: first, separate: true }) as { ok?: boolean }).ok === true)
        check('the second site takes the Ledger Live path', (await ask(page, { type: 'connections.setList', origin: second, code: ETH, listId: LEDGER_LIVE }) as { ok?: boolean }).ok === true)

        const wallet = await openWallet(app, chrome, '/addresses')
        await wallet.locator('section.crypto tbody tr').nth(4).waitFor()
        await wallet.evaluate(() => { window.scrollTo(0, 0) })
        await tablesFit(check, wallet, `wallet-addresses-${scheme}`)
        await state(check, app, `wallet-addresses-${scheme}`, {
          expected: 'orivon://wallet at /addresses: the heading "Wallet", the left column with five lines "Accounts", "Send", "Addresses" (selected), "Connections" and "Activity", and on the right the heading "Addresses". Under it a framed section "Ethereum" with a drop-down that reads "Ethereum (MetaMask path), default" beside the words "Addresses from", a grey line that begins "From " and names the Account the addresses come from, then "A site that was not given a path of its own gets the default one.", and a table with the columns Index, Address, Path and Label and five rows: 0 with 0x9858Ef...aEda94 written in full in a monospace face with a small "Copy" button, the path m/44\'/60\'/0\'/0/0 and the label "Main"; 1 with another address and the label "Separate for" the first site; then 2, 3 and 4 with an empty label, and under the table a button "Show 5 more". The next framed section starts below the table with its own heading. Every address is whole and no text is cut or overlaps another.',
          action: 'Connected two sites to the wallet, gave the first an address of its own and the second the Ledger Live path, and opened orivon://wallet/addresses.',
          ignore: [LABEL_OF_THE_SEPARATE_SITE]
        })

        await wallet.evaluate(() => { document.querySelector('.groups-section')?.scrollIntoView({ block: 'center' }) })
        await state(check, app, `wallet-address-groups-${scheme}`, {
          expected: 'orivon://wallet at /addresses scrolled until the section "Address groups" is in the middle of the window. It is a framed section with a heading, one grey sentence about sites sharing a group, and two framed rows one under the other: "Main" with the grey line "Every site that has not been given an address of its own." and a "Rename" button at the right, and "Separate for" the first site with the grey line "Used by" the first site and a "Rename" button. The words are whole, the buttons are inside their rows and the section ends inside the window.',
          action: 'Scrolled the Addresses view to the address groups.',
          ignore: GROUP_OF_THE_SEPARATE_SITE
        })

        const connections = await openWallet(app, chrome, '/connections')
        await connections.locator('li.site').nth(1).waitFor()
        await connections.evaluate(() => { window.scrollTo(0, 0) })
        await state(check, app, `wallet-connections-${scheme}`, {
          expected: 'orivon://wallet at /connections: the left column with "Connections" selected and, on the right, the heading "Connections" over two framed cards one under the other, each with a round letter tile at the left of the site\'s address in bold, and a grey line naming its Cryptos ("Ethereum, Bitcoin" on the first, "Ethereum" on the second). Under it a row for each Crypto with its name in grey, a short address in monospace and a drop-down "Addresses from" (the second card\'s reads "Ledger Live path"; the first card\'s Bitcoin row reads the Bitcoin default path or has an empty address when the site has no index yet). At the bottom of each card two switches with their words: "Connected", on, and "Separate address for this site", on in the first card and off in the second. The cards share the same left and right edges, no word is cut and nothing overlaps.',
          action: 'Opened orivon://wallet/connections with the two sites connected.',
          ignore: SITE_NAMES_ON_THE_CARDS
        })

        const account = (await accountsOf(app))[0]?.id ?? ''
        const userData = await app.evaluate(({ app: electron }) => electron.getPath('userData'))
        await mkdir(join(userData, 'wallet'), { recursive: true })
        const lines = [
          { at: Date.UTC(2026, 9, 30, 9, 41), principal: first, outcome: 'signed', headline: 'Sign a message' },
          { at: Date.UTC(2026, 9, 30, 10, 2), principal: second, outcome: 'rejected', headline: 'Send 0.1 ETH to 0x9858EfFD232B4033E47d90003D41EC34EcaEda94' },
          { at: Date.UTC(2026, 9, 31, 8, 15), principal: first, outcome: 'failed', headline: 'Sign a message' }
        ].map((line) => JSON.stringify({ ...BASE_LINE, ...line, accountEntryId: WALLET_ACCOUNT_ROW, accountId: account }))
        await writeFile(join(userData, 'wallet', 'signing-log.jsonl'), `${lines.join('\n')}\n`)
        const activity = await openWallet(app, chrome, '/activity')
        await activity.locator('.atable.log tbody tr').nth(2).waitFor()
        await activity.evaluate(() => { window.scrollTo(0, 0) })
        await tablesFit(check, activity, `wallet-activity-${scheme}`)
        await state(check, app, `wallet-activity-${scheme}`, {
          expected: 'orivon://wallet at /activity: the left column with "Activity" selected and, on the right, the heading "Activity" with a drop-down "Show" reading "All sites" at its right, a grey sentence saying what the list holds, and a table with the columns Time, Site, Account, What and Result and three rows, newest first: "Sign a message" with a pill "Failed" (orange), "Send 0.1 ETH to 0x9858..." with a grey pill "Rejected", and "Sign a message" with a green pill "Signed". The Account column reads "Account from wallet.orivon.eth" in each row, the Site column the address of a site, and the Time column a date and a time. No text is cut and the table fits inside the pane.',
          action: 'Wrote three lines to the signing log and opened orivon://wallet/activity.',
          ignore: [SITE_COLUMN_OF_THE_LOG]
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS * 3)
}

// Items of the connections file that this build does not use: one in a form it does not know, the second of a caller and code the file repeats, a record with a key it does not know, and a member of the file itself.
const UNREAD_ITEMS = [
  '{"principal":"https://shop.example","code":"ETH_0_1","connectedAt":1,"how":"trusted","switchedOff":["sign"]}',
  '{"principal":"https://other.example","code":"ETH_0_1","connectedAt":1,"how":"asked","switchedOff":[]}',
  '{"principal":"https://other.example","code":"ETH_0_1","connectedAt":2,"how":"asked","switchedOff":["sign"]}',
  '{"principal":"https://third.example","code":"ETH_0_1","connectedAt":1,"how":"asked","switchedOff":[],"future":1}'
]

for (const scheme of SCHEMES) {
  it(`orivon://wallet lists what the connections file keeps and does not use, and offers to set it aside (${scheme})`, async () => {
    const { app, chrome } = await launchShell({
      scheme,
      env: { ORIVON_TEST_PASSWORD_KEYRING: '1' },
      seedProfile: async (dir: string) => {
        await mkdir(join(dir, 'wallet'), { recursive: true })
        await writeFile(join(dir, 'wallet', 'connections.json'), `{"version":1,"paused":true,"records":[${UNREAD_ITEMS.join(',')}]}`)
      }
    })
    try {
      await runPhase('visual state of the connections view with records it does not use', async (check) => {
        const page = await openWallet(app, chrome, '/connections')
        await page.waitForSelector('.unread')
        await page.evaluate(() => { window.scrollTo(0, 0) })
        await page.mouse.move(1270, 20)
        check('the card lists the four items kept, each with its site and why', (await page.locator('.unread-items li').count()) === 4)
        check('the card fits the pane: no sideways scroll', await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth))
        await state(check, app, `wallet-connections-unread-${scheme}`, {
          expected: 'orivon://wallet at /connections: the left column with "Connections" selected and, on the right, the heading "Connections". Under it a framed card with an orange border and a faint orange wash. Its heading "Items Orivon does not use" is in dark orange. Under it a paragraph that starts "The file holds 4 items that this version of Orivon does not use" and ends "A connection already remembered stays.", then four lines: "https://shop.example" in bold followed by "is in a form this version does not know", "https://other.example" in bold followed by "is followed by a later record of the same site and code", "https://third.example" in bold followed by "has a key this version does not know", and "the file itself" in bold followed by "has a member this version does not know". At the bottom of the card a small red-outlined button "Set these items aside...". Below the card the grey words "No site is connected to your wallet." The words are whole, nothing is cut or overlaps, and the card ends inside the pane.',
          action: 'Opened orivon://wallet/connections in a profile whose connections file holds a record in a form this build does not know, a repeated record, a record with a key it does not know and a member of the file it does not know.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}

for (const scheme of SCHEMES) {
  it(`orivon://settings/integrations lists the Accounts, the Crypto and the Address lists of the wallet (${scheme})`, async () => {
    const { app, chrome } = await launchWithRivals({ scheme, env: { ORIVON_TEST_PASSWORD_KEYRING: '1' } })
    try {
      await runPhase('visual states of the wallet types', async (check) => {
        const page = await openIntegrations(app, chrome, '/type/account')
        check('the three Accounts are listed', await waitFor(async () => (await page.locator('.irow').count()) === 3))
        await page.mouse.move(1270, 20)
        await state(check, app, `integrations-accounts-${scheme}`, {
          expected: 'orivon://settings/integrations is open on "Accounts": the Settings sidebar with its one line "Integrations" highlighted and a small orange dot at its right end, no line nested under it, and in the content a small link "Integrations" with a chevron pointing left before it and "/ Accounts" after it, then the title "Accounts" in large condensed capitals with a round count and a glyph in a small tile and, at the far right of that line, the button "Add from a site...", then the grey line "Accounts hold your keys and sign what you confirm.". One framed list of three rows, each with a round tile at the left (the round blue Orivon mark, a paper plane, on "Saved passwords (this computer)" and on "Orivon Wallet", and a letter "L" on "Ledger Nano"), a bold name over a small grey line, a status with a small green dot, and at the right end a switch and a round "more" button. The wallet package\'s own row, "Orivon Wallet", has a grey line that names where it is kept and a plain button "Set up" or "Open" before its switch, and no "Manage in Wallet" button; "Ledger Nano" has "Hardware device · site.example" and no such button; "Saved passwords (this computer)" has "Saved passwords · Built in" and the button "Manage in Wallet". The rows share the same left and right edges, the words are whole and nothing overlaps or is cut. Each row is a raised card with its grey "Web?" mark right after the name.',
          action: 'Started a profile with an installed Account, opened orivon://settings/integrations at its Accounts list and waited for the three rows.'
        })

        await openPlace(page, 'Crypto', true)
        await page.waitForSelector('.type-title:text-is("Crypto")')
        await state(check, app, `integrations-crypto-${scheme}`, {
          expected: 'orivon://settings/integrations is open on "Crypto": the Settings sidebar with its one line "Integrations" highlighted and a small orange dot at its right end, no line nested under it, a small link "Integrations" with a chevron pointing left and "/ Crypto" before the heading "CRYPTO" with a round count "6" and a glyph tile, the button "Add from a site..." at the right edge, and the grey line "One integration answers each coin\'s rules. The others stay idle.". Under it a group for each coin, headed by small grey words such as "Ethereum · ETH_0_1" (first) and "Bitcoin · BTC_0_1", each with a framed PATH strip ("A site asks for ETH_0_1", the ringed "Orivon Ethereum" with its small diamond, "it answers") over a framed list. Every row has a tile at the left: a small purple Ethereum diamond on "Orivon Ethereum", an orange Bitcoin coin on "Orivon Bitcoin" and a letter tile "O" on "Other Bitcoin", the rival that a site offers. Each row has its name in the accent colour with a small grey "Web?" mark, the grey host line "wallet.orivon.eth" and, for the rows that are the wallet\'s own, on its own line the dim grey words "Came with this browser" (the build\'s own tests ran their vectors, so no count of tests at install is recorded and no green "Verified implementation" is earned). Under the Ethereum heading "Orivon Ethereum" has a line "Uses ETH_NET_0_1_READONLY: nothing answers it", with "Uses" in grey and the rest, from the code on, in amber (a dark amber in the light scheme) like its status "Needs setup: no Ethereum node", read in full on two lines beside an orange dot, because this run keeps the light client off, and a green "Default" pill. Under the Bitcoin heading two rows: "Orivon Bitcoin" with the grey line "Uses BTC_NET_0_1_READONLY when there is one", the status "Working" and a green "Default" pill at its right, and "Other Bitcoin" (host "site.example", neither a "Verified implementation" nor a "Came with this browser" line) with the status "Not the one in use", the grey word "Idle" and a plain button "Make default". The heading of the Nostr group is cut by the window foot. Every row has a status with a small dot and a round "more" button. Nothing overlaps or is cut.',
          action: 'Opened the Crypto list of the same profile, which holds a Bitcoin rival installed beside the built-in one.'
        })

        await openPlace(page, 'Address lists', true)
        await page.waitForSelector('.type-title:text-is("Address lists")')
        await state(check, app, `integrations-address-lists-${scheme}`, {
          expected: 'orivon://settings/integrations is open on "Address lists": the Settings sidebar with its one line "Integrations" highlighted and a small orange dot at its right end, no line nested under it, a small link "Integrations" with a chevron pointing left before it over the heading "Address lists" and the grey line "Which addresses sites see for each coin.". Under it a group for each coin, headed by small grey words such as "Ethereum · ETH_0_1". Under that heading three rows without a grip, each with its mark in a tile at the left (the purple Ethereum diamond on the first and the third, the black Ledger tile with its white bracket "L" on the second): "Ethereum (MetaMask path)" over the grey line "m/44\'/60\'/0\'/0/i · wallet.orivon.eth" with a green "Default" pill, then "Ledger Live path" over "m/44\'/60\'/i\'/0/0 · wallet.orivon.eth" and "Legacy path" over "m/44\'/60\'/0\'/i · wallet.orivon.eth", each of those with a plain button "Make default". Each of these rows, the wallet package\'s own, has on its own line the dim grey words "Came with this browser". Every row ends with a switch and a round "more" button; the three Ethereum rows have it on. Under them the Bitcoin group ("Bitcoin \u00b7 BTC_0_1") starts: its rows wear the orange Bitcoin coin; its first two rows have the switch on, and the testnet and regtest rows below them are dimmed, with the status "Off" and the switch off. Nothing overlaps or is cut.',
          action: 'Opened the Address lists of the same profile.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}

for (const scheme of SCHEMES) {
  it(`orivon://settings/integrations says in a private window that the wallet package\'s Account is not available there (${scheme})`, async () => {
    const { app, chrome } = await launchPrivateWithWallet(false, { scheme, env: { ORIVON_TEST_PASSWORD_KEYRING: '1' } })
    try {
      await runPhase('visual state of the Accounts list in a private window', async (check) => {
        const page = await openIntegrations(app, chrome, '/type/account')
        check('the list says the two Accounts are not available', await waitFor(async () => (await page.locator('.irow.unavailable').count()) === 2))
        await page.mouse.move(1270, 20)
        await state(check, app, `integrations-accounts-private-${scheme}`, {
          expected: 'orivon://settings/integrations is open in a private window on "Accounts": the section keeps its heading and the Settings sidebar keeps its one line "Integrations", highlighted with a small orange dot at its right end and no line nested under it; under the heading stand a small link "Integrations" with a chevron pointing left before it, and under it a framed lavender banner that reads "Integrations are added, removed and allowed in a normal window.". Under the heading "Accounts" and its grey line "Accounts hold your keys and sign what you confirm." stands one framed list of two rows, each with a round tile at the left holding the round blue Orivon mark, a paper plane, on "Saved passwords (this computer)" and on "Orivon Wallet" alike (no letter tile), a bold name over a small grey line that says what it keeps and where it comes from, and at the right, with a small grey dot, the words "Not available in a private window", with no switch and no button: the name "Saved passwords (this computer)" over "Saved passwords · Built in", and the name "Orivon Wallet" over a line that reads "Keys on this computer" and the site it comes from. Under the frame a grey line says where to turn it on: "To use it here, turn on Allow in private windows for it in a normal window, under Integrations.". The words are whole and nothing overlaps or is cut.',
          action: 'Started a private window on a profile whose wallet package\'s Account is not allowed there and opened orivon://settings/integrations at its Accounts list.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}
