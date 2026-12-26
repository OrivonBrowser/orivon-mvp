// Transcribed from docs/architecture/integrations.md, section "What a manifest may declare".
//
// integration-protocols.ts - An integration that serves the pages of an address scheme
//
// Held in its own file so integrations.ts stays under the source-size limit;
// `Integration` there is the union that lists `ProtocolIntegration`. The
// servers an integration reaches are patterns in its `capabilities.net`, as
// a site's are.

import type { IntegrationBase } from './integrations.js'
import type { NameGateway } from './name-gateways.js'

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
  /**
   * Says that the reads this row makes go only to servers over the network on the route of the load, never to a program on this computer (a node on a loopback
   * address). Left out, a row of a declaration that connects to a loopback address is taken to reach that program, and a website on a tunnel of its own is read through
   * it only while the nodes run through that tunnel; with it, the row is read for that website whatever the nodes do, the declaration's instance on the tunnel's route
   * being refused every loopback connection and every listener. `true` is the only accepted value.
   */
  readonly networkOnly?: true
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

/** Serves the pages of the address schemes it lists: `<scheme>://<name>/<path>` opens in a tab at `https://<label>.<scheme>.orivon`, every answer the integration's. */
export interface ProtocolIntegration extends IntegrationBase {
  readonly type: 'protocol'
  /** Each a lower-case letter, then lower-case letters and digits, at most 31 characters in all (it becomes a host label). */
  readonly schemes: readonly string[]
  /** A name under a top-level domain the browser serves (`.eth`) written after the scheme opens that name's own site, never asking this integration; a name with a number after it (`name.eth:1`) is this integration's. `true` is the only accepted value. */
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
  /**
   * The web hosts any browser opens an address of one of its `schemes` at, each with `namespace` `<scheme>:` for one of its `schemes`
   * (`{ host: 'gateway.example', namespace: 'web3:' }`: the link for `web3://<label>/<path>` is `https://<label>.gateway.example/<path>`).
   * At most 4, in the order a link should prefer them, each host once; a host is lower-case ASCII of two labels or more, with no scheme, port or path.
   *
   * They write links and nothing else. A link copied from an address of the scheme is written with the first host of the integration in use for
   * that scheme (its row on and not revoked): an idle or off integration's hosts write no link. It is written for a name that is one lower-case
   * DNS label of at most 63 characters; any other name, and a scheme with none, has no such link.
   *
   * Declaring one grants nothing and opens nothing in Orivon: unlike the gateways of a name resolver (`NameGateway` on `NameResolutionIntegration`), an
   * address under the host is never opened as the name or as anything else, the browser never fetches from the host, and the member adds nothing to what
   * the integration may reach. The install asks nothing about it, and it claims nothing: it refuses no other integration's install, and two protocol
   * integrations may list the same host. A host is refused when it is equal to, under or over a host a name resolver or the browser lists as a gateway,
   * or under a top-level domain a name resolver serves (a copied link would open a different name in Orivon than the content copied), or when it is not a
   * name by the one name rule of `src/standards/dns-name.ts`, which reserves `.orivon`, `.localhost`, `.local`, `.internal` and the other top-level domains
   * kept for special use (a shared link would point its recipient at their own computer or network); any other host is the integration's to choose.
   */
  readonly gateways?: readonly NameGateway[]
}
