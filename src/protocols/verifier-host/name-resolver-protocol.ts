// What the verifier host and main say to each other about the name resolvers: the codes a name is resolved through, the bounds
// of the list and of a call, the shape of a row of a namespace's group as the host is told of it, and the message that changes the list. A call to a
// resolver is a `code-call` (`code-call-protocol.ts`) of one of these codes. `protocol.ts` re-exports it, so the host's whole vocabulary stays one import.

import type { NameRowState } from '../name-router.js'
import type { TunnelRoute } from './protocol.js'
import type { LiveNameForm } from '../name-forms.js'

/** The code a name is resolved through when a row lists no other, and the one function of any names code the host may ask of an installed resolver. */
export const NAMES_CODE = 'NAMES_0_1'
export const NAMES_RESOLVE_FN = 'resolve'
/** The names codes a row may be asked over, the highest first: a row is asked over the highest it provides, so a `NAMES_0_3` row can answer with addresses. */
export const NAMES_CODES = ['NAMES_0_3', 'NAMES_0_2', 'NAMES_0_1'] as const
export type NamesCode = (typeof NAMES_CODES)[number]
/** The names code that lets a resolver answer with the address of a server. */
export const ADDRESS_NAMES_CODE: NamesCode = 'NAMES_0_3'

/** The most rows of the groups of name resolvers the host is told of (the registry holds at most 1024 rows, and each group has an engine row besides), and the longest a call to a resolver may wait. */
export const MAX_NAME_RESOLVERS = 2050
export const MAX_NAMES_CALL_MS = 30_000
/** A handle as main makes it for a resolver: lower case letters and digits, so it names a resolver of a namespace and nothing else. */
export const NAME_HANDLE_PATTERN = /^[a-z0-9]{1,32}$/
/**
 * The row main puts on a mount it holds for its row (`reader-claims.ts`): the host named a row for a name main has no reply for, or none, so which row chose the records is unknown. It is
 * no handle main makes (those are `r` and twelve hex digits), and a page that names it is shown at Level 1 at most, below whatever any row is rated at.
 */
export const UNREPLIED_ROW = 'nunreplied'

/**
 * One row of a namespace's group that is a name resolver, as the host is told of it: the namespace is a top-level domain (`.sol`) or `*`, every
 * name no group of its own covers. The host never learns a provider's id: `handle` is the short
 * name main gave it (the host hands it back to say whom to ask; main refuses one it did not give), `name` what the person sees in "As <name>
 * said, not proven", and `reaches` whether it opens a connection of its own, which a website in a tunnel profile cannot let it do.
 */
export interface NameResolverEntry {
  readonly namespace: string
  readonly handle: string
  readonly name: string
  readonly reaches: boolean
  /** How the row takes part in the chain; absent: on. */
  readonly state?: NameRowState
  /** The names code the row is asked over, the highest it provides; absent: `NAMES_0_1`. */
  readonly code?: NamesCode
  /** The host's own resolvers of the namespace answer this row, so it is never asked through main: set by main from the identity of the row's provider, never from whether the browser ships it. */
  readonly own?: true
  /** Main has no provider behind this row that answers a names code (a row of the router that is no installed resolver, or whose resolver provides none): it is still a row of the group, so it takes its place, and asking it fails. */
  readonly unaskable?: true
  /** A test build only: the suite named this row as the one the fixture names stand in for (`ORIVON_TEST_NAMES_IN_PLACE_OF`), so they answer at its turn in the group and not at the last row's. */
  readonly standIn?: true
}

/** The row of a namespace's group for the browser's own engine: Chromium's networking, which takes a name the rows above it left. It is never asked, only reached. */
export interface NameEngineEntry {
  readonly namespace: string
  readonly kind: 'engine'
  readonly state?: 'on' | 'off'
  /** Why the namespace is closed: the name resolver the build lists for it is not added yet (`NameRow.closed`). A closed row is off whatever its `state` says, and a name under the namespace ends in the words of `closed-namespace.ts`. */
  readonly closed?: string
  /** Only with `closed`: a resolver for the namespace is still being added, so a name under it waits for that install to end, within the deadline of the load or call that asked, and is then asked of the rows as any name is. Absent: refused at once with the words of `closed`. */
  readonly waits?: true
}

/** A row of a namespace's group in the person's order: the entries of one namespace, in the order given, are its group. */
export type NameChainEntry = NameResolverEntry | NameEngineEntry

export const isEngineEntry = (entry: NameChainEntry): entry is NameEngineEntry => 'kind' in entry

/**
 * The top-level domains each path takes, as main's name router computes them: without dots, `orivon` always among the integration ones. `other` is the path of every name no list
 * names. `found` is the domains found for a proxy (on or off), which the host, with no tab route, never looks a name up under or dials.
 */
export interface NamePaths {
  readonly integration: readonly string[]
  readonly engine: readonly string[]
  readonly other: 'integration' | 'engine'
  readonly found: readonly string[]
  /** The ways the resolvers in force write their names (`NameForms`), in the registry's order; the host's pages name a site by them. Absent: none. */
  readonly forms?: readonly LiveNameForm[]
}

/** The most domains any list of `NamePaths` may hold: the registry holds at most 1024 rows, each naming one domain, and `orivon` is one more. */
export const MAX_NAME_PATH_DOMAINS = 1100

/** The part of the host's config that names the rows of the groups of name resolvers and the paths of the top-level domains. */
export interface NameResolverConfig {
  /** The rows of every group of name resolvers (a namespace, or `*`), each group in the person's order (`name-resolvers` changes it while the host runs). Absent: none. */
  readonly nameResolvers?: readonly NameChainEntry[]
  /** The paths of the top-level domains as of the host's start (`name-paths` changes them while the host runs). Absent: the engine path for every name. */
  readonly namePaths?: NamePaths
  /**
   * Whether the requests the host makes with `net` leave by a front of Orivon's that decides a name on the integration path (the tunnel's, the bridge's, or the name front
   * the composed script names), as of the host's start (`requests-carried` changes it while the host runs). Absent: no, and a request for such a name is refused before it leaves.
   */
  readonly requestsCarried?: boolean
}

/** What becomes of the host `host` (a name in any top-level domain): the rows of its group asked in the person's order on `route`, ending in content the host serves, the address of a server, the built-in engine, or a stop. Nothing is mounted; `content` is served by the next mount of the name. */
export interface NameOutcomeRequest { readonly kind: 'name-outcome', readonly host: string, readonly route?: TunnelRoute }

/** The rows of the groups of name resolvers changed: no mount made under the old list is served again, and the next name is asked of these. */
export interface NameResolversMessage { readonly type: 'name-resolvers', readonly resolvers: readonly NameChainEntry[] }

/** The paths of the top-level domains changed: the host replaces what it holds. */
export interface NamePathsMessage { readonly type: 'name-paths', readonly paths: NamePaths }

/** The road of the host's own requests changed: they leave by a front that decides a name on the integration path, or by the computer's own setting. */
export interface RequestsCarriedMessage { readonly type: 'requests-carried', readonly carried: boolean }
