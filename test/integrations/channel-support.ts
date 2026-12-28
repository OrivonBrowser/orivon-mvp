// What the specs of the host's channel share: a site that offers the page node of test/apps/integrations/node-pages/eth/, a launch
// that installs it through the test build's seam and starts its host, and the seam's calls typed.
import type { ElectronApplication } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import type { Routed, RoutedRequest, ScoreCall, TrackedWait } from '../../src/main/dev/dev-integration-calls.js'
import type { IntegrationHostSeam } from '../../src/main/dev/dev-integration-install.js'
import { closeElectron } from '../support/launch-electron.mjs'
import { isPacketHostUrl, isPacketPrincipal } from '../support/preinstalled-packets.js'
import { devGrant, grantRequest, manifestOf } from '../support/web3sites-kept-support.js'
import { launchPhase, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { ethNodePageSiteFiles } from '../apps/integrations/node-pages/eth-site.mjs'

/** The sites whose chains the specs serve. */
export const CONSUMER = 'https://consumer.eth'
export const OTHER_CONSUMER = 'https://other-consumer.eth'
export const ETH = 'ETH_NET_0_1'
export const SCORE = 'WEB3_SCORE_0_1'
/** The word the page node of test/apps/integrations/node-pages/eth/ sent as the hexadecimal quantity of its letters, which is the only form a balance may take. */
export function toldBy (value: unknown): string | undefined {
  return typeof value === 'string' && /^0x(?:[0-9a-f]{2})+$/.test(value) ? Buffer.from(value.slice(2), 'hex').toString('utf8') : undefined
}

/** The browser's pause between a hop and the next, and the depth past which it refuses. */
export const HOP_MS = 250
export const MAX_DEPTH = 4

/**
 * A call of the host seam. The hosts the pool holds (`live`, `hosts`) are the spec's own: the hosts of the integrations the build adds at a profile's first start are left out, since a fresh profile
 * runs some at once (a package's host starts when a call reaches it, and the Wallet System's first read of its address lists reaches the wallet package's). A spec about those hosts asks `seamRaw`.
 */
export async function seam<T> (app: ElectronApplication, method: keyof IntegrationHostSeam, ...args: unknown[]): Promise<T> {
  const answer = await seamRaw<unknown>(app, method, ...args)
  if (method === 'live') return (answer as string[]).filter((principal) => !isPacketPrincipal(principal)) as T
  if (method === 'hosts') return (answer as Array<{ url: string }>).filter((host) => !isPacketHostUrl(host.url)) as T
  return answer as T
}

/** A call of the host seam that leaves nothing out. */
export async function seamRaw<T> (app: ElectronApplication, method: keyof IntegrationHostSeam, ...args: unknown[]): Promise<T> {
  return await app.evaluate(async (_electron, [name, params]) => {
    const found = (globalThis as unknown as { __orivonDevIntegrationHosting?: Record<string, (...rest: unknown[]) => unknown> }).__orivonDevIntegrationHosting
    if (found === undefined) throw new Error('the integration hosting seam is not in this build (npm run test:e2e builds with ORIVON_ENABLE_DEV_GRANT=1)')
    return await found[name as string]!(...(params as unknown[]))
  }, [method, args] as const) as T
}

export interface NodeRun {
  /** The address the node's site is served from: a node of Ethereum cannot be served from a `.eth` name, which is read through a node. */
  readonly origin: string
  /** The principal of the node's integration. */
  readonly node: string
  readonly app: ElectronApplication
  readonly rig: Rig
  routed: (request: Omit<RoutedRequest, 'provider'>) => Promise<Routed>
  viaChannel: (request: Omit<RoutedRequest, 'provider'>) => Promise<Routed>
  /** `count` calls one after the other: the milliseconds each took, and the codes of those that failed. */
  roundTrips: (request: Omit<RoutedRequest, 'provider'>, count: number, via: 'router' | 'channel') => Promise<{ readonly durations: readonly number[], readonly failures: readonly string[] }>
  /** What the page recorded of what happened to it. */
  pageState: () => Promise<{ started: string[], aborted: Array<{ address: string, depth: number, at: number }>, nested: Array<{ site: string, outcome: string, deadlineAt: number }>, handed: string[][] }>
  /** What the page's `provide` threw (`invalid`) or `ok`, for an implementation of the names given. */
  tryProvide: (request: { readonly code: string, readonly names: readonly string[] }) => Promise<string>
  scoreCalls: () => Promise<readonly ScoreCall[]>
  tracked: () => Promise<readonly TrackedWait[]>
  close: () => Promise<void>
}

/** Launches the shell, installs the page node of a site (`site`: the options of its files), starts its host, and says whether the page has provided its code. */
export async function launchNode (options: { readonly recordScores?: boolean, readonly site?: Parameters<typeof ethNodePageSiteFiles>[0] } = {}): Promise<NodeRun> {
  const rig = await startRig({ v1: await withDeclaredTree(ethNodePageSiteFiles(options.site)) }, {})
  const origin = `https://${rig.gateway.roots['v1']!}.ipfs.orivon`
  const principal = integrationPrincipal(origin, 'node') ?? ''
  let app: ElectronApplication | undefined
  try {
    app = await launchPhase(rig, { names: {} })
    await devGrant(app, grantRequest(origin, manifestOf('app.orivon.integrations.channel', 'Node site')))
    const installed = await seam<{ outcome: string }>(app, 'install', `${origin}/`, ['node'])
    if (installed.outcome !== 'installed') throw new Error(`the node was not installed: ${JSON.stringify(installed)}`)
    const started = await seam<{ ok: boolean, reason?: string, detail?: string }>(app, 'start', principal)
    if (!started.ok) throw new Error(`the host did not start: ${JSON.stringify(started)}`)
    if (options.recordScores === true) await seam(app, 'recordScores', true)
  } catch (error) {
    if (app !== undefined) await closeElectron(app)
    await rig.close()
    throw error
  }
  const running = app
  return {
    origin,
    node: principal,
    app: running,
    rig,
    routed: async (request) => await seam<Routed>(running, 'routed', { ...request, provider: principal }),
    viaChannel: async (request) => await seam<Routed>(running, 'viaChannel', { ...request, provider: principal }),
    roundTrips: async (request, count, via) => await seam(running, 'roundTrips', { ...request, provider: principal }, count, via),
    pageState: async () => await seam(running, 'call', principal, 'nodeState'),
    tryProvide: async (request) => await seam<string>(running, 'call', principal, 'tryProvide', request),
    scoreCalls: async () => await seam<ScoreCall[]>(running, 'scoreCalls'),
    tracked: async () => await seam<TrackedWait[]>(running, 'tracked'),
    close: async () => {
      await closeElectron(running)
      await rig.close()
    }
  }
}

/** The median and the 95th percentile of `values`, in the unit they are in. */
export function percentiles (values: readonly number[]): { readonly median: number, readonly p95: number } {
  const sorted = [...values].sort((a, b) => a - b)
  const at = (fraction: number): number => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))] ?? Number.NaN
  return { median: at(0.5), p95: at(0.95) }
}

/** Waits until `read` returns something other than undefined, or the time is up. */
export async function until<T> (read: () => Promise<T | undefined>, timeoutMs = 15_000, everyMs = 100): Promise<T | undefined> {
  const end = Date.now() + timeoutMs
  for (;;) {
    const value = await read()
    if (value !== undefined || Date.now() >= end) return value
    await new Promise<void>((resolve) => { setTimeout(resolve, everyMs) })
  }
}
