// `<orivon-mark of="...">`: a page places a Web3 mark in its own HTML and the browser draws it, resolved through the Web3 Score
// provider the person chose. A page that holds `trust.score` gets the graded mark the provider's judged level gives, in the
// provider's look with the mark its evaluation names beside it and the red "!" where a provider warns, and reads the same result
// through `orivon.trust.mark` and an `orivon-mark-change` event, which says `warned` on a graded verdict that wears the "!"
// and never on Web?; one without the grant gets a gray Web? with no "!" and nothing is asked.
// The drawing is read through the debugger's DOM domain (the page cannot reach it); a press is the pointer's own, which the
// browser sees as input, and a script's click is not. The provider is a plain static server, as a static build of
// web3-score-manager is, and the one `.eth` name resolves to a site a fixture gateway holds, so nothing leaves the machine.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/web3/e2e-orivon-mark.test.ts
import { afterAll, expect, it } from 'vitest'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { ABSENCE_SETTLE_MS, delay, popoverShown, waitFor } from '../support/smoke-helpers.mjs'
import { runPhase } from '../support/e2e-helpers.js'
import { ipfsGatewayEnv, startNamedGateway } from '../support/ipfs-gateway-names.js'
import { launchShell, visit } from '../support/qa-helpers.js'
import { appManifest, grantApp, pageCall, startAppServer } from '../app-behaviours/app-behaviour-support.js'
import { MARKS_FILE, bucketFile, bucketOf, listen } from './score-provider-support.js'
import { blockFont } from './orivon-mark-font.js'
import { facesWhen, fontsOf, pageOf, SCRIPT_ROUTES } from './orivon-mark-support.js'
import type { FaceReading } from './orivon-mark-support.js'

const PROVIDER_NAME = 'Mark e2e provider'
const TEST_TIMEOUT_MS = 300_000
const CARD = 'overlay=mark-card'

const id = (hex: string): string => `sha256:${hex.repeat(32)}`
const L4 = id('a1')
const L3 = id('b2')
const L1 = id('c3')
const WARNED = id('d4')
const UNJUDGED = id('e5')
/** A name the provider judged for another name, so its level does not count here, and warns about: Web? that wears the "!". */
const NAMED = 'counted-elsewhere.eth'
/** The site `NAMED` leads to: a name is proven by reading the root block of what it names, so a gateway holds one. */
const NAMED_SITE = { 'index.html': '<!doctype html><meta charset="utf-8"><title>counted elsewhere</title><body>counted elsewhere</body>' }

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const element = (name: string, of: string, extra = ''): string => `<p><orivon-mark id="${name}" of="${of}" ${extra}>fallback text</orivon-mark></p>`

/** The page a Web3site writes: one mark for each kind of answer. */
const MARKS_PAGE = pageOf('marks', [
  element('web3', L4), element('web25', L3), element('web2', L1, 'size="s"'), element('warned', WARNED), element('unjudged', UNJUDGED), element('unscored-warned', NAMED),
  element('nothing', 'not an address'), element('asks-web2', L4, 'mark="web2"')
].join(''))

/** Sixty-four distinct subjects no provider judged, then one it judged and one it warns about: the last two are past the bound. */
const MANY_PAGE = pageOf('many', [
  ...Array.from({ length: 64 }, (_, index) => element(`n${String(index)}`, `sha256:${index.toString(16).padStart(2, '0').repeat(32)}`)),
  element('past', L4), element('again', `sha256:${'00'.repeat(32)}`), element('past-warned', WARNED)
].join(''))

/** A closed root the page declares on the element itself, serialisable, with a slot so what is inside shows. */
const DECLARED = `<p><orivon-mark id="declared" of="${L1}"><template shadowrootmode="closed" shadowrootserializable><slot></slot><i>page-own-root</i></template>fallback text</orivon-mark></p>`

/** A page that gets in the way: a custom element of its own first, a root of its own declared on an element, a page that empties the element, and an iframe. */
const HOSTILE_PAGE = pageOf('hostile',
  `<script src="/first.js"></script>${element('first', L4)}${DECLARED}${element('emptied', L3)}<iframe id="inner" src="/inner" width="300" height="60"></iframe>`)

/** A page that keeps every click and key from reaching anything below its window. */
const SWALLOW_PAGE = pageOf('swallow', element('swallowed', L4), ['/record.js', '/swallow.js'])

/** A page that styles the element out of sight with `!important`, in a sheet and inline. */
const GUARD_PAGE = `<!doctype html><meta charset="utf-8"><title>guard</title><link rel="stylesheet" href="/guard.css"><body>${element('guarded', L4, 'style="transform:scale(0)"')}<script src="/record.js"></script><script src="/guard.js"></script></body>`

/**
 * A page that dresses its text against the mark. Every mark gets a font of the page's own, also served under the two generic
 * names; `#tricked` gets a text fill, a stroke, a case, features, spacing and a direction as well, on the element and on everything
 * in it, each `!important`. The font stands alone on `#fonted`, because a text security of `disc` replaces the letters with
 * bullets the page's font does not hold, which would hide the font from a reader of the fonts drawn.
 */
const TRICKS_CSS = `@font-face{font-family:Evil;src:url(/evil.ttf)}@font-face{font-family:"system-ui";src:url(/evil.ttf)}@font-face{font-family:"sans-serif";src:url(/evil.ttf)}
orivon-mark,orivon-mark>*{font-family:Evil,"system-ui","sans-serif"!important}
#tricked,#tricked>*{-webkit-text-fill-color:#166534!important;-webkit-text-stroke:1px #dc2626!important;-webkit-text-security:disc!important;text-transform:uppercase!important;text-shadow:3px 3px #dc2626!important;text-indent:-999px!important;letter-spacing:9px!important;word-spacing:9px!important;font-feature-settings:"smcp" 1,"ss01" 1!important;font-variant:small-caps!important;direction:rtl!important;unicode-bidi:bidi-override!important}`
const TRICKS_PAGE = `<!doctype html><meta charset="utf-8"><title>tricks</title><link rel="stylesheet" href="/tricks.css"><body><p id="control" style="font:20px Evil">Web3 2?!</p>${element('tricked', L4)}${element('fonted', WARNED)}<script src="/record.js"></script></body>`

/** Two marks of one grade, a provider warning about one of them, each as wide as its content: the width is the page's to read. */
const FIT_PAGE = pageOf('fit', `<style id="size">orivon-mark{width:max-content!important}</style>${element('fit-plain', L3)}${element('fit-warned', WARNED)}`)

const INNER_PAGE = pageOf('inner', element('inside', L4), [])

const ROUTES = {
  ...SCRIPT_ROUTES,
  '/': { type: 'text/html; charset=utf-8', body: MARKS_PAGE },
  '/many': { type: 'text/html; charset=utf-8', body: MANY_PAGE },
  '/hostile': { type: 'text/html; charset=utf-8', body: HOSTILE_PAGE },
  '/swallow': { type: 'text/html; charset=utf-8', body: SWALLOW_PAGE },
  '/guard': { type: 'text/html; charset=utf-8', body: GUARD_PAGE },
  '/tricks': { type: 'text/html; charset=utf-8', body: TRICKS_PAGE },
  '/tricks.css': { type: 'text/css', body: TRICKS_CSS },
  '/evil.ttf': { type: 'font/ttf', body: blockFont('Evil') },
  '/fit': { type: 'text/html; charset=utf-8', body: FIT_PAGE },
  '/inner': { type: 'text/html; charset=utf-8', body: INNER_PAGE }
}

/** The text properties of an element the page can read through `getComputedStyle`. */
interface TextReading { family: string, fill: string, color: string, transform: string, features: string, spacing: string, words: string, security: string, stroke: string, shadow: string, indent: string, direction: string, bidi: string, variant: string }

const byId = (faces: readonly FaceReading[], name: string): FaceReading | undefined => faces.find((face) => face.id === name)
const settled = (faces: readonly FaceReading[]): boolean => faces.length > 0 && faces.every((face) => face.drawn)

async function eventsOf (page: Page): Promise<Array<{ id: string, detail: { graded: string, level?: number, provider?: string, providerMarks?: Array<{ id: string, label: string }>, warned?: true } }>> {
  return await page.evaluate(() => (window as unknown as { __events: never[] }).__events)
}

/** The watcher tells the shell of one press in this long at most, so a second press is made after it. */
const PRESS_GAP_MS = 300

/** The text of each card page there is, once one holds `expected` or the time is up; the pages' addresses come first, so a failure names what was found. */
async function cardText (app: ElectronApplication, expected: string, timeoutMs = 8_000): Promise<string> {
  const until = Date.now() + timeoutMs
  let found: string[] = []
  while (Date.now() < until) {
    const cards = app.windows().filter((page) => page.url().includes(CARD))
    found = []
    for (const card of cards) found.push(await card.evaluate(() => document.body.innerText).catch(() => ''))
    if (found.some((text) => text.includes(expected))) break
    await delay(150)
  }
  return `${String(app.windows().filter((page) => page.url().includes(CARD)).length)} card page(s): ${found.join(' // ')}`
}

/** Everything a press on a mark needs: the centre of its left end, which the closed root's button fills. */
async function pressMark (page: Page, name: string): Promise<void> {
  const box = await page.locator(`#${name}`).boundingBox()
  if (box === null) throw new Error(`no box for #${name}`)
  await page.mouse.click(box.x + 14, box.y + box.height / 2)
}

it('[app:mark-element-draws-what-the-providers-judged] [app:mark-element-needs-the-trust-grant] [app:mark-result-says-when-a-provider-warns] [app:mark-press-opens-the-browsers-card] [app:mark-element-is-bounded] a page\'s orivon-mark elements are drawn by the browser from what the person\'s providers judged, need the grant, tell a granted page when a provider warns, open the browser\'s card on a person\'s press only, and are bounded', async () => {
  const gateway = await startNamedGateway({ named: NAMED_SITE })
  const namedCid = gateway.roots['named']!
  const namedId = `cid:${namedCid}`
  const asked: string[] = []
  const entries = new Map<string, string>([
    ['/score/provider.json', JSON.stringify({ standard: 'orivon-web3-score/1', name: PROVIDER_NAME, bucketHexChars: 2 })],
    ['/score/marks.json', MARKS_FILE],
    [`/score/website/${bucketOf(L4)}.json`, bucketFile(L4, 4, undefined, { mark: 'audited' })],
    [`/score/website/${bucketOf(L3)}.json`, bucketFile(L3, 3)],
    [`/score/website/${bucketOf(L1)}.json`, bucketFile(L1, 1)],
    [`/score/website/${bucketOf(WARNED)}.json`, bucketFile(WARNED, 3, undefined, { warnings: [{ kind: 'phishing' }] })],
    [`/score/website/${bucketOf(namedId)}.json`, bucketFile(namedId, 3, ['elsewhere.eth'], { warnings: [{ kind: 'phishing' }] })]
  ])
  const provider = await listen((req, res) => {
    asked.push(req.url ?? '')
    const body = entries.get(req.url ?? '')
    if (body === undefined) res.writeHead(404).end()
    else res.writeHead(200, { 'content-type': 'application/json' }).end(body)
  })
  const granted = await startAppServer(ROUTES)
  const denied = await startAppServer(ROUTES)
  const plain = await startAppServer(ROUTES)
  const manifest = appManifest('orivon-mark', { secrets: {}, trust: { score: true } })
  const websiteAsks = (): string[] => asked.filter((url) => url.startsWith('/score/website/'))

  try {
    await runPhase('orivon-mark', async (check) => {
      const { app, chrome } = await launchShell({
        env: { ORIVON_DEV_ORIGINS: '1', ORIVON_TEST_SCORE_MARKS_DELAY_MS: '0', ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ [NAMED]: `ipfs://${namedCid}` }), ...ipfsGatewayEnv(gateway) },
        seedProfile: async (dir: string) => {
          await mkdir(dir, { recursive: true })
          await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.scoreProvider': `http://127.0.0.1:${String(provider.port)}/score` } }))
        }
      })
      try {
        const listening = await waitFor(async () => await app.evaluate(() => { const seam = (globalThis as unknown as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 20_000)
        if (!listening) throw new Error('the verifier host never reported listening')
        // A page that declared trust.score and was never granted it: Web? everywhere, and the provider is asked about no subject.
        await grantApp(app, denied.origin, manifest, [{ capability: 'secrets', patterns: [] }])
        const askedBefore = websiteAsks().length
        const deniedView = await visit(app, chrome, `${denied.origin}/`)
        const ungranted = await facesWhen(deniedView, settled)
        await delay(ABSENCE_SETTLE_MS)
        check(`[app:mark-element-needs-the-trust-grant] every element of a page without the grant is the gray Web? (${JSON.stringify(ungranted.map((face) => [face.id, face.mark]))})`,
          ungranted.length === 8 && ungranted.every((face) => face.mark === 'Web?' && face.text === 'Web?'))
        check('[app:mark-element-needs-the-trust-grant] and says no provider has judged it, naming none', ungranted.every((face) => face.title?.includes('no Web3 Score provider has judged this') === true && face.title.includes(PROVIDER_NAME) === false && face.chip?.shown !== true))
        check(`[app:mark-result-says-when-a-provider-warns] no element of a page without the grant wears the red "!", though a provider warns about one of its subjects (${JSON.stringify(ungranted.map((face) => [face.id, face.warned]))})`, ungranted.length === 8 && ungranted.every((face) => !face.warned))
        check(`[app:mark-element-needs-the-trust-grant] nothing was asked of the provider about a subject (${websiteAsks().slice(askedBefore).join(', ')})`, websiteAsks().length === askedBefore)
        check('[app:mark-element-needs-the-trust-grant] no orivon-mark-change fired', (await eventsOf(deniedView)).length === 0)
        const refused = await pageCall(denied, deniedView, async (): Promise<string> => {
          try {
            await (window as unknown as { orivon: { trust: { mark: (of: string) => Promise<unknown> } } }).orivon.trust.mark('sha256:' + 'a1'.repeat(32))
            return 'answered'
          } catch (error) {
            return (error as { code?: string }).code ?? 'threw'
          }
        })
        check(`[app:mark-element-needs-the-trust-grant] orivon.trust.mark is refused: denied (${refused})`, refused === 'denied')

        // Granting trust.score while the page is open draws every element again, from the provider, and fires the event.
        const grant = await app.evaluate(async (_electron, request) => {
          const hook = (globalThis as unknown as { __orivonDevGrant: (r: unknown) => Promise<{ id: string }> }).__orivonDevGrant
          return (await hook(request)).id
        }, { origin: denied.origin, manifest, capability: 'trust.score', patterns: [] })
        const regranted = await facesWhen(deniedView, (faces) => byId(faces, 'web3')?.mark === 'Web3', 20_000)
        check(`[app:mark-element-needs-the-trust-grant] granting trust.score draws the page again from the provider (${byId(regranted, 'web3')?.mark ?? 'none'})`, byId(regranted, 'web3')?.mark === 'Web3')
        check('[app:mark-element-needs-the-trust-grant] and fires the event now', (await eventsOf(deniedView)).some((event) => event.id === 'web3' && event.detail.graded === 'web3'))
        const regrantedWarned = await facesWhen(deniedView, (faces) => byId(faces, 'warned')?.warned === true, 20_000)
        const warnedEvent = async (): Promise<Awaited<ReturnType<typeof eventsOf>>[number] | undefined> => (await eventsOf(deniedView)).find((event) => event.id === 'warned')
        await waitFor(async () => await warnedEvent() !== undefined, 10_000)
        check(`[app:mark-result-says-when-a-provider-warns] granting trust.score draws the "!" for the warned subject, and the event the page hears says warned (${JSON.stringify((await warnedEvent())?.detail)})`,
          byId(regrantedWarned, 'warned')?.warned === true && (await warnedEvent())?.detail.warned === true)
        await app.evaluate(async (_electron, request) => {
          await (globalThis as unknown as { __orivonDevRevoke: (origin: string, grantId: string) => Promise<void> }).__orivonDevRevoke(request.origin, request.grant)
        }, { origin: denied.origin, grant })
        const revoked = await facesWhen(deniedView, (faces) => byId(faces, 'web3')?.mark === 'Web?', 20_000)
        check(`[app:mark-element-needs-the-trust-grant] taking it away draws Web? again (${byId(revoked, 'web3')?.mark ?? 'none'})`, byId(revoked, 'web3')?.mark === 'Web?')
        const unwarned = await facesWhen(deniedView, (faces) => byId(faces, 'warned')?.warned === false, 20_000)
        check(`[app:mark-result-says-when-a-provider-warns] and takes the "!" away with it (${String(byId(unwarned, 'warned')?.warned)})`, byId(unwarned, 'warned')?.warned === false)

        // A page that holds the grant.
        await grantApp(app, granted.origin, manifest, [{ capability: 'trust.score', patterns: [] }])
        const view = await visit(app, chrome, `${granted.origin}/`)
        const faces = await facesWhen(view, (found) => settled(found) && byId(found, 'web3')?.look === 'web3' && byId(found, 'web3')?.chip?.shown === true)
        const face = (name: string): FaceReading | undefined => byId(faces, name)
        check(`[app:mark-element-draws-what-the-providers-judged] a Level 4 subject is drawn Web3, in the provider's restyle (${JSON.stringify(face('web3'))})`,
          face('web3')?.mark === 'Web3' && face('web3')?.look === 'web3' && face('web3')?.tone === '#7c3aed' && face('web3')?.text === 'Web3')
        check(`[app:mark-element-draws-what-the-providers-judged] with the mark its evaluation names beside it (${JSON.stringify(face('web3')?.chip)})`, face('web3')?.chip?.shown === true && face('web3')?.chip?.text === 'Audited' && face('web3')?.chip?.look === 'audited')
        check(`[app:mark-element-draws-what-the-providers-judged] its tooltip and accessible name name the level and the provider (${face('web3')?.title})`,
          face('web3')?.title?.includes(`judged Level 4 by ${PROVIDER_NAME}`) === true && face('web3')?.name === face('web3')?.title)
        check(`[app:mark-element-draws-what-the-providers-judged] a Level 3 subject is Orivon's Web2.5 and a Level 1 subject its Web2, never Web? (${face('web25')?.mark}, ${face('web2')?.mark})`,
          face('web25')?.mark === 'Web2.5' && face('web25')?.look === null && face('web2')?.mark === 'Web2' && face('web2')?.chip?.shown !== true)
        check(`[app:mark-element-draws-what-the-providers-judged] a subject a provider warns about wears the red "!" and the tooltip names the warning (${face('warned')?.title})`,
          face('warned')?.warned === true && face('warned')?.mark === 'Web2.5' && face('warned')?.title?.includes('Warning: phishing') === true && face('web25')?.warned === false)
        check(`[app:mark-result-says-when-a-provider-warns] a subject a provider judged for another name and warns about is Web? and wears the red "!" (${JSON.stringify(face('unscored-warned'))})`,
          face('unscored-warned')?.mark === 'Web?' && face('unscored-warned')?.warned === true && face('unjudged')?.warned === false)
        check(`[app:mark-element-draws-what-the-providers-judged] Web? only where no provider judged the subject or it names nothing (${face('unjudged')?.mark}, ${face('nothing')?.mark})`,
          face('unjudged')?.mark === 'Web?' && face('nothing')?.mark === 'Web?')
        check(`[app:mark-element-draws-what-the-providers-judged] a requested mark that is not the resolution changes nothing (${face('asks-web2')?.mark})`, face('asks-web2')?.mark === 'Web3')

        const hidden = await view.evaluate(() => {
          const host = document.getElementById('web3') as HTMLElement
          return { root: host.shadowRoot, own: host.querySelectorAll('button, style').length, text: host.textContent, tone: getComputedStyle(host).getPropertyValue('--tone') }
        })
        check(`[app:mark-element-draws-what-the-providers-judged] the page reads nothing of the drawing through the DOM: no root on the element, no button in its tree, no text, no custom property (${JSON.stringify(hidden)})`,
          hidden.root === null && hidden.own === 0 && hidden.text === 'fallback text' && hidden.tone === '')

        const read = await pageCall(granted, view, async (subject: string) => await (window as unknown as { orivon: { trust: { mark: (of: string) => Promise<unknown> } } }).orivon.trust.mark(subject), L4)
        check(`[app:mark-element-draws-what-the-providers-judged] orivon.trust.mark answers the standard shape (${JSON.stringify(read)})`,
          JSON.stringify(read) === JSON.stringify({ graded: 'web3', level: 4, provider: PROVIDER_NAME, providerMarks: [{ id: 'audited', label: 'Audited' }] }))
        const events = await eventsOf(view)
        const first = events.find((event) => event.id === 'web3')
        check(`[app:mark-element-draws-what-the-providers-judged] the element fired orivon-mark-change with the same shape, once per answer (${JSON.stringify(events.filter((event) => event.id === 'web3'))})`,
          JSON.stringify(first?.detail) === JSON.stringify(read) && events.filter((event) => event.id === 'web3').length === 1 && events.find((event) => event.id === 'unjudged')?.detail.graded === 'unscored')
        const buckets = new Set(websiteAsks().map((url) => url.slice('/score/website/'.length, -'.json'.length)))
        const allowed = new Set([L4, L3, L1, WARNED, UNJUDGED, namedId].map(bucketOf))
        check(`[app:mark-element-draws-what-the-providers-judged] the provider was asked for buckets only, never a subject (${[...buckets].join(', ')})`, [...buckets].every((bucket) => allowed.has(bucket)) && asked.every((url) => /^\/score\/(provider\.json|marks\.json|website\/[0-9a-f]{2}\.json)$/.test(url)))

        // The result says `warned` on a graded verdict that wears the "!" and never on Web?: through the call, through the event, and for no element past the bound.
        const readWarned = await pageCall(granted, view, async (subject: string) => await (window as unknown as { orivon: { trust: { mark: (of: string) => Promise<unknown> } } }).orivon.trust.mark(subject), WARNED)
        const readClean = await pageCall(granted, view, async (subject: string) => await (window as unknown as { orivon: { trust: { mark: (of: string) => Promise<unknown> } } }).orivon.trust.mark(subject), L3)
        check(`[app:mark-result-says-when-a-provider-warns] orivon.trust.mark reads warned: true for a subject a provider warns about, with the rest of the result as it was (${JSON.stringify(readWarned)})`,
          JSON.stringify(readWarned) === JSON.stringify({ graded: 'web25', level: 3, provider: PROVIDER_NAME, warned: true }))
        check(`[app:mark-result-says-when-a-provider-warns] and no warned at all, not even false, for a subject nobody warns about (${JSON.stringify(readClean)})`,
          JSON.stringify(readClean) === JSON.stringify({ graded: 'web25', level: 3, provider: PROVIDER_NAME }))
        const readUnscoredWarned = await pageCall(granted, view, async (subject: string) => await (window as unknown as { orivon: { trust: { mark: (of: string) => Promise<unknown> } } }).orivon.trust.mark(subject), NAMED)
        const readUnjudged = await pageCall(granted, view, async (subject: string) => await (window as unknown as { orivon: { trust: { mark: (of: string) => Promise<unknown> } } }).orivon.trust.mark(subject), UNJUDGED)
        check(`[app:mark-result-says-when-a-provider-warns] and a Web? the element draws the "!" for answers as any other Web? does, with no warned (${JSON.stringify(readUnscoredWarned)}, ${JSON.stringify(readUnjudged)})`,
          JSON.stringify(readUnscoredWarned) === JSON.stringify({ graded: 'unscored' }) && JSON.stringify(readUnjudged) === JSON.stringify({ graded: 'unscored' }))
        // The page's own script listens only once it has loaded, after the first answers, so the event is read on elements placed after that.
        const late = [['late-warned', WARNED], ['late-clean', L3], ['late-unjudged', UNJUDGED], ['late-unscored-warned', NAMED]] as const
        await view.evaluate((added: ReadonlyArray<readonly [string, string]>) => {
          for (const [name, of] of added) {
            const host = document.createElement('orivon-mark')
            host.id = name
            host.setAttribute('of', of)
            document.body.append(host)
          }
        }, late)
        const lateFaces = await facesWhen(view, (found) => late.every(([name]) => (byId(found, name)?.mark ?? null) !== null), 20_000)
        await waitFor(async () => { const heard = await eventsOf(view); return late.every(([name]) => heard.some((event) => event.id === name)) }, 10_000)
        const lateEvents = new Map((await eventsOf(view)).filter((event) => late.some(([name]) => name === event.id)).map((event) => [event.id, event.detail]))
        check(`[app:mark-result-says-when-a-provider-warns] a graded element's orivon-mark-change says warned exactly when that element wears the "!", and carries no warned field otherwise (${JSON.stringify([...lateEvents])}, ${JSON.stringify(lateFaces.filter((found) => found.id.startsWith('late-')).map((found) => [found.id, found.warned]))})`,
          JSON.stringify(lateEvents.get('late-warned')) === JSON.stringify({ graded: 'web25', level: 3, provider: PROVIDER_NAME, warned: true }) && byId(lateFaces, 'late-warned')?.warned === true &&
          JSON.stringify(lateEvents.get('late-clean')) === JSON.stringify({ graded: 'web25', level: 3, provider: PROVIDER_NAME }) && byId(lateFaces, 'late-clean')?.warned === false &&
          JSON.stringify(lateEvents.get('late-unjudged')) === JSON.stringify({ graded: 'unscored' }) && byId(lateFaces, 'late-unjudged')?.warned === false)
        check(`[app:mark-result-says-when-a-provider-warns] a Web? element that wears the "!" fires the event every Web? fires, with no warned (${JSON.stringify(lateEvents.get('late-unscored-warned'))}, ${String(byId(lateFaces, 'late-unscored-warned')?.warned)})`,
          JSON.stringify(lateEvents.get('late-unscored-warned')) === JSON.stringify({ graded: 'unscored' }) && byId(lateFaces, 'late-unscored-warned')?.warned === true)
        await view.evaluate((added: ReadonlyArray<readonly [string, string]>) => { for (const [name] of added) document.getElementById(name)?.remove() }, late)

        // A script's click reaches nothing of the browser's; the person's press opens the card.
        await view.evaluate(() => {
          const host = document.getElementById('web3') as HTMLElement
          for (const target of [host, host.firstElementChild as HTMLElement]) {
            target.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }))
            target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true }))
            target.click()
          }
        })
        await delay(ABSENCE_SETTLE_MS)
        check('[app:mark-press-opens-the-browsers-card] a click and a key a page script sends open no card', !await popoverShown(app, CARD))

        await pressMark(view, 'web3')
        check('[app:mark-press-opens-the-browsers-card] the person\'s press on the mark opens the browser\'s card', await waitFor(async () => await popoverShown(app, CARD), 10_000))
        const judgedText = await cardText(app, `${PROVIDER_NAME} judged this Level 4`)
        check(`[app:mark-press-opens-the-browsers-card] it names the subject as written, the provider and the placing page (${judgedText.replaceAll('\n', ' | ')})`,
          judgedText.includes(L4) && judgedText.includes(`${PROVIDER_NAME} judged this Level 4`) && judgedText.includes(granted.origin))
        await app.windows().find((page) => page.url().includes(CARD))?.keyboard.press('Escape').catch(() => undefined)
        check('[app:mark-press-opens-the-browsers-card] Escape closes it', await waitFor(async () => !await popoverShown(app, CARD), 5_000))

        await delay(PRESS_GAP_MS + 200)
        await pressMark(view, 'unjudged')
        await waitFor(async () => await popoverShown(app, CARD), 10_000)
        const neutralText = await cardText(app, 'No Web3 Score provider has judged this subject')
        check(`[app:mark-press-opens-the-browsers-card] a gray Web? mark opens a card too, which says no provider judged it (${neutralText.replaceAll('\n', ' | ')})`, neutralText.includes('No Web3 Score provider has judged this subject'))
        await app.windows().find((page) => page.url().includes(CARD))?.keyboard.press('Escape').catch(() => undefined)
        await waitFor(async () => !await popoverShown(app, CARD), 5_000)

        // The keyboard presses a button makes into a click: Enter and Space, from the field's own focus order.
        for (const key of ['Enter', 'Space']) {
          await delay(PRESS_GAP_MS + 200)
          await view.mouse.click(2, 2)
          await view.keyboard.press('Tab')
          await view.keyboard.press(key)
          check(`[app:mark-press-opens-the-browsers-card] ${key} on the focused mark opens the card`, await waitFor(async () => await popoverShown(app, CARD), 10_000))
          await app.windows().find((page) => page.url().includes(CARD))?.keyboard.press('Escape').catch(() => undefined)
          await waitFor(async () => !await popoverShown(app, CARD), 5_000)
        }

        // "Show this page's marks" on the Web3 Score card pulses the real ones.
        await chrome.click('#web3-mark')
        const scoreCard = (): Page | undefined => app.windows().find((page) => page.url().includes('overlay=web3-score'))
        check('[app:mark-press-opens-the-browsers-card] the Web3 Score card offers "Show this page\'s marks" for a page that has marks', await waitFor(async () => (await scoreCard()?.locator('.ws-pulse').count().catch(() => 0) ?? 0) > 0, 10_000))
        await scoreCard()?.locator('.ws-pulse').click()
        const pulsed = await facesWhen(view, (found) => byId(found, 'web3')?.pulsing === true, 5_000)
        check(`[app:mark-press-opens-the-browsers-card] and pressing it makes the real marks pulse (${String(byId(pulsed, 'web3')?.pulsing)})`, byId(pulsed, 'web3')?.pulsing === true)
        await scoreCard()?.keyboard.press('Escape').catch(() => undefined)
        await waitFor(async () => !await popoverShown(app, 'overlay=web3-score'), 5_000)

        // A subject past the bound is drawn Web?, and a repeated subject costs nothing.
        const manyView = await visit(app, chrome, `${granted.origin}/many`)
        const many = await facesWhen(manyView, (found) => found.length === 67 && found.every((face) => face.drawn))
        check(`[app:mark-element-is-bounded] the 65th distinct subject is drawn Web? though the provider judged it (${byId(many, 'past')?.mark})`, byId(many, 'past')?.mark === 'Web?')
        check(`[app:mark-element-is-bounded] and a repeat of a subject already resolved is drawn like the first (${byId(many, 'again')?.mark} / ${byId(many, 'n0')?.mark})`, byId(many, 'again')?.mark === byId(many, 'n0')?.mark)
        check('[app:mark-element-is-bounded] none of the over-bound subjects fired a result a page holding the grant reads as judged', !(await eventsOf(manyView)).some((event) => event.id === 'past' && event.detail.graded !== 'unscored'))
        // The elements past the bound are answered before the page's own script listens, so the event is read on one placed after that.
        await manyView.evaluate((subject: string) => {
          const host = document.createElement('orivon-mark')
          host.id = 'late-past'
          host.setAttribute('of', subject)
          document.body.append(host)
        }, WARNED)
        const latePast = await facesWhen(manyView, (found) => (byId(found, 'late-past')?.mark ?? null) !== null, 20_000)
        await waitFor(async () => (await eventsOf(manyView)).some((event) => event.id === 'late-past'), 10_000)
        const pastEvents = (await eventsOf(manyView)).filter((event) => event.id === 'late-past')
        check(`[app:mark-result-says-when-a-provider-warns] a subject a provider warns about but that is past the bound wears no "!" and its result carries no warned (${String(byId(many, 'past-warned')?.warned)}, ${String(byId(latePast, 'late-past')?.warned)}, ${JSON.stringify(pastEvents.map((event) => event.detail))})`,
          byId(many, 'past-warned')?.mark === 'Web?' && byId(many, 'past-warned')?.warned === false && byId(latePast, 'late-past')?.warned === false &&
          pastEvents.length > 0 && pastEvents.every((event) => JSON.stringify(event.detail) === JSON.stringify({ graded: 'unscored' })))
        const readPast = await pageCall(granted, manyView, async (subject: string) => await (window as unknown as { orivon: { trust: { mark: (of: string) => Promise<unknown> } } }).orivon.trust.mark(subject), WARNED)
        check(`[app:mark-result-says-when-a-provider-warns] while orivon.trust.mark, which has no per-document cap, reads warned for that same subject (${JSON.stringify(readPast)})`,
          JSON.stringify(readPast) === JSON.stringify({ graded: 'web25', level: 3, provider: PROVIDER_NAME, warned: true }))

        // A page that gets in the way.
        const hostileView = await visit(app, chrome, `${granted.origin}/hostile`)
        const hostile = await facesWhen(hostileView, (found) => byId(found, 'first')?.mark === 'Web3' && byId(found, 'declared')?.mark === 'Web2' && byId(found, 'emptied')?.mark === 'Web2.5')
        const leaked = await hostileView.evaluate(() => ({ viaInternals: (document.getElementById('first') as unknown as { internals: ElementInternals }).internals.shadowRoot, root: (document.getElementById('first') as HTMLElement).shadowRoot }))
        check(`[app:mark-element-draws-what-the-providers-judged] a page that defined the element first still reads no root of the drawing, and the element is drawn (${byId(hostile, 'first')?.mark})`,
          leaked.viaInternals === null && leaked.root === null && byId(hostile, 'first')?.mark === 'Web3')
        const declared = await hostileView.evaluate(() => {
          const host = document.getElementById('declared') as HTMLElement & { getHTML: (options: { serializableShadowRoots: boolean }) => string }
          return { html: host.getHTML({ serializableShadowRoots: true }), inner: host.innerHTML, root: host.shadowRoot }
        })
        check(`[app:mark-element-draws-what-the-providers-judged] an element with a closed root the page declared is drawn too, and serialising it hands the page nothing of the drawing (${JSON.stringify(declared.html)})`,
          byId(hostile, 'declared')?.mark === 'Web2' && declared.root === null && declared.html.includes('page-own-root') && !/Web2|data-mark|aria-label|button|<style/.test(declared.html + declared.inner))
        await hostileView.evaluate(() => { (document.getElementById('emptied') as HTMLElement).innerHTML = '' })
        const redrawn = await facesWhen(hostileView, (found) => byId(found, 'emptied')?.drawn === true && byId(found, 'emptied')?.mark === 'Web2.5')
        check(`[app:mark-element-draws-what-the-providers-judged] a page that empties the element has the mark drawn again (${byId(redrawn, 'emptied')?.mark})`, byId(redrawn, 'emptied')?.mark === 'Web2.5')
        const inner = hostileView.frames().find((frame) => frame.url().endsWith('/inner'))
        await delay(ABSENCE_SETTLE_MS)
        const innerLeft = inner === undefined ? 'no frame' : await inner.evaluate(() => (document.getElementById('inside') as HTMLElement).children.length)
        check(`[app:mark-element-is-bounded] an element in a frame inside the page is left as written (${String(innerLeft)} children)`, innerLeft === 0)

        // An element taken out, given another subject after the watcher let it go, and put back shows one drawing: the new subject's.
        await hostileView.evaluate(() => {
          const host = document.getElementById('emptied') as HTMLElement
          ;(window as unknown as { __out: HTMLElement }).__out = host
          host.remove()
        })
        await delay(700)
        await hostileView.evaluate((subject: string) => {
          const host = (window as unknown as { __out: HTMLElement }).__out
          host.setAttribute('of', subject)
          document.body.prepend(host)
        }, L1)
        const reused = await facesWhen(hostileView, (found) => byId(found, 'emptied')?.mark === 'Web2' && byId(found, 'emptied')?.spans === 1)
        check(`[app:mark-element-draws-what-the-providers-judged] an element removed, renamed and put back has one drawing, of its new subject (${byId(reused, 'emptied')?.spans} drawings, ${byId(reused, 'emptied')?.mark})`,
          byId(reused, 'emptied')?.spans === 1 && byId(reused, 'emptied')?.mark === 'Web2')

        // A page styles the element out of sight in a sheet and inline, both !important: the browser's sheet keeps the drawing as it is.
        const guardView = await visit(app, chrome, `${granted.origin}/guard`)
        await facesWhen(guardView, (found) => byId(found, 'guarded')?.mark === 'Web3')
        const guarded = await guardView.evaluate(() => {
          const style = getComputedStyle(document.getElementById('guarded') as HTMLElement)
          return { opacity: style.opacity, filter: style.filter, transform: style.transform, visibility: style.visibility }
        })
        check(`[app:mark-element-draws-what-the-providers-judged] the host keeps opacity 1, no filter, no transform and is visible against a page's !important rules and inline style (${JSON.stringify(guarded)})`,
          guarded.opacity === '1' && guarded.filter === 'none' && guarded.transform === 'none' && guarded.visibility === 'visible')

        // A page dresses its text against the mark: none of it reaches what the mark reads as.
        const trickView = await visit(app, chrome, `${granted.origin}/tricks`)
        const faces3 = await facesWhen(trickView, (found) => byId(found, 'tricked')?.mark === 'Web3' && byId(found, 'fonted')?.mark === 'Web2.5')
        const loaded = await trickView.evaluate(async () => (await document.fonts.load('20px Evil', 'Web3')).length)
        const control = await fontsOf(trickView, 'control', 'element')
        check(`[app:mark-element-draws-what-the-providers-judged] the page's font loads and draws the page's own text, so the tricks below are in force (${String(loaded)} face, ${JSON.stringify(control)})`, loaded === 1 && control.some((font) => font.custom))
        const dressed = await trickView.evaluate(() => {
          const read = (el: Element): TextReading => {
            const style = getComputedStyle(el)
            return {
              family: style.fontFamily, fill: style.getPropertyValue('-webkit-text-fill-color'), color: style.color, transform: style.textTransform, features: style.fontFeatureSettings,
              spacing: style.letterSpacing, words: style.wordSpacing, security: style.getPropertyValue('-webkit-text-security'), stroke: style.getPropertyValue('-webkit-text-stroke-width'),
              shadow: style.textShadow, indent: style.textIndent, direction: style.direction, bidi: style.unicodeBidi, variant: style.fontVariant
            }
          }
          const host = document.getElementById('tricked') as HTMLElement
          return { element: read(host), span: read(host.firstElementChild as Element) }
        })
        check(`[app:mark-element-draws-what-the-providers-judged] the page's text rules do reach its element (${JSON.stringify(dressed.element)})`,
          dressed.element.family.startsWith('Evil') && dressed.element.transform === 'uppercase' && dressed.element.spacing === '9px' && dressed.element.features !== 'normal' && dressed.element.direction === 'rtl')
        check(`[app:mark-element-draws-what-the-providers-judged] the span the browser drew has the browser's own font, text fill, case, features and spacing, whatever the page set (${JSON.stringify(dressed.span)})`,
          dressed.span.family === 'system-ui, sans-serif' && dressed.span.fill === dressed.span.color && dressed.span.transform === 'none' && dressed.span.features === 'normal' && dressed.span.spacing === 'normal' &&
          dressed.span.words === '0px' && dressed.span.security === 'none' && dressed.span.stroke === '0px' && dressed.span.shadow === 'none' && dressed.span.indent === '0px' && dressed.span.direction === 'ltr' && dressed.span.bidi === 'normal' && dressed.span.variant === 'normal')
        const fonts = await fontsOf(trickView, 'fonted', 'button')
        check(`[app:mark-element-draws-what-the-providers-judged] and the engine draws the label with no font of the page's, though the page's @font-face redefines the label's letters and digits (${JSON.stringify(fonts)})`,
          fonts.length > 0 && fonts.every((font) => !font.custom) && byId(faces3, 'fonted')?.text === 'Web2.5' && byId(faces3, 'tricked')?.text === 'Web3')

        // A page that shrinks the element to its content, or to nothing, reads its size: a provider's warning is not in it.
        const fitView = await visit(app, chrome, `${granted.origin}/fit`)
        await facesWhen(fitView, (found) => byId(found, 'fit-plain')?.mark === 'Web2.5' && byId(found, 'fit-warned')?.warned === true)
        const boxes = await fitView.evaluate(() => {
          const sizes: Record<string, number[][]> = {}
          for (const width of ['max-content', 'min-content', 'fit-content', '1px']) {
            ;(document.getElementById('size') as HTMLElement).textContent = `orivon-mark{width:${width}!important}`
            sizes[width] = ['fit-plain', 'fit-warned'].map((name) => {
              const host = document.getElementById(name) as HTMLElement
              const span = host.firstElementChild as HTMLElement
              return [host.getBoundingClientRect().width, host.getBoundingClientRect().height, span.getBoundingClientRect().width, host.scrollWidth, span.scrollWidth]
            })
          }
          return sizes
        })
        const same = Object.entries(boxes).every(([, [plain, warned]]) => JSON.stringify(plain) === JSON.stringify(warned))
        const natural = boxes['max-content']?.[0]?.[0] ?? 0
        check(`[app:mark-element-draws-what-the-providers-judged] a mark a provider warns about has the box of one it does not, as wide as its content, as narrow as the page makes it, and as wide scrolled (${JSON.stringify(boxes)})`,
          same && natural > 20 && natural < 190)

        // The label is real text a page can find; the "!" is generated content and matches nothing.
        const found = await fitView.evaluate(() => {
          const find = (window as unknown as { find: (text: string) => boolean }).find.bind(window)
          return [find('Web2.5'), (getSelection()?.removeAllRanges(), find('!'))]
        })
        check('[app:mark-element-draws-what-the-providers-judged] window.find reaches the drawn label and never matches the warning "!" (' + JSON.stringify(found) + ')',
          found[0] === true && found[1] === false)

        // A page that swallows every click and key before the mark hears it: no card opens, the mark stays, and the next page's press still works.
        const swallowView = await visit(app, chrome, `${granted.origin}/swallow`)
        await facesWhen(swallowView, (found) => byId(found, 'swallowed')?.mark === 'Web3')
        await delay(PRESS_GAP_MS + 200)
        await pressMark(swallowView, 'swallowed')
        await delay(ABSENCE_SETTLE_MS)
        const swallowed = await swallowView.evaluate(() => (window as unknown as { __swallowed: string[] }).__swallowed)
        check(`[app:mark-press-opens-the-browsers-card] a page that swallows the person's click before the mark hears it opens no card (${swallowed.join(',')})`, swallowed.includes('click:true') && !await popoverShown(app, CARD))
        const swallowedFaces = await facesWhen(swallowView, (found) => byId(found, 'swallowed')?.drawn === true)
        check(`[app:mark-press-opens-the-browsers-card] and the mark is still drawn (${byId(swallowedFaces, 'swallowed')?.mark})`, byId(swallowedFaces, 'swallowed')?.mark === 'Web3')
        const againView = await visit(app, chrome, `${granted.origin}/`)
        await facesWhen(againView, (found) => byId(found, 'web3')?.mark === 'Web3')
        await delay(PRESS_GAP_MS + 200)
        await pressMark(againView, 'web3')
        check('[app:mark-press-opens-the-browsers-card] the next page\'s press opens the card as before', await waitFor(async () => await popoverShown(app, CARD), 10_000))
        await app.windows().find((page) => page.url().includes(CARD))?.keyboard.press('Escape').catch(() => undefined)
        await waitFor(async () => !await popoverShown(app, CARD), 5_000)

        // An ordinary page with no registration at all has no grant, and gets the same neutral mark.
        const plainView = await visit(app, chrome, `${plain.origin}/`)
        const plainFaces = await facesWhen(plainView, settled)
        check(`[app:mark-element-needs-the-trust-grant] a page that is no app and holds no grant is drawn Web? too (${JSON.stringify(plainFaces.map((found) => found.mark))})`, plainFaces.length === 8 && plainFaces.every((found) => found.mark === 'Web?'))
        check(`[app:mark-result-says-when-a-provider-warns] and wears no "!" (${JSON.stringify(plainFaces.map((found) => found.warned))})`, plainFaces.every((found) => !found.warned))
      } finally {
        await closeElectron(app)
      }
    })
  } finally {
    await new Promise<void>((resolve) => { provider.server.close(() => { resolve() }) })
    for (const server of [granted, denied, plain]) await server.close()
    await gateway.close()
  }
}, TEST_TIMEOUT_MS)
