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

/** Bounds on the rows an integration brings to the person's order under "Load sites from" (`LoadRowDeclaration`). A row past a bound refuses the manifest. */
export const LOAD_ROW_LIMITS = {
  /** Entries in `loadRows`. */
  rows: 4,
  /** Characters of `LoadRowDeclaration.id`. */
  idLength: 32,
  /** Characters of `LoadRowDeclaration.note` and `LoadRowDeclaration.yes`. */
  noteLength: 160,
  /** Characters of `LoadRowDeclaration.offer`. */
  offerLength: 48
} as const

/** A row this integration brings to the person's order under "Load sites from" (Integrations, under Loading). */
export interface LoadRowDeclaration {
  /** Names the row within its declaration, 1-`LOAD_ROW_LIMITS.idLength` of `a-z`, `0-9`, `-`, starting with a letter or digit; needed only for a second row of one record type. */
  readonly id?: string
  /**
   * The record type it loads: one the browser defines, never `https`, `http`, `contenthash`, `ddoc` or `link`. On a `data-gathering` declaration one of its
   * `records`; on a `protocol`, a type whose records are addresses of one of its `schemes` (`web3` for `web3`).
   */
  readonly record: string
  /**
   * The part of the order it joins. `early`, the default on a protocol: the sources tried first after the name's owner. `late`, the default on a
   * data-gathering declaration: the sources tried after those, before the site's own server.
   */
  readonly place?: 'early' | 'late'
  /** The mode it starts in, `on` by default; the person may then set any of on, ask, off. */
  readonly mode?: 'on' | 'ask' | 'off'
  /** The source beside the record type's badge, at most `INTEGRATION_LIMITS.nameLength`; the declaration's `name` when left out. */
  readonly source?: string
  /** What loading through it proves or costs, one line of at most `LOAD_ROW_LIMITS.noteLength` characters, plain text. */
  readonly note: string
  /** The button that loads a site through it once, at most `LOAD_ROW_LIMITS.offerLength` characters; "Load from <source> once" when left out. */
  readonly offer?: string
  /** The line under a page loaded through it after the person said yes, at most `LOAD_ROW_LIMITS.noteLength` characters; a generic line when left out. */
  readonly yes?: string
}

/** The "Load sites from" row a call serves. */
export interface CallRow {
  /** The row's id in the person's order. */
  readonly id: string
  /** This declaration's own row: its `id`, or its record type when it declared none. Left out for a row another integration brought. */
  readonly own?: string
  /**
   * A row another integration brought with an `endpoint`: its name, its origin, and the only way this call reaches that server, a fetch the browser
   * holds to that origin, sent as that integration under its permissions, on the route of the load.
   */
  readonly endpoint?: {
    readonly name: string
    readonly origin: string
    readonly fetch: (path: string, init?: { readonly method?: 'GET' | 'HEAD', readonly headers?: Readonly<Record<string, string>> }) => Promise<Response>
  }
}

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
  /**
   * The rows it brings to "Load sites from", at most `LOAD_ROW_LIMITS.rows`, ids unique, at most one row of a type without an `id`; none when left out. A
   * row is read by this integration alone: a record of its type that names an address of one of its `schemes` is loaded by asking it, whichever integration
   * is in use for the scheme.
   */
  readonly loadRows?: readonly LoadRowDeclaration[]
  /**
   * A record type whose identifier forms name what an address of its schemes serves: a page it serves is judged under the identity its mount reports,
   * held to that type's forms; left out, under `address:<scheme>://<name>`.
   */
  readonly identity?: string
  /** Record types among its rows' whose rows other integrations bring with an `endpoint` it also reads, each server reached only through `CallRow.endpoint`. */
  readonly readsEndpoints?: readonly string[]
}
