// What the Settings section and the main process's log say about Gnosis Chain's light client, the Swarm node and the IPFS node, in words. Read-only:
// nothing here changes an endpoint or a checkpoint. The Ethereum light client's own state is its package's page, not this view.

import type { LightClientState } from '../../protocols/verifier-host/protocol.js'
import type { SwarmNodeState } from '../../protocols/swarm-node/protocol.js'
import type { IpfsNodeState } from '../../protocols/ipfs-node/protocol.js'
import { LOAD_ORDER_PLACE } from '../../protocols/resolution/load-order.js'
import type { GnosisClientView } from './gnosis-view.js'

export interface LightClientView {
  /** Gnosis Chain's light client, once something has read the chain in this run. */
  readonly gnosis?: GnosisClientView
  /** The Swarm node Orivon runs, when this run uses it. */
  readonly swarmNode?: SwarmNodeView
  /** Orivon's IPFS node, when the person reads IPFS from it. */
  readonly ipfsNode?: IpfsNodeView
  readonly endpoints: ReadonlyArray<{ readonly label: string, readonly urls: readonly string[] }>
}

/** What the shell's readers of the node and client conditions take from the view: the light client's report. */
export type LightClientReport = Pick<LightClientView, 'gnosis'>

/** A head this old means a light client has stopped following the chain, whatever it last reported. */
export const STALE_HEAD_MS = 5 * 60_000

export interface VerifierFacts {
  /** Gnosis Chain's light client, present once something has read the chain in this run. */
  readonly gnosis?: { readonly status: LightClientState, readonly view: GnosisClientView }
  readonly swarmNode?: SwarmNodeState
  /** Present when the person reads IPFS from the node: what it is doing, and whether it may ask a lookup service. */
  readonly ipfsNode?: { readonly state: IpfsNodeState, readonly lookupService: boolean }
  readonly endpoints: {
    readonly gateways: readonly string[]
    readonly swarmEndpoints: readonly string[]
    /** The IPFS node's endpoint, while the person reads IPFS from it. */
    readonly ipfsNodeEndpoints?: readonly string[]
    readonly ipnsNameServices: readonly string[]
    readonly dnsOverHttps: readonly string[]
  }
}

export function ago (ms: number): string {
  const minutes = Math.round(ms / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 90) return `${String(minutes)} minute${minutes === 1 ? '' : 's'} ago`
  const hours = Math.round(minutes / 60)
  return hours < 48 ? `${String(hours)} hours ago` : `${String(Math.round(hours / 24))} days ago`
}

export function lightClientView (facts: VerifierFacts): LightClientView {
  return {
    ...(facts.gnosis !== undefined && { gnosis: facts.gnosis.view }),
    ...(facts.swarmNode !== undefined && { swarmNode: swarmNodeView(facts.swarmNode) }),
    ...(facts.ipfsNode !== undefined && { ipfsNode: ipfsNodeView(facts.ipfsNode.state, facts.ipfsNode.lookupService) }),
    endpoints: [
      ...(facts.ipfsNode === undefined
        ? [{ label: 'IPFS gateways', urls: facts.endpoints.gateways }]
        : [{ label: 'IPFS node, on this computer', urls: facts.endpoints.ipfsNodeEndpoints ?? [] }, { label: 'IPFS gateways, only for a site you load through them', urls: facts.endpoints.gateways }]),
      { label: 'Swarm node, on this computer', urls: facts.endpoints.swarmEndpoints },
      { label: 'IPNS name services', urls: facts.endpoints.ipnsNameServices },
      { label: 'DNS-over-HTTPS, for DNSLink', urls: facts.endpoints.dnsOverHttps }
    ]
  }
}

export interface SwarmNodeView {
  /** One word for the badge. */
  readonly state: SwarmNodeState['state']
  /** The sentence under it. */
  readonly summary: string
}

/** What Settings says about the Swarm node Orivon runs on this computer. */
export function swarmNodeView (node: SwarmNodeState): SwarmNodeView {
  switch (node.state) {
    case 'off': return {
      state: 'off',
      summary: node.reason === undefined
        ? 'Off. It starts when a Swarm address is opened, and stops again after ten minutes without one.'
        : `Off: ${node.reason}.`
    }
    case 'starting': return {
      state: 'starting',
      summary: node.peers === undefined || node.peers === 0 ? 'Starting, and finding peers.' : `Starting: ${String(node.peers)} peer${node.peers === 1 ? '' : 's'} found so far.`
    }
    case 'ready': return { state: 'ready', summary: `Running, with ${String(node.peers)} peer${node.peers === 1 ? '' : 's'}.` }
    case 'failed': return { state: 'failed', summary: `Not running: ${node.reason}. It tries again shortly.` }
  }
}

export interface IpfsNodeView {
  /** One word for the badge. */
  readonly state: IpfsNodeState['state']
  /** The sentence under it. */
  readonly summary: string
}

const NO_GATEWAYS = `IPFS pages do not load meanwhile, unless you say yes to another source on a page's error or turn one on in ${LOAD_ORDER_PLACE.words}`

/** What Settings says about the IPFS node Orivon runs on this computer, while the person reads IPFS from it. */
export function ipfsNodeView (node: IpfsNodeState, lookupService: boolean): IpfsNodeView {
  switch (node.state) {
    case 'off': return {
      state: 'off',
      summary: node.reason === undefined
        ? 'Off. It starts when an IPFS address is opened, and stops again after ten minutes without one.'
        : `Not in use: ${node.reason}. ${NO_GATEWAYS}.`
    }
    case 'starting': return { state: 'starting', summary: 'Starting.' }
    case 'ready': return { state: 'ready', summary: `Running, and IPFS content loads from it. It asks ${lookupService ? 'its lookup services and the IPFS network' : 'the IPFS network only'}.` }
    case 'failed': return { state: 'failed', summary: `Not running: ${node.reason}. ${NO_GATEWAYS}. The node tries again shortly.` }
  }
}

export interface LightClientLogLine {
  readonly level: 'log' | 'error'
  readonly text: string
}
