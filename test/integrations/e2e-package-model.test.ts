// The integrations one site offers are one package in the running shell: the name its manifest gives it, the title and the description it served, and
// every integration it declares as a member of its card. The name belongs to the first site that added it on this browser, so a second site that declares
// the same name is refused with words that name the first, and nothing of it is written. The sites are the fixture of test/apps/integrations/fixture-protocol/,
// the first with a second integration and a `package` block laid over its manifest.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-package-model.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { INTEGRATION_TYPES } from '../../src/contracts/index.js'
import { RESERVED_PACKAGE_PREFIX } from '../../src/integrations/package-name.js'
import { fixtureProtocolSiteFiles } from '../apps/integrations/fixture-protocol/site.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { openIntegrations } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { findChrome } from '../support/smoke-helpers.mjs'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { outcome, rowIds, startInstall } from './install-seam-support.js'
import { ORIGIN_A, ORIGIN_B, SITE_A, SITE_B } from './protocol-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 20 + APP_CLOSE_RACE_MS * 2 + 240_000
const PACKAGE_NAME = 'com.example.fixture.shelf'

interface Mark { readonly level: number | null, readonly by?: string, readonly why?: string }
interface Member { readonly type: string, readonly name: string, readonly entry?: string, readonly levelMark?: Mark }
interface Card { readonly name: string, readonly title: string, readonly origin?: string, readonly builtIn: boolean, readonly members: readonly Member[], readonly levelMark?: Mark }
type Listed = { readonly ok: true, readonly packages: readonly Card[] }
type Info = { readonly ok: true, readonly package: Card & { readonly description?: string } } | { readonly ok: false, readonly reason: string }

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** The fixture site that offers a protocol and a search engine, named `PACKAGE_NAME` and described by a `package` block. */
function offeringTwo (): Record<string, string> {
  const files = fixtureProtocolSiteFiles({ appId: PACKAGE_NAME, protocolId: 'shelf', protocolName: 'Shelf protocol', scheme: 'fixshelf' })
  const manifest = JSON.parse(files['.well-known/orivon.json'] as string) as { integrations: unknown[] }
  const search = { type: 'search', id: 'finder', name: 'Shelf finder', url: 'https://finder.example/?q=%s' }
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({ ...manifest, name: 'Shelf', package: { summary: 'Two things on one shelf', description: 'A protocol and a search engine.' }, integrations: [...manifest.integrations, search] })
  }
}

const request = async (page: Page, command: object): Promise<unknown> =>
  await page.evaluate(async (body) => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('integrations', body), command)

/** The shelf with the marks the cards and their members wear left out: a verdict lands when a provider answers, which no install changes, so a mark may differ between two reads of the same shelf. */
const withoutMarks = (reply: Listed): string => JSON.stringify({ ...reply, packages: reply.packages.map(({ levelMark: _mark, members, ...card }) => ({ ...card, members: members.map(({ levelMark: _own, ...member }) => member) })) })

const typeOrder = (type: string): number => (INTEGRATION_TYPES as readonly string[]).indexOf(type)

it('[app:integration-package-groups-by-origin] [app:integration-package-name-held-by-first-site] the integrations one site offers are one package named by its manifest, and a second site that declares the same name is refused in words that name the first', async () => {
  await runPhase('package-model', async (check) => {
    const rig = await startRig({
      a: await withDeclaredTree(offeringTwo()),
      b: await withDeclaredTree(fixtureProtocolSiteFiles({ appId: PACKAGE_NAME, protocolId: 'other', protocolName: 'Other protocol', scheme: 'fixother' }))
    }, {})
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, { names: { [SITE_A]: 'a', [SITE_B]: 'b' }, owners: ownedByPublisher(SITE_A, SITE_B) })
      const running = app
      await stubNativeDialogs(running)
      const userData = profileOf(running)

      await startInstall(running, ORIGIN_A)
      await waitQuestion(running, 90_000)
      await answerQuestion(running, 'Add to browser')
      const first = await outcome(running, 1)
      check(`the first site is added with both of its integrations (${JSON.stringify(first)})`, first.outcome === 'installed' && first.ids?.length === 2)

      const page = await openIntegrations(running, findChrome(running), '/')
      const listed = await request(page, { type: 'packages' }) as Listed
      const shelf = listed.packages.filter((card) => card.origin === ORIGIN_A)
      check(`the packages request lists one card for the site, named by its manifest (${JSON.stringify(shelf)})`, shelf.length === 1 && shelf[0]?.name === PACKAGE_NAME && shelf[0].title === 'Shelf' && !shelf[0].builtIn)
      const members = shelf[0]?.members ?? []
      check(`the card holds both integrations, in the order of the types (${JSON.stringify(members)})`,
        members.length === 2 && members.map((member) => member.type).sort().join() === 'protocol,search' && members.every((member, at) => at === 0 || typeOrder(members[at - 1]?.type ?? '') <= typeOrder(member.type)))
      check('every member names the registry id of an integration the site added', members.every((member) => member.entry?.startsWith(`${ORIGIN_A}#`) === true) && rowIds(userData).length === 2)
      // The packages the browser carries stand under the reserved name, whether the card is core's own (`builtIn`) or the package's packet that is installed with the browser: they head the shelf, and the site added here comes after the last of them. Only a package the build lists and nobody has added yet, which holds nothing, closes the shelf behind the added ones.
      const carried = (card: Card): boolean => card.name.startsWith(RESERVED_PACKAGE_PREFIX)
      const firstInstalled = listed.packages.findIndex((card) => !carried(card))
      check(`the browser's own packages are listed too, before the installed ones (${listed.packages.map((card) => card.name).join(', ')})`,
        firstInstalled > 0 && listed.packages.slice(firstInstalled).every((card, at, rest) => !carried(card) || (card.members.length === 0 && rest.slice(at).every((next) => carried(next) && next.members.length === 0))) && listed.packages.findIndex((card) => card.origin === ORIGIN_A) >= firstInstalled)
      const marked = (mark: Mark | undefined): boolean => mark !== undefined && (mark.level === null ? typeof mark.why === 'string' : mark.level >= 1 && mark.level <= 4 && typeof mark.by === 'string')
      check(`every member carries the mark its own row wears: a level of 1 to 4 with the provider that gave it, or none with why (${JSON.stringify(members.map((member) => member.levelMark))})`, members.every((member) => marked(member.levelMark)))
      const worn = shelf[0]?.levelMark
      check(`the card wears a mark only when every member is at Level 4 (${JSON.stringify(worn)})`, worn === undefined ? members.some((member) => member.levelMark?.level !== 4) : marked(worn) && members.every((member) => member.levelMark?.level === 4))

      const info = await request(page, { type: 'package', name: PACKAGE_NAME }) as Info
      check(`the package request answers the Info detail, with the description the manifest gave (${JSON.stringify(info)})`, info.ok && info.package.description === 'A protocol and a search engine.' && info.package.members.length === 2)
      const missing = await request(page, { type: 'package', name: 'com.example.nothing' }) as Info
      check('a name no package has is answered as not installed', !missing.ok && missing.reason === 'not-installed')

      await startInstall(running, ORIGIN_B)
      const refused = await outcome(running, 2)
      const words = refused.refusals?.[0]?.words ?? ''
      check(`a second site that declares the same name is refused (${JSON.stringify(refused)})`, refused.outcome === 'refused' && refused.refusals?.[0]?.code === 'package-name-held')
      check(`the words name the site that holds the name (${words})`, words.includes(ORIGIN_A) && words.includes(PACKAGE_NAME))
      check('nothing of the refused site was written and no question was asked about it', rowIds(userData).length === 2 && rowIds(userData).every((id) => id.startsWith(`${ORIGIN_A}#`)))
      const after = await request(page, { type: 'packages' }) as Listed
      check(`the shelf is as it was (${after.packages.map((card) => `${card.name}@${card.origin ?? '-'}`).join(', ')})`, withoutMarks(after) === withoutMarks(listed))
      check('no native message box was opened', (await noNativeDialogs(running)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)
