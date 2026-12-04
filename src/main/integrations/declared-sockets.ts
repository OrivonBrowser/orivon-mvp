// Whether a declaration asks for any capability a socket serves. What it asks for is shown and granted at install, and the broker checks every
// socket against what was granted, so a declaration that asks is allowed to name `wasi:sockets` in a component's glue and its host is given `net`;
// with nothing granted each socket it opens is refused as a site's is. Plain TypeScript.
import type { Principal } from '../../broker/policy/principal.js'
import type { Integration } from '../../contracts/index.js'
import type { IntegrationsService } from './integrations-service.js'

/** A connect, a listen, a datagram bind or a send, as a site's manifest declares them in `capabilities.net`. */
export function declaresSocketKind (declaration: Pick<Integration, 'capabilities'>): boolean {
  const net = declaration.capabilities?.net
  if (net === undefined) return false
  const listens = (scopes: { readonly local?: readonly unknown[], readonly network?: readonly unknown[] } | undefined): boolean => (scopes?.local?.length ?? 0) + (scopes?.network?.length ?? 0) > 0
  return (net.tcp?.connect?.length ?? 0) > 0 || listens(net.tcp?.listen) || listens(net.udp?.bind) || (net.udp?.send?.length ?? 0) > 0 || (net.https?.connect?.length ?? 0) > 0
}

/**
 * Whether a declaration lists a port its page listens on (`tcp.listen`, either scope): a page that holds a port of its own, which two copies of it cannot hold. Such a page, a node,
 * runs once, on its own route; a page that only connects may have a copy on another route. A datagram bind is not read: its range is ephemeral, and each copy takes its own port.
 */
export function declaresListener (declaration: Pick<Integration, 'capabilities'>): boolean {
  const listen = declaration.capabilities?.net?.tcp?.listen
  return (listen?.local?.length ?? 0) + (listen?.network?.length ?? 0) > 0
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
