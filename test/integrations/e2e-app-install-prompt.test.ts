// `orivon.integrations.install`: a page asks the browser to add a package of integrations, and the browser asks the person in a sheet of its own. The
// package is published to the fixture gateway in versions; the page names an `ipfs://` address and the hash of the files, from a button whose real
// click is the press the browser demands. Add installs it, Cancel installs nothing, a run of clicks made as fast as a person can from before the
// sheet drew installs nothing, a hash that is not the files' own, a call with no press (or only an Escape, a modifier or a shortcut), a private window,
// and a page the person has turned away three times are all `refused` with no sheet shown, a name another page holds is told to the person and answered `cancelled`, and a newer
// version of a package the same page asked for is an update that lists only what it adds. The bubble that follows says so and goes by itself.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-app-install-prompt.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { shortened } from '../../src/main/page-install/sheet-view.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { overlayShown } from '../support/auth-support.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { answerAndRead, answerQuestion, noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { delay, waitFor } from '../support/smoke-helpers.mjs'
import { visit } from '../support/qa-helpers.js'
import { profileOf } from '../web3/app-update-support.js'
import { rowIds } from './install-seam-support.js'
import { PACKAGE_ID, armInstall, askingPage, callWithoutPress, clickStream, installs, launchWithShelf, noSheet, outcomeOf, pressCancel, pressInstall, pressMain, publishShelf, readBubble, readSheet, sheetPages, waitBubble, waitNewSheetPage, waitSheet } from './page-install-support.js'
import type { Published, Shelf } from './page-install-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 4 + 480_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const originOf = (version: Published): string => `https://${version.root}.ipfs.orivon`
const rowsOf = (app: ElectronApplication, version: Published): string[] => rowIds(profileOf(app)).filter((id) => id.startsWith(originOf(version)))
const request = (version: Published, extra: { package?: string, sha256?: string } = {}): { address: string, sha256: string, package: string } => ({ address: version.address, sha256: extra.sha256 ?? version.sha256, package: extra.package ?? PACKAGE_ID })

/** Reads the sheet and presses its main button once the guard has gone, and again if the sheet asks for a second press. */
async function addFromSheet (app: ElectronApplication): Promise<Page> {
  const sheet = await waitSheet(app)
  await pressMain(sheet)
  return sheet
}

it('[app:install-asks-the-person] [app:install-needs-a-press] [app:install-checks-the-hash] [app:install-turns-away-a-nagging-page] [app:install-keeps-a-package-name] [app:install-updates-what-the-page-asked-for] [app:install-one-sheet-at-a-time] [app:install-guards-the-add-press] [app:install-not-in-a-private-window] a page asks to add a package, and only the person adding it, in the sheet, installs it', async () => {
  await runPhase('app-install-prompt', async (check) => {
    let shelf: Shelf | undefined
    let app: ElectronApplication | undefined
    let privateApp: ElectronApplication | undefined
    const toClose: Array<() => Promise<void>> = []
    try {
      shelf = await publishShelf()
      const launched = await launchWithShelf(shelf)
      app = launched.app
      const running = app
      const { chrome } = launched
      await stubNativeDialogs(running)

      // ---- 1. Cancel installs nothing, and the answer is `cancelled` ----
      const cancel = await askingPage(running, chrome, 'install-cancel')
      toClose.push(cancel.site.close)
      await armInstall(cancel.site, cancel.view, request(shelf.v1))
      await pressInstall(cancel.view)
      const cancelSheet = await waitSheet(running)
      const text = await readSheet(cancelSheet)
      check(`[app:install-asks-the-person] the sheet is titled with the package's name (${text.title})`, text.title === 'Add "Shelf" to Orivon?')
      check(`[app:install-asks-the-person] it names the package, its version and how many integrations it holds (${text.packageLine})`, text.packageLine === `Package ${PACKAGE_ID} · version 1.0.0 · 1 integration`)
      check(`[app:install-asks-the-person] it says who offers it by the address of the files, not the page that asked, and is no verified publisher (${text.by})`, text.by === shortened(shelf.v1.address, 14, 6) && !text.verified)
      check(`[app:install-asks-the-person] its heading is "It can:", one row names the search engine it brings and one says what that kind may do (${JSON.stringify(text.rows)})`, text.heading === 'It can:' && text.rows.length === 2 && text.rows[0]?.includes('Shelf finder') === true && text.rows[1]?.includes('what you type in the address bar') === true)
      check(`[app:install-asks-the-person] it says which page asked, and that the files match the hash the page gave (${text.askedBy}; ${text.hash})`, text.askedBy.includes(new URL(cancel.site.origin).host) && text.hash === `The package matches the hash the page gave: ${shortened(shelf.v1.sha256, 14, 6)}`)
      check(`[app:install-asks-the-person] its buttons are Cancel and Add (${JSON.stringify(text.buttons)})`, text.buttons.join() === 'Cancel,Add')
      await pressCancel(cancelSheet)
      const cancelled = await outcomeOf(cancel.site, cancel.view, 1)
      check(`[app:install-asks-the-person] Cancel answers cancelled (${JSON.stringify(cancelled)})`, cancelled.outcome === 'cancelled')
      check('[app:install-asks-the-person] and nothing is installed', rowsOf(running, shelf.v1).length === 0)

      // ---- 2. a hash that is not the files' own, a name the files do not carry, and a call with no press: refused, no sheet ----
      const wrong = await askingPage(running, chrome, 'install-wrong')
      toClose.push(wrong.site.close)
      await armInstall(wrong.site, wrong.view, request(shelf.v1, { sha256: `sha256:${'0'.repeat(64)}` }))
      await pressInstall(wrong.view)
      const wrongHash = await outcomeOf(wrong.site, wrong.view, 1)
      check(`[app:install-checks-the-hash] a hash that is not the files' own is refused (${JSON.stringify(wrongHash)})`, wrongHash.outcome === 'refused')
      await armInstall(wrong.site, wrong.view, request(shelf.v1, { package: 'com.example.not.the.package' }))
      await pressInstall(wrong.view)
      const wrongName = await outcomeOf(wrong.site, wrong.view, 2)
      check(`[app:install-checks-the-hash] a package id that is not the manifest's is refused (${JSON.stringify(wrongName)})`, wrongName.outcome === 'refused')
      await armInstall(wrong.site, wrong.view, { address: 'ipfs://vitalik.eth', sha256: shelf.v1.sha256 })
      await pressInstall(wrong.view)
      const wrongAddress = await outcomeOf(wrong.site, wrong.view, 3)
      check(`[app:install-checks-the-hash] an address that is no immutable address is refused (${JSON.stringify(wrongAddress)})`, wrongAddress.outcome === 'refused')
      check('[app:install-checks-the-hash] and no sheet was shown for any of the three, and nothing was installed', await noSheet(running) && rowsOf(running, shelf.v1).length === 0)

      const quiet = await askingPage(running, chrome, 'install-quiet')
      toClose.push(quiet.site.close)
      const noPress = await callWithoutPress(quiet.site, quiet.view, request(shelf.v1))
      check(`[app:install-needs-a-press] a call the person's own press did not start is refused (${noPress})`, noPress === 'refused')
      check('[app:install-needs-a-press] and no sheet was shown', await noSheet(running) && rowsOf(running, shelf.v1).length === 0)
      // Keys that press nothing at the page (Escape, a modifier alone, a shortcut) are no press either: the call that follows one is refused as one with none.
      for (const key of ['Escape', 'Shift', 'Control+KeyA']) {
        await quiet.view.keyboard.press(key)
        const afterKey = await callWithoutPress(quiet.site, quiet.view, request(shelf.v1))
        check(`[app:install-needs-a-press] a call after ${key}, which presses nothing at the page, is refused (${afterKey})`, afterKey === 'refused' && await noSheet(running, 800))
      }

      // ---- 2b. a person who clicks as fast as they can, from before the sheet has drawn, installs nothing ----
      const hasty = await askingPage(running, chrome, 'install-hasty')
      toClose.push(hasty.site.close)
      await armInstall(hasty.site, hasty.view, request(shelf.v1))
      const earlier = sheetPages(running)
      await pressInstall(hasty.view)
      const hastySheet = await waitNewSheetPage(running, earlier)
      const landed = await clickStream(hastySheet, 40, 120)
      check(`[app:install-guards-the-add-press] forty clicks, 120 ms apart, from before the sheet drew until well after the guard ended (${String(landed)} landed on Add), add nothing and the sheet is still up`, landed >= 20 && (await installs(hasty.site, hasty.view)).length === 0 && await overlayShown(running, 'install-sheet') && rowsOf(running, shelf.v1).length === 0)
      await delay(1_200)
      await hastySheet.locator('.btn.primary').dblclick({ force: true, noWaitAfter: true }).catch(() => undefined)
      check('[app:install-guards-the-add-press] a double click on Add, with the pointer resting on it through the guard, adds nothing either', (await installs(hasty.site, hasty.view)).length === 0 && rowsOf(running, shelf.v1).length === 0)
      await pressCancel(hastySheet)
      check(`[app:install-guards-the-add-press] Cancel still answers cancelled (${JSON.stringify(await outcomeOf(hasty.site, hasty.view, 1))})`, (await outcomeOf(hasty.site, hasty.view, 1)).outcome === 'cancelled')

      // ---- 3. three dismissals, and the fourth call is refused with no sheet ----
      const nag = await askingPage(running, chrome, 'install-nag')
      toClose.push(nag.site.close)
      await armInstall(nag.site, nag.view, request(shelf.v1))
      for (const how of ['Cancel', 'Escape', 'Cancel'] as const) {
        const before = (await installs(nag.site, nag.view)).length
        await pressInstall(nag.view)
        const sheet = await waitSheet(running)
        if (how === 'Cancel') await pressCancel(sheet)
        else await sheet.keyboard.press('Escape').catch(() => undefined)
        const result = await outcomeOf(nag.site, nag.view, before + 1)
        check(`[app:install-turns-away-a-nagging-page] dismissal ${String(before + 1)} (${how}) answers cancelled (${JSON.stringify(result)})`, result.outcome === 'cancelled')
        check('[app:install-turns-away-a-nagging-page] and the sheet is gone', await waitFor(async () => !(await overlayShown(running, 'install-sheet'))))
      }
      await pressInstall(nag.view)
      const silenced = await outcomeOf(nag.site, nag.view, 4)
      check(`[app:install-turns-away-a-nagging-page] the fourth call is refused (${JSON.stringify(silenced)})`, silenced.outcome === 'refused')
      check('[app:install-turns-away-a-nagging-page] with no sheet, though the press was the person\'s', await noSheet(running))

      // ---- 4. Add installs it, and the bubble says so and goes by itself ----
      const store = await askingPage(running, chrome, 'install-store')
      toClose.push(store.site.close)
      await armInstall(store.site, store.view, request(shelf.v1))
      await pressInstall(store.view)
      await addFromSheet(running)
      const added = await outcomeOf(store.site, store.view, 1)
      check(`[app:install-asks-the-person] Add answers installed (${JSON.stringify(added)})`, added.outcome === 'installed')
      check(`[app:install-asks-the-person] and the package's integration is installed under the address of its files (${JSON.stringify(rowsOf(running, shelf.v1))})`, rowsOf(running, shelf.v1).join() === `${originOf(shelf.v1)}#finder`)
      const bubble = await waitBubble(running)
      const said = await readBubble(bubble)
      check(`[app:install-asks-the-person] a bubble says "Shelf was added" with Open and Manage (${JSON.stringify(said)})`, said.text === 'Shelf was added' && said.buttons.join() === 'Open,Manage')
      check('[app:install-asks-the-person] the bubble goes by itself', await waitFor(async () => !(await overlayShown(running, 'install-bubble')), 20_000))

      // ---- 5. a name another page asks for is held by the page that added it ----
      const squatter = await askingPage(running, chrome, 'install-squat')
      toClose.push(squatter.site.close)
      await armInstall(squatter.site, squatter.view, request(shelf.squat))
      await pressInstall(squatter.view)
      const said = await answerAndRead(running, 'OK')
      const held = await outcomeOf(squatter.site, squatter.view, 1)
      check(`[app:install-keeps-a-package-name] another page's package of the same name is answered as a Cancel is, once the person has read why (${JSON.stringify(held)})`, held.outcome === 'cancelled' && said.title === 'Not added')
      await armInstall(squatter.site, squatter.view, request(shelf.v2))
      await pressInstall(squatter.view)
      await answerQuestion(running, 'OK')
      const heldUpdate = await outcomeOf(squatter.site, squatter.view, 2)
      check(`[app:install-keeps-a-package-name] and so is the next version of it, which only the page that added it may ask for (${JSON.stringify(heldUpdate)})`, heldUpdate.outcome === 'cancelled')
      check('[app:install-keeps-a-package-name] with no sheet, and nothing added', await noSheet(running) && rowsOf(running, shelf.squat).length === 0 && rowsOf(running, shelf.v2).length === 0)

      // ---- 6. the page that added it asks for the next version: an update that lists only what is new ----
      // The tab moved on to another page: this is the same origin again, in a new document that has recorded nothing yet.
      store.view = await visit(running, chrome, `${store.site.origin}/`)
      await armInstall(store.site, store.view, request(shelf.v2))
      await pressInstall(store.view)
      const updateSheet = await waitSheet(running)
      const update = await readSheet(updateSheet)
      check(`[app:install-updates-what-the-page-asked-for] the sheet asks to update, from one version to the next (${update.title}; ${update.change})`, update.title === 'Update "Shelf"?' && update.change === '1.0.0 -> 1.1.0')
      check(`[app:install-updates-what-the-page-asked-for] it says "It can now also:" and lists only the finder the new version adds (${update.heading}; ${JSON.stringify(update.rows)})`, update.heading === 'It can now also:' && update.rows.length === 2 && update.rows[0]?.includes('Second finder') === true && !update.rows.some((row) => row.includes('Shelf finder')))
      check(`[app:install-updates-what-the-page-asked-for] its buttons are Cancel and Update (${JSON.stringify(update.buttons)})`, update.buttons.join() === 'Cancel,Update')
      await pressMain(updateSheet)
      const updated = await outcomeOf(store.site, store.view, 1)
      check(`[app:install-updates-what-the-page-asked-for] Update answers updated (${JSON.stringify(updated)})`, updated.outcome === 'updated')
      check(`[app:install-updates-what-the-page-asked-for] the new version's integrations are there and the old version's are gone (${JSON.stringify(rowIds(profileOf(running)))})`, rowsOf(running, shelf.v2).length === 2 && rowsOf(running, shelf.v1).length === 0)
      const updatedBubble = await readBubble(await waitBubble(running))
      check(`[app:install-updates-what-the-page-asked-for] the bubble says "Shelf was updated" (${updatedBubble.text})`, updatedBubble.text === 'Shelf was updated')

      // ---- 7. a version that adds nothing still asks, and says so ----
      await armInstall(store.site, store.view, request(shelf.v3))
      await pressInstall(store.view)
      const nothingSheet = await waitSheet(running)
      const nothing = await readSheet(nothingSheet)
      check(`[app:install-updates-what-the-page-asked-for] a version that adds nothing still asks, and says "Nothing new to allow." (${JSON.stringify(nothing)})`, nothing.title === 'Update "Shelf"?' && nothing.nothingNew && nothing.rows.length === 0)
      await pressCancel(nothingSheet)
      const kept = await outcomeOf(store.site, store.view, 2)
      check(`[app:install-updates-what-the-page-asked-for] Cancel keeps the version that is installed (${JSON.stringify(kept)}; ${JSON.stringify(rowsOf(running, shelf.v2))})`, kept.outcome === 'cancelled' && rowsOf(running, shelf.v2).length === 2 && rowsOf(running, shelf.v3).length === 0)

      // ---- 8. one sheet in a tab at a time ----
      await armInstall(store.site, store.view, request(shelf.v3))
      await pressInstall(store.view)
      const first = await waitSheet(running)
      await pressInstall(store.view)
      const second = await outcomeOf(store.site, store.view, 3)
      check(`[app:install-one-sheet-at-a-time] a second call while the sheet is open is refused (${JSON.stringify(second)})`, second.outcome === 'refused')
      await pressCancel(first)
      check('[app:install-one-sheet-at-a-time] and the first sheet still answers its own call', (await outcomeOf(store.site, store.view, 4)).outcome === 'cancelled')

      check('no native message box was opened', (await noNativeDialogs(running)).length === 0)

      // ---- 9. a private window adds nothing ----
      await closeElectron(running)
      app = undefined
      const priv = await launchWithShelf(shelf, ['--orivon-private'])
      privateApp = priv.app
      const inPrivate = await askingPage(privateApp, priv.chrome, 'install-private')
      toClose.push(inPrivate.site.close)
      await armInstall(inPrivate.site, inPrivate.view, request(shelf.v1))
      await pressInstall(inPrivate.view)
      const refusedThere = await outcomeOf(inPrivate.site, inPrivate.view, 1)
      check(`[app:install-not-in-a-private-window] a private window refuses the call (${JSON.stringify(refusedThere)})`, refusedThere.outcome === 'refused')
      check('[app:install-not-in-a-private-window] with no sheet shown', await noSheet(privateApp))
    } finally {
      for (const close of toClose) await close().catch(() => undefined)
      if (privateApp !== undefined) await closeElectron(privateApp)
      if (app !== undefined) await closeElectron(app)
      await shelf?.close()
    }
  })
}, TEST_TIMEOUT_MS)
