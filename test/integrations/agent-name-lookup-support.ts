// What the spec of the agent's lookups of a name shares: the shell over the scripted models with an Ethereum node a person installed and put first,
// a page whose table of calls holds one name whose records are onchain and one whose records sit behind an offchain lookup, and the readers of what
// the node was asked and of what the report says.
import type { ElectronApplication, Page } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import type { NameLookups } from '../../src/main/diagnostics/name-lookup-hook.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { ethNodePageSiteFiles } from '../apps/integrations/node-pages/eth-site.mjs'
import { scriptedModelBundle } from '../apps/integrations/scripted-model/site.mjs'
import { waitFor } from '../support/smoke-helpers.mjs'
import { profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { reportedAgent } from './ai-agent-panel-support.js'
import { callTableFor, onchainCallsFor } from './ens-through-node-support.js'
import { launchModels, principalOf, seam } from './model-support.js'
import type { ModelRun } from './model-support.js'

/** A name whose records are onchain, and one the chain answers through a gateway its resolver names. The label of the second is what a model could put its data in. */
export const ONCHAIN = 'agent-notes.eth'
export const OFFCHAIN = 'swallowed-secret.attacker.eth'
/** What the label of the second name is, for a spec to look for in a report. */
export const OFFCHAIN_LABEL = 'swallowed-secret'

type NodeCall = { readonly data: string, readonly ccipRead: boolean }

/**
 * What the Ethereum node was asked. The node is the first of the person's order, so a name the browser reads for its own work while a spec runs (a pre-installed site it tries again some seconds
 * after the first pass) is read through it too: `calls` holds what it was asked for the two names, which the table holds whole (the resolver made it), and `others` what it was asked for any
 * other name, which the agent never asked and a spec never counts as the agent's.
 */
export interface NodeState { readonly calls: readonly NodeCall[], readonly others: readonly NodeCall[], readonly gateway: readonly string[], readonly blocks: readonly string[] }

export interface LookupRun {
  readonly run: ModelRun
  /** The contenthash both names hold, as the content id of a folder. */
  readonly root: string
  /** What the Ethereum node was asked, and which gateways it fetched from. */
  readonly nodeState: () => Promise<NodeState>
  /** Forgets what the scripted model recorded of its requests (the other models are not running). */
  readonly reset: () => Promise<void>
  readonly close: () => Promise<void>
}

/** Launches the shell over the scripted models, installs the Ethereum node page that answers the two names, puts it first among the providers of Ethereum, and starts it. */
export async function launchWithEthereumNode (): Promise<LookupRun> {
  // The names' contenthash is the root of a folder; the root depends on the files alone, so it is read from a gateway of its own first.
  const probe = await startFixtureGateway({ docs: { 'index.html': '<!doctype html><title>docs</title>' } })
  const root = probe.roots['docs'] ?? ''
  await probe.close()
  const offchain = await callTableFor(OFFCHAIN, root)
  const table = { head: offchain.head, gateways: offchain.gateways, calls: { ...offchain.calls, ...await onchainCallsFor(ONCHAIN, root) } }
  const rig = await startRig({ v1: await withDeclaredTree(scriptedModelBundle()), node: await withDeclaredTree(ethNodePageSiteFiles({ uses: [], table })) }, {})
  // `launchModels` closes the rig itself when the launch fails.
  const run = await launchModels({ rig })
  const close = async (): Promise<void> => { await run.close().catch(() => {}) }
  try {
    const origin = `https://${rig.gateway.roots['node'] ?? ''}.ipfs.orivon`
    const principal = integrationPrincipal(origin, 'node') ?? ''
    const installed = await seam<{ outcome: string }>(run.app, 'install', `${origin}/`, ['node'])
    if (installed.outcome !== 'installed') throw new Error(`the Ethereum node was not installed: ${JSON.stringify(installed)}`)
    const row = readInstalledEntries(profileOf(run.app)).find((entry) => entry.id === `${origin}#node`)
    const placed = await seam<{ ok: boolean, reason?: string }>(run.app, 'place', `${origin}#node`, row?.key ?? '', 0)
    if (!placed.ok) throw new Error(`the Ethereum node was not placed first: ${JSON.stringify(placed)}`)
    // At most four hosts are live at once and the oldest idle one sleeps for room, which would wipe what the node page recorded; the agent's host is the fourth
    // beside the model that answers and the node, so the two this spec never asks are ended.
    for (const id of ['b', 'asker'] as const) await seam(run.app, 'end', principalOf(id))
    const started = await seam<{ ok: boolean, reason?: string, detail?: string }>(run.app, 'start', principal)
    if (!started.ok) throw new Error(`the host of the Ethereum node did not start: ${JSON.stringify(started)}`)
    const nodeState = async (): Promise<NodeState> => {
      const state = await seam<{ calls: readonly NodeCall[], gateway: readonly string[], blocks: readonly string[] }>(run.app, 'call', principal, 'nodeState')
      return { ...state, calls: state.calls.filter((call) => call.data in table.calls), others: state.calls.filter((call) => !(call.data in table.calls)) }
    }
    const answering = await waitFor(async () => {
      try {
        await nodeState()
        await run.state('a')
        return true
      } catch {
        return false
      }
    }, 30_000)
    if (!answering) throw new Error('the hosts of the scripted model and of the Ethereum node did not answer')
    const reset = async (): Promise<void> => { await seam(run.app, 'call', principalOf('a'), 'resetNodeState') }
    return { run, root, nodeState, reset, close }
  } catch (error) {
    await close()
    throw error
  }
}

/** What the bug report states of the lookups of a name, and its preview as text; the page is opened or loaded again, so the reading is of this moment. */
export async function reportedLookups (app: ElectronApplication, chrome: Page): Promise<{ readonly lookups: NameLookups, readonly preview: string }> {
  await reportedAgent(app, chrome)
  const report = app.windows().find((window) => window.url().startsWith('orivon://report') && !window.isClosed())
  const preview = report === undefined ? '' : ((await report.locator('#report-preview').textContent()) ?? '')
  const lookups = (JSON.parse(preview) as { diagnostics?: { browser?: { nameLookups?: NameLookups } } }).diagnostics?.browser?.nameLookups
  if (lookups === undefined) throw new Error('the report states no lookups of names')
  return { lookups, preview }
}
