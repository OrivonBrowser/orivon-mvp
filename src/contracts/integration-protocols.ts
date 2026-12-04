// Transcribed from docs/architecture/integrations.md, section "What a manifest may declare".
//
// integration-protocols.ts - An integration that serves the pages of an address scheme
//
// Held in its own file so integrations.ts stays under the source-size limit;
// `Integration` there is the union that lists `ProtocolIntegration`. The
// servers an integration that reaches the network may name (`net`, on a
// protocol and on every other type of the egress class) are bounded here
// too, and the install question and the integration's page draw them.

import type { IntegrationBase } from './integrations.js'

/**
 * A server an integration reaches with sockets of its own, and why. A list of these is the `net` of a network node, a tunnel, data gathering or
 * a protocol integration, the types that open connections. The list is at most 8 needs, each server once, and it is read as follows:
 * - Omitted, the sockets reach any public server the egress rule allows, for an integration whose peers cannot be listed.
 * - Present, even as an empty list, they reach only the servers the list names that are on (none for an empty list), over `https` and no
 *   other way. Dropping the list is a wider reach, and the browser asks about it again.
 * - A server named after an install, or an optional need that becomes required, is asked again; a server named for the first time
 *   arrives off when it is optional.
 * - It narrows the sockets of the integration's own host, so it needs code to run: an entry that runs none (`hosting` `data`) may not list it.
 *
 * The need is a grant of its own, as a code in `uses` is: required, it is on from the install; `optional`, it starts off, the install
 * question says so, and the person turns it on and off on the integration's page.
 */
export interface IntegrationNet {
  /**
   * `host:port`: one lower-case host name (never a wildcard or an address) and one port, at most 120 characters in all. The
   * integration reaches this server over `https`, the name checked against its certificate, and no other.
   */
  readonly server: string
  /**
   * `true` when the integration still works without this server. Omitted, the need is required and the install question
   * says so. An optional need starts off, and accepting the install never turns it on.
   */
  readonly optional?: boolean
  /** One line of at most 160 characters, shown beside the server in the install question and the integration's page. */
  readonly why: string
}

/** Serves the pages of the address schemes it lists: `<scheme>://<name>/<path>` opens in a tab at `https://<label>.<scheme>.orivon`, every answer the integration's. */
export interface ProtocolIntegration extends IntegrationBase {
  readonly type: 'protocol'
  /** The servers it reaches, narrowing its sockets to them; omitted, any public server. At most 8, each once: see `IntegrationNet`. */
  readonly net?: readonly IntegrationNet[]
  /** Each a lower-case letter, then lower-case letters and digits, at most 31 characters in all (it becomes a host label). */
  readonly schemes: readonly string[]
  /** A name under a top-level domain the browser serves (`.eth`) written after the scheme opens that name's own site, never asking this integration. `true` is the only accepted value. */
  readonly followsNames?: true
  /** Shown over a tab while one of its pages loads, as this integration's words under its name. */
  readonly loadingScreen?: { readonly title: string, readonly detail?: string }
}
