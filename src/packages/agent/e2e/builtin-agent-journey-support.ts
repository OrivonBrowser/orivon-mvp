// What the specs of a site described to the built-in agent and published share: a launch whose fixtures stand in for everything the agent's calls
// reach (the IPFS node and a peer behind it, the Swarm node, a chain that holds the person's name), the scripts that take a site from a template to a
// built folder, the folder as the content id it must come to, and a responder that answers whatever the browser puts in front of the person, in the order
// it does, and records each as the person read it.
import type { ElectronApplication, Page } from 'playwright'
import { bytesToHex } from 'viem'
import { TEMPLATES } from '../integration/build/templates.js'
import { FAKE_SECRETS } from '../../../main/publish-scan/tests/fixtures.test-helpers.js'
import { writeContenthash } from '../../../standards/record-writing.js'
import { carOfDag } from '../../ipfs/library/tests/car.test-helpers.js'
import { buildDag } from '../../ipfs/library/tests/dag.test-helpers.js'
import { PHRASE } from '../../../wallet/btc/tests/psbt-fixtures.js'
import { createFixtureNetwork, startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { scriptedModelBundle } from '../../../../test/apps/integrations/scripted-model/site.mjs'
import { confirmGone, pressConfirm, pressReject, readConfirm, waitConfirm } from '../../../../test/support/confirm-support.js'
import type { ConfirmText } from '../../../../test/support/confirm-support.js'
import { RESOLVER, startEnsChain } from '../../../../test/support/ens-chain-fixture.js'
import type { RunningEnsChain } from '../../../../test/support/ens-chain-fixture.js'
import { questionGone, pressLabelled, readQuestion, waitQuestion } from '../../../../test/support/question-support.js'
import type { QuestionText } from '../../../../test/support/question-support.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { say } from './builtin-agent-support.js'
import { profileOf, startRig } from '../../../../test/web3/app-update-support.js'
import { withDeclaredTree } from '../../../../test/web3/first-visit-support.js'
import { nodePageRuns, setNodeSetting } from '../../../../test/web3/ipfs-node-page-support.js'
import { launchModels, modelWhen } from '../../../../test/integrations/model-support.js'
import type { LaunchOptions, ModelRun } from '../../../../test/integrations/model-support.js'
import { ROOMY, startSwarmPage } from '../../../../test/integrations/swarm-publish-support.js'
import type { PublishNode } from '../../../../test/integrations/swarm-publish-support.js'
import { cardsOf, finalStep, queueScripts } from './builtin-agent-task-support.js'
import type { Card, Script } from './builtin-agent-task-support.js'
import { callStep, newCard } from './builtin-agent-codes-support.js'

export const FOLDER = 'garden'
export const NAME = 'site.eth'
export const RELAY = '/ip4/93.184.216.34/tcp/4821/p2p/12D3KooWT1YgJCM1X5ddHQBWwPU3uv51jpH4QBMkgzzgjxDy9xja'
/** The address the test wallet signs from, and the folder the name pointed at before the agent changed it. */
export const PERSON = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
const BEFORE = writeContenthash('ipfs://QmRAQB6YaCyidP37UdDnjFY5vQuiBrcqdyoW1CuDgwxkD4', ['ipfs', 'bzz'])
if (!BEFORE.ok) throw new Error('the name\'s old address is not one')
export const BEFORE_ADDRESS = BEFORE.address
export const BEFORE_HEX = bytesToHex(BEFORE.bytes)

export const PAGE = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Garden notes</title><link rel="stylesheet" href="style.css"></head><body><h1>Garden notes</h1><p>Tomatoes in May, beans in June.</p></body></html>\n'
/** A third file the visual spec has the model write into the site, holding a made-up token, so the folder it keeps has the three files its recorded states show. */
export const CONFIG_PATH = 'app-config.js'
export const CONFIG = `export const token = "${FAKE_SECRETS['github'] ?? ''}"\n`
const STATIC = TEMPLATES.find((template) => template.id === 'static')
export const STYLE = STATIC?.files.find((file) => file.path === 'style.css')?.text ?? ''

/** What a static site's build leaves in `dist/` when the model has written the page (and, if given, more files beside it). */
export const builtFiles = (extra: Record<string, string> = {}): Record<string, string> => ({ 'index.html': PAGE, 'style.css': STYLE, ...extra })

export interface Kept {
  readonly cid: string
  readonly car: Uint8Array
}

/** The folder as a CAR and the content id it comes to, worked out from the files the build leaves. */
export async function keptAs (files: Record<string, string>): Promise<Kept> {
  const dag = await buildDag(files)
  return { cid: dag.root.toString(), car: carOfDag(dag) }
}

export const shortOf = (cid: string): string => `${cid.slice(0, 8)}...${cid.slice(-6)}`

export interface Journey {
  readonly run: ModelRun
  /** The IPFS node of the shell: it keeps what the agent imports, announces to the relay and takes names. */
  readonly node: Awaited<ReturnType<typeof startFixtureGateway>>
  /** A node behind the relay, which holds a folder only once the shell announced it. */
  readonly peer: Awaited<ReturnType<typeof startFixtureGateway>>
  readonly swarm: PublishNode
  readonly chain: RunningEnsChain
  readonly close: () => Promise<void>
}

/** The shell with the scripted models and fixtures for IPFS, a peer, the Swarm node's page over a stand-in node and a chain that holds the person's name, and a relay set in Settings. */
export async function launchJourney (options: Pick<LaunchOptions, 'scheme' | 'args'> = {}): Promise<Journey> {
  const tree = await withDeclaredTree(scriptedModelBundle())
  const network = createFixtureNetwork()
  const node = await startFixtureGateway({ v1: tree }, { features: 'add,pin,car,provide,ipns', network })
  const peer = await startFixtureGateway({}, { network })
  const swarmPage = await startSwarmPage()
  const swarm = swarmPage.node
  swarm.batches = [ROOMY]
  const chain = await startEnsChain({ [NAME]: { owner: PERSON, resolver: RESOLVER, contenthash: BEFORE_HEX as `0x${string}` } })
  let run: ModelRun | undefined
  const closeAll = async (): Promise<void> => { await Promise.all([node.close(), peer.close(), swarmPage.close(), chain.close()]).catch(() => {}) }
  try {
    const rig = await startRig({ v1: tree }, {})
    run = await launchModels({
      rig,
      ...options,
      env: {
        ORIVON_TEST_IPFS_NODE: node.url,
        ORIVON_TEST_IPFS_NODE_RETRY_WAIT_MS: '500',
        ORIVON_TEST_ETH_RPC: chain.url,
        ORIVON_TEST_WALLET_MNEMONIC: PHRASE,
        ORIVON_TEST_PASSWORD_KEYRING: '1',
        ...swarmPage.env
      }
    })
    // The relay is set where the person sets it: on the node's page, which keeps it and answers the publish group from it.
    if (!await nodePageRuns(run.app)) throw new Error('the IPFS node\'s page did not start')
    if (!await setNodeSetting(run.app, 'relay', RELAY)) throw new Error('the IPFS node\'s page did not take the relay')
  } catch (error) {
    await run?.close().catch(() => {})
    await closeAll()
    throw error
  }
  const started = run
  return { run: started, node, peer, swarm, chain, close: async () => { await started.close().catch(() => {}); await closeAll() } }
}

/** Whether the peer, which is reached only through the relay, holds the root block of `cid`: it does once the shell has announced it. */
export async function peerHas (journey: Journey, cid: string): Promise<boolean> {
  return (await fetch(`${journey.peer.url}/ipfs/${cid}?format=raw`)).status === 200
}

/** The profile folder of the shell, for a spec that reads what the browser wrote. */
export const profileFolder = (journey: Journey): string => profileOf(journey.run.app)

const step = (text: string, id: string, name: string, args: Record<string, unknown>): Script => callStep(id, name, args, text)

/** Starts the static site, writes its page (and `extra` files beside it), builds it, reads the built page back, and says it is built. */
export function describedSite (extra: Record<string, string> = {}): Script[] {
  return [
    step('Starting the site.', 'n1', 'new_site', { template: 'static', folder: FOLDER }),
    step('Writing the page.', 'w1', 'write_file', { path: `${FOLDER}/index.html`, content: PAGE }),
    ...Object.entries(extra).map(([path, content], at) => step('Adding a file.', `w${String(at + 2)}`, 'write_file', { path: `${FOLDER}/${path}`, content })),
    step('Building it.', 'b1', 'build', { folder: FOLDER }),
    step('Reading the built page.', 'r1', 'read_file', { path: `${FOLDER}/dist/index.html` }),
    finalStep('The site is built in garden/dist.')
  ]
}

/** The call that keeps the built folder in the IPFS node unannounced: the agent's own tool makes the CAR in its page and sends it in the three calls a plan names, so the model writes no byte of it. */
export const keepStep = (folder = `${FOLDER}/dist`): Script => step('Keeping the built site.', 'k1', 'keep_site', { folder })

export const STORE_WHY = 'Keep the built site on this computer, so you can look at it first.'
export const IPFS_WHY = 'Publish the site you looked at to IPFS.'
export const SWARM_WHY = 'Publish the same site to Swarm.'
export const NAME_WHY = 'Point your name at the site.'

/** A plan call for `steps` of `code`, each with the reason the person reads under it. */
export const planOf = (id: string, steps: ReadonlyArray<{ code: string, function: string, why: string }>): Script => step('Planning the steps.', id, 'plan', { steps })

/** The three calls that keep a folder, named as a plan lists them. */
export const KEEP_PLAN = ['importBegin', 'importChunk', 'importEnd'].map((fn) => ({ code: 'IPFS_0_2', function: fn, why: STORE_WHY }))

/** The plan that covers keeping the folder. */
export const storePlan = (): Script => step('Planning to keep the site.', 'p1', 'plan', {
  steps: [{ code: 'IPFS_0_2', function: 'importBegin', why: STORE_WHY }, { code: 'IPFS_0_2', function: 'importChunk', why: STORE_WHY }, { code: 'IPFS_0_2', function: 'importEnd', why: STORE_WHY }]
})

/** The calls that publish a folder to Swarm, named as a plan lists them. */
export const PUBLISH_PLAN = ['uploadBegin', 'uploadChunk', 'upload'].map((fn) => ({ code: 'SWARM_0_4', function: fn, why: SWARM_WHY }))

/** The call that publishes the built folder to Swarm: the agent's own tool makes the archive in its page and sends it, so the model writes no byte of it. */
export const publishStep = (folder = `${FOLDER}/dist`): Script => step('Uploading it to Swarm.', 's1', 'publish_folder', { folder })

/** The plan that covers publishing the folder and pointing the name at it. */
export const publishPlan = (): Script => step('Planning to publish the site.', 'p2', 'plan', {
  steps: [
    { code: 'IPFS_0_2', function: 'provide', why: IPFS_WHY },
    ...PUBLISH_PLAN,
    { code: 'NAMES_0_2', function: 'setRecord', why: NAME_WHY }
  ]
})

/** Keeps the built folder, opens its preview, and says where the person can look. `kept` is what the tests' own DAG helper works out for the files the build left. */
export const keepAndPreview = (kept: Kept): Script[] => [
  storePlan(),
  keepStep(),
  step('Opening the preview.', 'v1', 'IPFS_0_2__previewOpen', { cid: kept.cid }),
  finalStep('The site is kept here and its preview is open.')
]

/** Announces the folder to IPFS, uploads it to Swarm and points the name at it. */
export const publishSteps = (kept: Kept): Script[] => [
  publishPlan(),
  step('Announcing it.', 'i1', 'IPFS_0_2__provide', { cid: kept.cid }),
  publishStep(),
  step('Pointing the name.', 'x1', 'NAMES_0_2__setRecord', { name: NAME, recordType: 'contenthash', value: `ipfs://${kept.cid}` }),
  finalStep('The site is published and the name points at it.')
]

/** What the browser put in front of the person, as they read it. */
export type Sheet =
  | { readonly kind: 'question', readonly page: Page, readonly said: QuestionText }
  | { readonly kind: 'confirm', readonly page: Page, readonly said: ConfirmText, readonly reason: string }

/** One line for the log: what kind of sheet it was and its words. */
export const describeSheet = (sheet: Sheet): string => sheet.kind === 'confirm'
  ? `confirm | ${sheet.said.headline} | ${sheet.said.asker} | ${[...sheet.said.shellRows, ...sheet.said.payloadRows].join('; ')}`
  : `question | ${sheet.said.title} | ${sheet.said.message} | ${sheet.said.facts.join('; ')} | ${sheet.said.buttons.join('/')}`

/** The reason the agent gave, as a confirmation sheet shows it apart from the browser's facts. The sheet's page is reused for the next one, so it is read while its sheet is up. */
const reasonShown = async (page: Page): Promise<string> =>
  await page.evaluate(() => (document.querySelector('.cs-agent-words')?.textContent ?? '').replace(/\s+/g, ' ').trim())

/** The question or confirmation sheet on screen now, as it reads, or undefined when none is up (or one is closing under the read). */
async function current (app: ElectronApplication): Promise<Sheet | undefined> {
  try {
    if (!(await confirmGone(app))) {
      const page = await waitConfirm(app, false, 3_000).catch(() => undefined)
      if (page !== undefined) return { kind: 'confirm', page, said: await readConfirm(page), reason: await reasonShown(page) }
    }
    if (!(await questionGone(app))) {
      const page = await waitQuestion(app, 3_000).catch(() => undefined)
      if (page !== undefined) return { kind: 'question', page, said: await readQuestion(page) }
    }
  } catch {
    return undefined
  }
  return undefined
}

/** The next question or confirmation sheet on screen, past its guard (the buttons no longer look asleep), and what it says. */
export async function nextSheet (app: ElectronApplication, timeoutMs = 60_000): Promise<Sheet> {
  let found: Sheet | undefined
  await waitFor(async () => {
    const seen = await current(app)
    if (seen === undefined) return false
    if (seen.kind === 'confirm') await seen.page.waitForSelector('.cs[data-phase]:not(.arming)', { timeout: 5_000 }).catch(() => undefined)
    else await seen.page.waitForSelector('.q:not(.arming)', { timeout: 5_000 }).catch(() => undefined)
    found = await current(app)
    return found !== undefined
  }, timeoutMs)
  if (found === undefined) throw new Error('no question or sheet came up')
  return found
}

/** Presses the button of a sheet: Confirm (or Reject) on a confirmation sheet, the button of that label on a question. */
export async function pressSheet (sheet: Sheet, label: string): Promise<void> {
  if (sheet.kind === 'confirm') {
    if (label === 'Reject') await pressReject(sheet.page)
    else await pressConfirm(sheet.page)
  } else {
    await pressLabelled(sheet.page, label)
  }
}

/** What the person is to find next, and what they press. */
export interface Press {
  readonly kind: Sheet['kind']
  readonly press: string
  /** Looked at while the sheet is up and before it is pressed: what has not happened yet. */
  readonly meanwhile?: (sheet: Sheet) => Promise<void> | void
}

/**
 * Takes the sheets as they come, one after another, and presses what `presses` says for each; a sheet of another kind than the one expected is an error
 * that names it. Each is read before it is pressed and given back in the order it came.
 */
export async function answerAll (app: ElectronApplication, presses: readonly Press[]): Promise<Sheet[]> {
  const seen: Sheet[] = []
  for (const [index, wanted] of presses.entries()) {
    const sheet = await nextSheet(app)
    if (sheet.kind !== wanted.kind) throw new Error(`sheet ${String(index + 1)} was to be a ${wanted.kind} and was ${describeSheet(sheet)}`)
    seen.push(sheet)
    const before = describeSheet(sheet)
    await wanted.meanwhile?.(sheet)
    await pressSheet(sheet, wanted.press)
    await waitFor(async () => { const now = await current(app); return now === undefined || describeSheet(now) !== before }, 15_000)
  }
  return seen
}

/** Each check is also printed as it is made, so a step that throws later still leaves the verdicts before it. */
export const printing = (record: (name: string, pass: boolean, detail?: string) => void) => (name: string, pass: boolean, detail?: string): void => {
  console.log(`${pass ? 'ok    ' : 'NOT OK'} ${name}`)
  record(name, pass, detail)
}

/** The bug report's preview, as text, once the report page is open. */
export async function reportPreview (app: ElectronApplication): Promise<string> {
  const report = app.windows().find((window) => window.url().startsWith('orivon://report') && !window.isClosed())
  return report === undefined ? '' : ((await report.locator('#report-preview').textContent()) ?? '')
}

/** Sends `prompt` with `scripts` queued, answers the sheets that come as `presses` says, and gives them with the card of the task once it is in `state`. */
export async function sendTask (journey: Journey, panel: Page, scripts: readonly Script[], prompt: string, presses: readonly Press[] = [], state = 'done'): Promise<{ sheets: Sheet[], card: Card | undefined }> {
  const { run } = journey
  await run.reset()
  await queueScripts(run, scripts)
  const before = (await cardsOf(panel)).length
  await say(panel, prompt)
  const sheets = await answerAll(run.app, presses)
  return { sheets, card: await newCard(panel, before, state, 90_000) }
}

/** The text of the last message the first scripted model was asked in its `number`th request of this task: what the agent's last tool returned, as the model read it. */
export async function lastRequestOf (journey: Journey, number: number): Promise<string> {
  return (await modelWhen(journey.run, 'a', (state) => state.requests.length >= number)).requests[number - 1]?.lastFull ?? ''
}
