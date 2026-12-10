// What the specs of the answer interface share: two sites that each offer the page node of test/apps/integrations/node-pages/eth/ (one says
// its balances are proven, the other does not), a launch that installs both, places them first in the person's order and starts their hosts,
// and the reads of what a node asked of the browser inside a call and what came back.
import type { ElectronApplication } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { closeElectron } from '../support/launch-electron.mjs'
import { devGrant, grantRequest, manifestOf } from '../support/web3sites-kept-support.js'
import { launchPhase, profileOf, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { ethNodePageSiteFiles, HISTORY_HASH, NODE_ADDRESSES, NODE_LIMIT_WORDS, NODE_REFUSAL_WORDS, NODE_TRANSACTIONS, NODE_UNSENT_WORDS, NODE_WRITE_WORDS } from '../apps/integrations/node-pages/eth-site.mjs'
import type { Routed } from '../../src/main/dev/dev-integration-calls.js'
import { ETH, seam } from './channel-support.js'

/** The words the nodes fail a reading with, when asked to say the site's `sentence`. */
export const SENTENCE = 'the explorer has not seen that block yet'
/** The words the nodes fail a reading with, when asked to say the other text of the page. */
export const OTHER_WORDS = 'the key of this node is under the mat'
/** The name the test site's node integration declares, which the asker reads before the words. */
export const NODE_NAME = 'Chain node'
/** The block the proving node answers at. */
export const PROVEN_BLOCK = 19_000_000
export { ETH, HISTORY_HASH, NODE_ADDRESSES, NODE_LIMIT_WORDS, NODE_REFUSAL_WORDS, NODE_TRANSACTIONS, NODE_UNSENT_WORDS, NODE_WRITE_WORDS }

const USES = [{ code: ETH, why: 'To read a balance of its own with proof asked.' }]

/** What a node recorded of one of its own asks of the browser: the mark of the answer when proof was asked, or the failure that came back. */
export interface Asked {
  readonly proof: 'none' | 'with' | 'only'
  readonly answer?: unknown
  readonly value?: unknown
  readonly proven?: boolean
  readonly block?: number | null
  readonly failed?: string
  readonly message?: string
}

export type Which = 'plain' | 'proving'

export interface ProofRun {
  readonly app: ElectronApplication
  readonly rig: Rig
  /** The principal of each node's integration. */
  readonly principal: Readonly<Record<Which, string>>
  /** Puts `first` first in the person's order of the nodes, and the other second. */
  order: (first: Which) => Promise<void>
  /** Calls `getBalance` of the node `onNode` for `address` through the router, pinned to that node, and returns what that node asked of the browser inside the call. */
  askedBy: (onNode: Which, address: string) => Promise<{ readonly routed: Routed, readonly asked: readonly Asked[] }>
  /** Calls `fn` of the node `onNode` through the router, pinned to that node, and returns what the asker is told. */
  routedBy: (onNode: Which, fn: string, args: readonly unknown[]) => Promise<Routed>
  /** Calls `fn` through the router pinned to no node, so it walks the person's order of the nodes, and returns what the asker is told. */
  routed: (fn: string, args: readonly unknown[]) => Promise<Routed>
  /** The transactions the node was handed, as bytes, since the nodes' state was last reset, and clears what every node recorded. */
  sentTo: (node: Which) => Promise<readonly (readonly number[])[]>
  forgetState: () => Promise<void>
  /** Tells the node's page whether it says its balances are proven. */
  proves: (node: Which, on: boolean) => Promise<void>
  /** The addresses the node answered a read of, in the order it did. */
  read: (node: Which) => Promise<readonly string[]>
  /** What the node's `getTransaction` was told its caller asked of the proof, in the order it answered since the last `askedBy`: `with`, `only` or `none`. */
  told: (node: Which) => Promise<readonly string[]>
  close: () => Promise<void>
}

/**
 * Launches the shell with both nodes installed (the question answered Add to browser), placed in the order given, and their hosts started. With `broadcasts` each node provides the whole
 * code and fails a transaction it is handed as `NODE_TRANSACTIONS` says.
 */
export async function launchProofNodes ({ broadcasts = false }: { readonly broadcasts?: boolean } = {}): Promise<ProofRun> {
  // A node that provides the whole code and asks for it again would need itself, which the install refuses: the nodes that broadcast ask for nothing.
  const whole = broadcasts ? { declaresWhole: true, broadcasts: true } : {}
  const uses = broadcasts ? [] : USES
  const rig = await startRig({
    plain: await withDeclaredTree(ethNodePageSiteFiles({ appId: 'proof.plain.example', uses, sentence: SENTENCE, ...whole })),
    proving: await withDeclaredTree(ethNodePageSiteFiles({ appId: 'proof.proving.example', uses, sentence: SENTENCE, proves: true, ...whole }))
  }, {})
  const origin = (which: Which): string => `https://${rig.gateway.roots[which]!}.ipfs.orivon`
  const principal = { plain: integrationPrincipal(origin('plain'), 'node') ?? '', proving: integrationPrincipal(origin('proving'), 'node') ?? '' }
  let app: ElectronApplication | undefined
  try {
    app = await launchPhase(rig, { names: {} })
    for (const which of ['plain', 'proving'] as const) {
      await devGrant(app, grantRequest(origin(which), manifestOf(`app.orivon.integrations.proof.${which}`, `${which} node site`)))
      const installed = await seam<{ outcome: string }>(app, 'install', `${origin(which)}/`, ['node'])
      if (installed.outcome !== 'installed') throw new Error(`the ${which} node was not installed: ${JSON.stringify(installed)}`)
      const started = await seam<{ ok: boolean, reason?: string, detail?: string }>(app, 'start', principal[which])
      if (!started.ok) throw new Error(`the host of the ${which} node did not start: ${JSON.stringify(started)}`)
    }
  } catch (error) {
    if (app !== undefined) await closeElectron(app)
    await rig.close()
    throw error
  }
  const running = app
  const place = async (which: Which, index: number): Promise<void> => {
    const row = readInstalledEntries(profileOf(running)).find((entry) => entry.id === `${origin(which)}#node`)
    const placed = await seam<{ ok: boolean }>(running, 'place', `${origin(which)}#node`, row?.key ?? '', index)
    if (!placed.ok) throw new Error(`the ${which} node was not placed: ${JSON.stringify(placed)}`)
  }
  const state = async (which: Which): Promise<{ asked: Asked[], read: string[], told: string[], sent: number[][] }> => await seam(running, 'call', principal[which], 'nodeState')
  return {
    app: running,
    rig,
    principal,
    order: async (first) => {
      await place(first, 0)
      await place(first === 'plain' ? 'proving' : 'plain', 1)
    },
    askedBy: async (onNode, address) => {
      for (const which of ['plain', 'proving'] as const) await seam(running, 'call', principal[which], 'resetNodeState')
      const routed = await seam<Routed>(running, 'routed', { code: ETH, fn: 'getBalance', args: [address], provider: principal[onNode], timeoutMs: 30_000 })
      return { routed, asked: (await state(onNode)).asked }
    },
    routedBy: async (onNode, fn, args) => await seam<Routed>(running, 'routed', { code: ETH, fn, args, provider: principal[onNode], timeoutMs: 30_000 }),
    routed: async (fn, args) => await seam<Routed>(running, 'routed', { code: ETH, fn, args, timeoutMs: 30_000 }),
    sentTo: async (node) => (await state(node)).sent,
    forgetState: async () => { for (const which of ['plain', 'proving'] as const) await seam(running, 'call', principal[which], 'resetNodeState') },
    proves: async (node, on) => { await seam(running, 'call', principal[node], 'setProves', on) },
    read: async (node) => (await state(node)).read,
    told: async (node) => (await state(node)).told,
    close: async () => {
      await closeElectron(running)
      await rig.close()
    }
  }
}
