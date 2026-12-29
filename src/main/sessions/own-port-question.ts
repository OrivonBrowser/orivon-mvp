// Which loopback ports a page may not reach, and whether a request names one: the question the local-node port gate (`local-node-port-gate.ts`) puts to every session the web-request owner covers
// and the embedded-page session's own request listener (`../embed/embed-host.ts`) puts first, because that session sets its own listener and the owner never runs a handler there.
// It imports only types of `electron` and nothing under `src/loader/`, so the embed directory may ask it. Every port is read at each request: a node, a front or a listener that starts later is covered, one that stops is let go.
// The one exception is a return pass (`grantReturnPass`): the tab a package's page opened may navigate, once, to a listener of the integration that drew that page.

import { networkInterfaces } from 'node:os'
import type { Session } from 'electron'
import { chosenVerifierPorts, heldNodePorts } from '../verifier/loopback-port.js'
import { addressesDialled, reachesLocalNode, reachesLocalNodeByName } from './local-node-ports.js'
import type { FrontPortTest } from './local-node-ports.js'
import { answerReachesOwnNode, interfaceAddresses, nameAsked, ownNodePlace, reachesOwnNode, requestsNodePort, spelledAddress } from './own-node-place.js'
import type { OwnNodePlace } from './own-node-place.js'

const NONE: ReadonlySet<number> = new Set()
let integrationPorts: () => ReadonlySet<number> = () => NONE
let routeFrontPort: FrontPortTest = () => false

/** Where the ports of the integrations' listeners are read from: the broker, which is made after this gate is, so each request asks again. */
export function seatIntegrationListenPorts (read: () => ReadonlySet<number>): void {
  integrationPorts = read
}

/** Where the route fronts are asked about a port: the route controller, which is made after this gate is, so each request asks again. It is the question the broker's own-port check puts, so both keep the same fronts. */
export function seatRouteFrontPorts (holds: FrontPortTest): void {
  routeFrontPort = holds
}

/** Whether one of Orivon's route fronts listens on `port` now: asked of the one port a request to this computer names. */
export function gatedFrontPort (port: number): boolean {
  return routeFrontPort(port)
}

/** The ports no page may reach now, bar the route fronts' (`gatedFrontPort` answers for one): Orivon's own nodes', the ports the verifier listens on and every listener an integration holds. Nothing is chosen by asking. */
export function gatedPorts (): ReadonlySet<number> {
  const own = heldNodePorts()
  const verifier = chosenVerifierPorts()
  const theirs = integrationPorts()
  if (verifier.size === 0 && theirs.size === 0) return own
  if (own.size === 0 && verifier.size === 0) return theirs
  return new Set([...own, ...verifier, ...theirs])
}

/** By the id of a tab's webContents: the ports the integration whose page opened the tab listens on, read at the request. */
const returns = new Map<number, () => ReadonlySet<number>>()

/** A request as the gate sees it, as far as a return pass reads it. */
export interface ReturnRequest {
  readonly url: string
  readonly resourceType?: string
  readonly webContentsId?: number | undefined
}

/**
 * Lets the tab `webContentsId` navigate once to a port `ports` holds at that moment. `ports` answers for one principal's own listeners, and none another also listens on. Returns what
 * takes the pass back, which whoever granted it calls when the tab ends.
 */
export function grantReturnPass (webContentsId: number, ports: () => ReadonlySet<number>): () => void {
  returns.set(webContentsId, ports)
  return () => { if (returns.get(webContentsId) === ports) returns.delete(webContentsId) }
}

/**
 * Whether `request` is the one a return pass lets through, which spends the pass: the main frame of the tab that holds it, over http or https, to a port its principal holds now.
 * A port Orivon's own node, verifier or route front listens on is never let through, whatever a listener of the principal shares its number.
 */
export function spendReturnPass (request: ReturnRequest): boolean {
  if (request.resourceType !== 'mainFrame' || request.webContentsId === undefined) return false
  const ports = returns.get(request.webContentsId)
  if (ports === undefined) return false
  const url = new URL(request.url)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
  const port = Number(url.port)
  if (!ports().has(port) || heldNodePorts().has(port) || chosenVerifierPorts().has(port) || gatedFrontPort(port)) return false
  returns.delete(request.webContentsId)
  return true
}

/** Whether `url` names a port an integration listens on at an address of one of this computer's interfaces, where a listener open to the network answers too. */
export function reachesListenerAddress (url: string): boolean {
  if (integrationPorts().size === 0) return false
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  return parsed.port !== '' && listensAtInterface(parsed.hostname, Number(parsed.port))
}

function listensAtInterface (host: string, port: number): boolean {
  if (!integrationPorts().has(port)) return false
  const wanted = spelledAddress(host.replace(/%.*$/, ''))
  return addressesHere()?.some((address) => spelledAddress(address) === wanted) === true
}

type Dialler = Pick<Session, 'resolveProxy' | 'resolveHost'>

/**
 * As `refusesOwnPort`, for a request that names a host by a name: whether `target` would dial this computer for it, at one of `ports`. The route fronts are not
 * asked: they answer nobody without this run's proxy credentials.
 */
export async function nameLeadsToOwnPort (target: Dialler, url: string, ports: ReadonlySet<number> = gatedPorts()): Promise<boolean> {
  return await reachesLocalNodeByName(url, ports, async (host, asked) => await addressesDialled(target, host, asked), listensAtInterface)
}

/**
 * Whether the name `url` asks for leads to the node the person runs, by `target`'s own resolver. A request a proxy or a tunnel carries is not looked up: the name is resolved at the other
 * end, and asking here would tell this computer's resolver what was asked for. A name that does not resolve connects to nothing.
 */
export async function nameLeadsToOwnNode (target: Dialler, url: string, place: OwnNodePlace | undefined = ownNodePlace()): Promise<boolean> {
  const name = nameAsked(url)
  if (place === undefined || name === undefined || !requestsNodePort(url, place)) return false
  if (!(await target.resolveProxy(url)).startsWith('DIRECT')) return false
  const answers = await target.resolveHost(name).then((found) => found.endpoints, () => [])
  const here = addressesHere()
  return answers.some(({ address }) => answerReachesOwnNode(address, place, here))
}

/** Whether a request to `url` is one a page may not make: it names a port Orivon holds on a name or an address of this computer. A question that cannot be answered refuses. */
export function refusesOwnPort (url: string): boolean {
  try {
    return reachesLocalNode(url, gatedPorts(), gatedFrontPort) || reachesListenerAddress(url)
  } catch {
    return true
  }
}

let unreadSaid = false

/** This computer's interface addresses now, or undefined when the system will not list them (said once: a gate then judges on the side of doubt). */
export function addressesHere (): readonly string[] | undefined {
  try {
    return interfaceAddresses(networkInterfaces())
  } catch (error) {
    if (!unreadSaid) {
      unreadSaid = true
      console.error('[own-node-gate] this computer\'s addresses could not be listed; a node named by a network address is taken to be on this computer', error)
    }
    return undefined
  }
}

/** Whether a request to `url` is one a page may not make because it names the node the person runs here (`own-node-place.ts`). A session that sets its own listener asks it itself, since the owner's gate never runs there. */
export function refusesOwnNode (url: string): boolean {
  try {
    const place = ownNodePlace()
    return place !== undefined && reachesOwnNode(url, place, addressesHere())
  } catch {
    return true
  }
}
