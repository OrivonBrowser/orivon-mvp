// What the verifier host and main say to each other about the installed name resolvers: the code a name is resolved through, the bounds
// of the list and of a call, the shape of a resolver as the host is told of it, and the message that changes the list. A call to a
// resolver is a `code-call` (`eth-node-protocol.ts`) of this code. `protocol.ts` re-exports it, so the host's whole vocabulary stays one import.

/** The code a name is resolved through, and the one function of it the host may ask of an installed resolver. */
export const NAMES_CODE = 'NAMES_0_1'
export const NAMES_RESOLVE_FN = 'resolve'

/** The most installed name resolvers the host is told of, and the longest a call to one may wait. */
export const MAX_NAME_RESOLVERS = 32
export const MAX_NAMES_CALL_MS = 30_000
/** A handle as main makes it for a resolver: lower case letters and digits, so it names a resolver of a namespace and nothing else. */
export const NAME_HANDLE_PATTERN = /^[a-z0-9]{1,32}$/

/**
 * One installed name resolver, for one namespace, as the host is told of it. The host never learns a provider's id: `handle` is the short
 * name main gave it (the host hands it back to say whom to ask; main refuses one it did not give), `name` what the person sees in "As <name>
 * said, not proven", and `reaches` whether its declaration uses other codes, which a website in a tunnel profile cannot let it do.
 */
export interface NameResolverEntry {
  readonly namespace: string
  readonly handle: string
  readonly name: string
  readonly reaches: boolean
}

/** The top-level domains each path takes, as main's name router computes them: without dots, `orivon` always among the integration ones. `other` is the path of every name no list names. */
export interface NamePaths {
  readonly integration: readonly string[]
  readonly engine: readonly string[]
  readonly other: 'integration' | 'engine'
}

/** The most domains either list of `NamePaths` may hold: the registry holds at most 1024 rows, each naming one domain, and `orivon` is one more. */
export const MAX_NAME_PATH_DOMAINS = 1100

/** The part of the host's config that names the installed resolvers and the paths of the top-level domains. */
export interface NameResolverConfig {
  /** The installed resolvers of the namespaces `HostConfig.namespaces` lists, and of `.eth`, in the person's order (`name-resolvers` changes it while the host runs). Absent: none. */
  readonly nameResolvers?: readonly NameResolverEntry[]
  /** The paths of the top-level domains as of the host's start (`name-paths` changes them while the host runs). Absent: the engine path for every name. */
  readonly namePaths?: NamePaths
}

/** The person's installed name resolvers changed: no mount made under the old list is served again, and the next name is asked of these. */
export interface NameResolversMessage { readonly type: 'name-resolvers', readonly resolvers: readonly NameResolverEntry[] }

/** The paths of the top-level domains changed: the host replaces what it holds. */
export interface NamePathsMessage { readonly type: 'name-paths', readonly paths: NamePaths }
