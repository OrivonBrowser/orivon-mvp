// What the spec of an AI agent's reads through a Swarm node someone else made shares: the shell over the scripted models with that node installed and put
// ahead of the browser's own for the reads of SWARM_0_4, the files it holds, and what it was asked, in the order it was asked.
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { swarmNodePageSiteFiles } from '../apps/integrations/node-pages/swarm-site.mjs'
import { waitFor } from '../support/smoke-helpers.mjs'
import { profileOf } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { launchWithNode } from '../../src/packages/agent/e2e/builtin-agent-codes-support.js'
import type { CodesRun } from '../../src/packages/agent/e2e/builtin-agent-codes-support.js'
import { principalOf, seam } from './model-support.js'

/** What a read the node was given named: the function, the reference and the path (empty when none). */
export interface NodeAsk { readonly fn: string, readonly reference: string, readonly path: string }

export interface OtherNodeRun extends CodesRun {
  /** What the node someone else made was asked, in order. */
  readonly nodeAsked: () => Promise<readonly NodeAsk[]>
}

/** The shell with the scripted models and a node page that holds `files` (`<reference>/<path>` to its text), installed, put first for SWARM_0_4 and started. */
export async function launchWithOtherNode (files: Record<string, string>): Promise<OtherNodeRun> {
  const page = await withDeclaredTree(swarmNodePageSiteFiles({ files }))
  const launched = await launchWithNode({ sites: { other: page } })
  const { run } = launched
  const close = async (): Promise<void> => { await launched.close() }
  try {
    const origin = `https://${launched.node.roots['other'] ?? ''}.ipfs.orivon`
    const principal = integrationPrincipal(origin, 'node') ?? ''
    const installed = await seam<{ outcome: string }>(run.app, 'install', `${origin}/`, ['node'])
    if (installed.outcome !== 'installed') throw new Error(`the Swarm node was not installed: ${JSON.stringify(installed)}`)
    const row = readInstalledEntries(profileOf(run.app)).find((entry) => entry.id === `${origin}#node`)
    const placed = await seam<{ ok: boolean, reason?: string }>(run.app, 'place', `${origin}#node`, row?.key ?? '', 0)
    if (!placed.ok) throw new Error(`the Swarm node was not placed first: ${JSON.stringify(placed)}`)
    // At most four hosts are live at once and the oldest idle one sleeps for room, which would wipe what the node page recorded; the agent's host is the
    // fourth beside the two models and the node, so the asker, which this spec never uses, is ended.
    await seam(run.app, 'end', principalOf('asker'))
    const started = await seam<{ ok: boolean, reason?: string, detail?: string }>(run.app, 'start', principal)
    if (!started.ok) throw new Error(`the host of the Swarm node did not start: ${JSON.stringify(started)}`)
    const nodeAsked = async (): Promise<readonly NodeAsk[]> => (await seam<{ asked: NodeAsk[] }>(run.app, 'call', principal, 'nodeState')).asked
    const answering = await waitFor(async () => {
      try {
        await nodeAsked()
        await run.state('a')
        return true
      } catch {
        return false
      }
    }, 30_000)
    if (!answering) throw new Error('the hosts of the scripted model and of the Swarm node did not answer')
    return { ...launched, nodeAsked, close }
  } catch (error) {
    await close()
    throw error
  }
}
