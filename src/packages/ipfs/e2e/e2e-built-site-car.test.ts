// The archive `orivon-sdk pack` wrote for a site, opened in the real shell the way a visitor reaches a published site: its CID at `ipfs://`, the browser fetching the blocks,
// the real install question, and the hash and the content address the browser then records. e2e-built-site-folder.test.ts opens the folder `build` wrote; this proves the
// one thing a developer hands out, the archive, and that the folder's bundle hash and the address `pack` printed are what the browser finds in it.
//
// The archive is given to the fixture gateway through its CAR route (test/apps/ipfs-gateway/), and the shell is launched with that gateway as its only source of IPFS
// content, so nothing leaves this computer. Five parts, each a phase of its own:
//   1. The archive is the folder: the archive's only root is the CID `pack` printed, the gateway holds every block the root reaches (each one its CID), and the root
//      holds the manifest and each page of the expectation.
//   2. Opened the way a visitor does: `ipfs://<cid>` typed into the bar, the real question names the site as its manifest does, answered with its accepting button, the tab
//      becomes a registered site, every page shows its title and full marker at its own address under `ipfs://<cid>/`, the console holds no policy violation and one
//      granted call of the manifest's capability answers.
//   3. What the browser recorded: the pin record the profile holds carries the bundle hash `build` printed and names the CID, as arrived by `ipfs`.
//   4. The visitor page of a built site (`orivon-gate/`, when the archive holds one) keeps out of the way: its files answer, every page carries its two tags, nothing shows.
//   5. CONTROL: a gateway that holds an archive of another root does not answer the CID of the expectation as the site. Without it a spec that read nothing would pass.
//
// Opt-in, since its inputs are made outside this repository: it runs only when all three are set, and is reported as skipped, with the reason in its name, otherwise.
//   ORIVON_BUILT_SITE_CAR        the archive `pack` wrote (`<project>/out/<id>-<version>.car`)
//   ORIVON_BUILT_SITE_CAR_OTHER  an archive of the same project with a byte of a page changed, so its root is another CID: what the control's gateway holds
//   ORIVON_BUILT_SITE_EXPECT     a JSON file { "bundleHash": "sha256:...", "cid": "<the CID pack printed>", "pages": [{ "path": "/", "title": "...", "marker": "..." }, ...] }
//                                written from what `build` and `pack` printed
//
//   node scripts/build/build-e2e.mjs && ORIVON_BUILT_SITE_CAR=<file> ORIVON_BUILT_SITE_CAR_OTHER=<file> ORIVON_BUILT_SITE_EXPECT=<file> node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-built-site-car.test.ts
import { readFileSync } from 'node:fs'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { clickAddressBarRetrying, closeElectronApp, runPhase } from '../../../../test/support/e2e-helpers.js'
import { activeTabInfo, waitForTab } from '../../../../test/support/smoke-helpers.mjs'
import { answerAccepting, noNativeDialogs, questionGone, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { startNamedGateway } from '../../../../test/support/ipfs-gateway-names.js'
import { GATE_FILES, GATE_FOLDER, GATE_TRACES, FS_CALL, callOnSite, consoleOf, evaluateAt, fileOfPage, gateTagsOf, readPage, setPhase, startConsoleCapture, viewOfPage, violationsIn, waitForPage, whereRead } from '../../../../test/app-loading/built-site-support.js'
import type { SiteServer } from '../../../../test/app-loading/built-site-support.js'
import { addressOfCid, carExpectationAt, importArchive, launchOverGateway, originOfCid, readFromArchive, recordedPin, walkThroughGateway } from '../../../../test/app-loading/built-site-car-support.js'
import type { CarExpectation, Walked } from '../../../../test/app-loading/built-site-car-support.js'

const CAR = process.env['ORIVON_BUILT_SITE_CAR'] ?? ''
const OTHER = process.env['ORIVON_BUILT_SITE_CAR_OTHER'] ?? ''
const EXPECT = process.env['ORIVON_BUILT_SITE_EXPECT'] ?? ''
const NOT_RUN = CAR === '' || OTHER === '' || EXPECT === ''
  ? 'set ORIVON_BUILT_SITE_CAR to the archive orivon-sdk pack wrote, ORIVON_BUILT_SITE_CAR_OTHER to an archive of the same project with another root, and ORIVON_BUILT_SITE_EXPECT to the JSON of what build and pack printed'
  : undefined

afterAll(async () => {
  if (NOT_RUN === undefined) expect(await assertNoElectronSurvivors()).toEqual([])
})

const TEST_TIMEOUT_MS = 600_000
const PAGE_WAIT_MS = 30_000
/** How long the shell may take to give up on an address nothing answers. */
const CONTROL_WAIT_MS = 60_000
/** The title of the page the browser shows when it cannot get a site's content to check (src/protocols/verifier-host/serve/error-pages.ts). */
const ERROR_PAGE_TITLE = 'Cannot check this site right now'

type Check = (name: string, pass: boolean, detail?: string) => void
type Page = CarExpectation['pages'][number]
type Shell = Awaited<ReturnType<typeof launchOverGateway>>

const title = NOT_RUN === undefined
  ? 'opens the archive pack wrote at its ipfs:// address through a gateway, answers the real install question, records the build\'s bundle hash and the archive\'s CID, and answers no other root as the site'
  : `skipped: ${NOT_RUN}`
const test = NOT_RUN === undefined ? it : it.skip

test(title, async () => {
  const expected = carExpectationAt(EXPECT)
  const archive = readFileSync(CAR)
  const origin = originOfCid(expected.cid)
  const first = expected.pages[0] as Page
  const last = expected.pages[expected.pages.length - 1] as Page
  const stopped: string[] = []
  let manifest: { name?: unknown, capabilities?: Record<string, unknown> } = {}
  let walked: Walked | undefined

  /** A phase that fails is named and the next one still runs, so a run that fails on one thing says it fails on that and nothing else. */
  const phase = async (label: string, work: (check: Check) => Promise<void>): Promise<void> => {
    try {
      await runPhase(label, work)
    } catch (error) {
      stopped.push(label)
      console.error(`PHASE STOPPED: ${label}: ${error instanceof Error ? error.message.split('\n')[0] ?? '' : String(error)}`)
    }
  }

  const gateway = await startNamedGateway({}, { features: 'car' })
  const asked = { before: 0 }
  try {
    await phase('the archive is the folder', async (check) => {
      const taken = await importArchive(gateway.url, archive)
      check(`(a) the gateway's CAR route takes the archive whole: every block is its CID and the root reaches every block (status ${String(taken.status)}: ${taken.text.slice(0, 200)})`, taken.status === 200)
      check(`(b) the archive's only root is the CID pack printed (${String(taken.cid)}, pack printed ${expected.cid})`, taken.cid === expected.cid)
      walked = await walkThroughGateway(gateway.url, expected.cid)
      check(`(c) the gateway holds every block the root reaches, each one its CID (${String(walked.blocks.size)} held, ${String(taken.blocks)} in the archive; missing ${JSON.stringify(walked.missing)}, wrong ${JSON.stringify(walked.wrong)})`, walked.missing.length === 0 && walked.wrong.length === 0 && walked.blocks.size === taken.blocks)
      const held = new Map<string, Buffer | undefined>()
      for (const path of ['.well-known/orivon.json', ...expected.pages.map((page) => fileOfPage(page.path))]) held.set(path, await readFromArchive(walked.blocks, expected.cid, `/${path}`))
      check(`(d) the root holds the manifest and each page of the expectation (${JSON.stringify([...held].map(([path, bytes]) => `${path}: ${bytes === undefined ? 'absent' : `${String(bytes.length)} bytes`}`))})`, [...held.values()].every((bytes) => bytes !== undefined))
      const manifestBytes = held.get('.well-known/orivon.json')
      manifest = manifestBytes === undefined ? {} : JSON.parse(manifestBytes.toString('utf8')) as typeof manifest
      check(`(e) the manifest in the archive names the site and asks for the fs capability the call below makes (${JSON.stringify(manifest.name)}, ${JSON.stringify(Object.keys(manifest.capabilities ?? {}))})`, typeof manifest.name === 'string' && typeof manifest.capabilities?.['fs'] === 'object')
      asked.before = gateway.requests.length
    })

    /** A phase of the shell opening the site: it needs the archive on the gateway, and says so when it is not. */
    const opened = async (label: string, work: (check: Check) => Promise<void>): Promise<void> => {
      await phase(label, async (check) => {
        if (walked === undefined || walked.missing.length > 0) throw new Error('the archive is not on the gateway: there is nothing to open')
        await work(check)
      })
    }

    /** Types `typed` into the bar and reads the page the tab lands on once it shows `page`'s title and full marker (the last state read when it does not). */
    const openPage = async (shell: Shell, page: Page, typing = true): Promise<Awaited<ReturnType<typeof waitForPage>>> => {
      if (typing) await clickAddressBarRetrying(shell.chrome, addressOfCid(expected.cid, page.path))
      return await waitForPage(shell.app, `${origin}${page.path}`, (state) => state.routed && state.title === page.title && state.marker === page.marker, PAGE_WAIT_MS)
    }

    const shell = await launchOverGateway(gateway.url)
    try {
      await stubNativeDialogs(shell.app)
      await startConsoleCapture(shell.app)

      await opened('a packed site opened the way a visitor does', async (check) => {
        check('(a) the verifier host is listening', shell.listening)
        await setPhase(shell.app, 'visitor-asking')
        await clickAddressBarRetrying(shell.chrome, `ipfs://${expected.cid}`)
        const question = await answerAccepting(shell.app, PAGE_WAIT_MS * 2)
        await setPhase(shell.app, 'visitor-granted')
        check(`(b) the real install question appears for ipfs://${expected.cid} and names the site as its manifest does (${JSON.stringify(question)})`, typeof manifest.name === 'string' && question.origin === `ipfs://${expected.cid}` && question.detail.includes(`"${manifest.name}"`))
        const registered = await waitForPage(shell.app, `${origin}${first.path}`, (state) => state.routed, PAGE_WAIT_MS)
        check('(c) answering it turns the tab into a registered site: the routed fetch replaces the native one', registered?.routed === true)
        for (const page of expected.pages) {
          const state = await openPage(shell, page, page !== first)
          const where = await whereRead(shell.app, `${origin}${page.path}`, state !== undefined)
          const bar = (await activeTabInfo(shell.chrome) as { address?: string }).address
          check(`(d) ${page.path} is a registered site's page titled "${page.title}" and shown at ${addressOfCid(expected.cid, page.path)} (read ${JSON.stringify(state?.title)}, the bar reads ${JSON.stringify(bar)}${where})`, state?.routed === true && state.title === page.title && bar === addressOfCid(expected.cid, page.path))
          check(`(d) ${page.path} shows its full marker "${page.marker}": every script of the page ran (read ${JSON.stringify(state?.marker)}${where})`, state?.marker === page.marker)
        }
        const violations = violationsIn(await consoleOf(shell.app, origin))
        check(`(e) the console holds no policy violation (${JSON.stringify(violations)})`, violations.length === 0)
        const server: SiteServer = { origin, serves: 'given', setCallScript: () => { throw new Error('a site served from a gateway answers no script of this file: the call goes through callOnSite') }, close: async () => {} }
        let answered: unknown
        try {
          answered = await callOnSite(await viewOfPage(shell.app, shell.chrome, `${origin}${last.path}`), server, FS_CALL)
        } catch (error) {
          answered = `the call did not answer: ${error instanceof Error ? error.message : String(error)}`
        }
        check(`(f) one granted call of the manifest's capability answers: fs wrote a file and read it back (${JSON.stringify(answered)})`, answered === 'proof')
        check(`(g) the blocks came from the gateway the shell was given: it was asked for the root (${JSON.stringify(gateway.requests.slice(asked.before).filter((line) => line.startsWith(`/ipfs/${expected.cid}`)))})`, gateway.requests.slice(asked.before).some((line) => line.startsWith(`/ipfs/${expected.cid}?format=raw`)))
        check(`(h) no native message box was opened (${JSON.stringify(await noNativeDialogs(shell.app))})`, (await noNativeDialogs(shell.app)).length === 0)
      })

      await opened('what the browser recorded for the site', async (check) => {
        const pin = await recordedPin(shell.app, origin)
        check(`(a) the profile holds a pin record for ${origin} (${JSON.stringify(pin === null ? null : { version: pin.version, assets: pin.assets.length })})`, pin !== null)
        check(`(b) the bundle hash the browser recorded for the site is the one the build printed (recorded ${String(pin?.bundleHash)}, build ${expected.bundleHash})`, pin?.bundleHash === expected.bundleHash)
        check(`(c) the content address the browser recorded names the CID pack printed and says it is IPFS content (recorded ${JSON.stringify(pin?.content)}, pack printed ${expected.cid})`, pin?.content?.identity === `cid:${expected.cid}` && pin.content.type === 'ipfs')
      })

      await opened('the visitor page stays out of the way in Orivon', async (check) => {
        const core = walked === undefined ? undefined : await readFromArchive(walked.blocks, expected.cid, `/${GATE_FOLDER}/core.js`)
        if (core === undefined) {
          check(`the archive holds no ${GATE_FOLDER}/: this build places no visitor page, so there is none to keep out of the way`, true)
          return
        }
        for (const page of expected.pages) {
          const html = walked === undefined ? undefined : await readFromArchive(walked.blocks, expected.cid, `/${fileOfPage(page.path)}`)
          const tags = gateTagsOf(html?.toString('utf8') ?? '', page.path)
          check(`(a) ${page.path} carries the two tags of the gate, core.js first (${JSON.stringify(tags)})`, JSON.stringify(tags) === JSON.stringify([`/${GATE_FOLDER}/core.js`, `/${GATE_FOLDER}/gate.js`]))
        }
        for (const page of expected.pages) {
          const state = await openPage(shell, page)
          check(`(b) ${page.path} runs as a registered site (read ${JSON.stringify(state)})`, state?.routed === true && state.marker === page.marker)
          const traces = await evaluateAt<{ host: number, held: number }>(shell.app, `${origin}${page.path}`, GATE_TRACES)
          check(`(b) nothing of the visitor page shows on ${page.path} (read ${JSON.stringify(traces)})`, traces?.host === 0 && traces.held === 0)
        }
        for (const file of GATE_FILES) {
          const status = await evaluateAt<number>(shell.app, `${origin}${last.path}`, `fetch('/${GATE_FOLDER}/${file}').then((response) => response.status)`)
          check(`(c) /${GATE_FOLDER}/${file} answers 200 (read ${String(status)})`, status === 200)
        }
        const violations = violationsIn(await consoleOf(shell.app, origin))
        check(`(d) the console holds no policy violation (${JSON.stringify(violations)})`, violations.length === 0)
      })
    } finally {
      await closeElectronApp(shell.app)
    }

    await phase('CONTROL: a gateway that holds another root does not answer the CID of the expectation as the site', async (check) => {
      const other = await startNamedGateway({}, { features: 'car' })
      try {
        const taken = await importArchive(other.url, readFileSync(OTHER))
        check(`CONTROL: the gateway takes the other archive (status ${String(taken.status)}: ${taken.text.slice(0, 200)})`, taken.status === 200)
        check(`CONTROL: its root is another CID than the expectation's (${String(taken.cid)}, expectation ${expected.cid})`, taken.cid !== undefined && taken.cid !== expected.cid)
        const held = taken.cid === undefined ? undefined : await walkThroughGateway(other.url, taken.cid)
        check(`CONTROL: it holds every block of that archive (${String(held?.blocks.size)} held, ${String(taken.blocks)} in the archive)`, held !== undefined && held.missing.length === 0 && held.wrong.length === 0 && held.blocks.size === taken.blocks)
        const lacking = await fetch(`${other.url}/ipfs/${expected.cid}?format=raw`)
        check(`CONTROL: it holds no block of the expectation's root (status ${String(lacking.status)})`, lacking.status === 404)
        const before = other.requests.length
        const control = await launchOverGateway(other.url)
        try {
          await stubNativeDialogs(control.app)
          await startConsoleCapture(control.app)
          check('CONTROL: the verifier host is listening', control.listening)
          await clickAddressBarRetrying(control.chrome, `ipfs://${expected.cid}`)
          const shown = await waitForTab(control.chrome, { title: ERROR_PAGE_TITLE }, CONTROL_WAIT_MS)
          check(`CONTROL: the tab ends on the browser's error page "${ERROR_PAGE_TITLE}" at ${addressOfCid(expected.cid, '/')}, not on the site (the tab reads ${JSON.stringify(shown.info)})`, shown.ok && (shown.info as { address?: string } | undefined)?.address === addressOfCid(expected.cid, '/'))
          const read = await readPage(control.app, `${origin}${first.path}`).catch(() => undefined)
          check(`CONTROL: no page loaded from the site's address shows its title "${first.title}" (read ${JSON.stringify(read)})`, read?.title !== first.title)
          check(`CONTROL: no install question is asked for it (${String(await questionGone(control.app))})`, await questionGone(control.app))
          check(`CONTROL: the browser did ask the gateway for the root, and was told it is not there (${JSON.stringify(other.requests.slice(before).filter((line) => line.startsWith(`/ipfs/${expected.cid}`)))})`, other.requests.slice(before).some((line) => line.startsWith(`/ipfs/${expected.cid}`)))
          const pin = await recordedPin(control.app, origin)
          check(`CONTROL: nothing is pinned for ${origin} (${JSON.stringify(pin)})`, pin === null)
        } finally {
          await closeElectronApp(control.app)
        }
      } finally {
        await other.close()
      }
    })

    expect(stopped).toEqual([])
  } finally {
    await gateway.close()
  }
}, TEST_TIMEOUT_MS)
