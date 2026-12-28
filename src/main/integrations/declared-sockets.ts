// Whether a declaration asks for any capability a socket serves. What it asks for is shown and granted at install, and the broker checks every
// socket against what was granted, so a declaration that asks is allowed to name `wasi:sockets` in a component's glue and its host is given `net`;
// with nothing granted each socket it opens is refused as a site's is. Plain TypeScript.
import { LOCALHOST, LOOPBACK_LITERALS, parsePattern } from '../../broker/policy/connect-patterns.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { Integration } from '../../contracts/index.js'
import type { ClaimedRow } from '../../integrations/claimed-schemes.js'
import type { IntegrationsService } from './integrations-service.js'

/** A connect, a listen, a datagram bind, a send or a router port, as a site's manifest declares them in `capabilities.net`. */
export function declaresSocketKind (declaration: Pick<Integration, 'capabilities'>): boolean {
  const net = declaration.capabilities?.net
  if (net === undefined) return false
  const listens = (scopes: { readonly local?: readonly unknown[], readonly network?: readonly unknown[] } | undefined): boolean => (scopes?.local?.length ?? 0) + (scopes?.network?.length ?? 0) > 0
  return (net.tcp?.connect?.length ?? 0) > 0 || listens(net.tcp?.listen) || (net.tcp?.router?.length ?? 0) > 0 || listens(net.udp?.bind) || (net.udp?.send?.length ?? 0) > 0 || (net.https?.connect?.length ?? 0) > 0
}

/**
 * Whether a declaration lists a port its page listens on (`tcp.listen`, either scope): a page that holds a port of its own, which two copies of it cannot hold. Such a page, a node,
 * runs once, on its own route; a page that only connects may have a copy on another route. A datagram bind is not read: its range is ephemeral, and each copy takes its own port.
 */
export function declaresListener (declaration: Pick<Integration, 'capabilities'>): boolean {
  const listen = declaration.capabilities?.net?.tcp?.listen
  return (listen?.local?.length ?? 0) + (listen?.network?.length ?? 0) > 0
}

/**
 * Whether a declaration names a program to run (`capabilities.native`). A program is a way out that no route of the browser holds: it opens its own
 * connections, on this computer's own route, so the declaration has one route and answers no call that serves a tunnel.
 */
export function runsPrograms (declaration: Pick<Integration, 'capabilities'>): boolean {
  return (declaration.capabilities?.native?.programs.length ?? 0) > 0
}

/** Whether a declaration's page can have only one copy, on one route: it listens on a port, or runs a program. */
export function hasOneRoute (declaration: Pick<Integration, 'capabilities'>): boolean {
  return declaresListener(declaration) || runsPrograms(declaration)
}

/** Whether a declaration lists a tcp connect to a loopback address (`localhost`, `127.0.0.1`, `[::1]`), at any port: its page talks to a program on this computer. */
function connectsToLoopback (declaration: Pick<Integration, 'capabilities'>): boolean {
  for (const pattern of declaration.capabilities?.net?.tcp?.connect ?? []) {
    const parsed = parsePattern(pattern)
    if (parsed !== null && (parsed.host.toLowerCase() === LOCALHOST || LOOPBACK_LITERALS.includes(parsed.host))) return true
  }
  return false
}

/**
 * Whether what a declaration's page reads is a program on this computer, a node: the page holds a port itself (`declaresListener`), or it connects to a loopback address.
 * Read from the declaration alone: never from an id, a scheme or a package. Such a program keeps the route it was started with, so a website on a tunnel of its own may be
 * read through it only while it runs through that same tunnel (`HostConfig.tunnelSitesReadNodes`); the one predicate every reader of a node asks.
 */
export function reachesNode (declaration: Pick<Integration, 'capabilities'>): boolean {
  return declaresListener(declaration) || connectsToLoopback(declaration)
}

/**
 * Whether a row a protocol brought reaches a node, a program on this computer: its reader's declaration does (`reachesNode`), unless the row says it reads only the network
 * (`networkOnly`), or is a server another integration brought, which the reader reaches over the network alone. The one answer the host's rows (`rowSourcesOf`) and the Settings
 * summary of the load order (`loadOrderFacts`) both give, so what is read from a node and what the page says about it never differ.
 */
export function rowReachesNode (found: Pick<ClaimedRow, 'reader' | 'endpoint' | 'networkOnly'>): boolean {
  return found.reader.declaration !== undefined && found.endpoint === undefined && found.networkOnly !== true && reachesNode(found.reader.declaration)
}

/** What `principal`'s row says of its sockets now: `net` while a row of it that is not off declares a socket kind, else `none`. One word, equal while the answer is, so a change of it can be told. */
export function netWord (integrations: Pick<IntegrationsService, 'entries'>, principal: Principal): 'net' | 'none' {
  const row = integrations.entries().find((entry) => entry.principal === principal && entry.state !== 'off')
  return row?.declaration !== undefined && declaresSocketKind(row.declaration) ? 'net' : 'none'
}

/** Whether the host of `principal` is given `orivonIntegration.net`: its declaration declares a socket kind. Read when a host starts and when the rows change, never kept. */
export function hostHasNet (integrations: Pick<IntegrationsService, 'entries'>, principal: Principal): boolean {
  return netWord(integrations, principal) === 'net'
}

/** What the declaration of `principal` says of its sockets, whatever state its rows are in; undefined when it has no row. Switching a row off changes nothing here. */
export function declaredNet (integrations: Pick<IntegrationsService, 'entries'>, principal: Principal): boolean | undefined {
  const own = integrations.entries().filter((entry) => entry.principal === principal)
  const row = own.find((entry) => entry.state !== 'off') ?? own[0]
  return row === undefined ? undefined : row.declaration !== undefined && declaresSocketKind(row.declaration)
}
