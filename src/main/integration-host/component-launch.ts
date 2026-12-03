// What a component's host document is told when it starts: where its glue is and what it answers. Handed over as a launch argument,
// which only main can set, and read back by the host's preload. No Electron import.
import { LIBRARY_ID_PATTERN } from '../../integrations/library-ref.js'
import { INTEGRATION_HOST_COMPONENT_ARGUMENT } from '../channels.js'

export interface ComponentLaunch {
  /** The component's jco glue, an address on the host's own origin. */
  readonly glue: string
  /** The folder of the glue's core modules. */
  readonly base: string
  /** Whether the component's type reaches the network. Whether it holds that reach now is asked at each start of its Worker. */
  readonly egress: boolean
  /** Whether the host serves a run before any grant exists, so the component's glue may name sockets and every socket it opens is refused. */
  readonly offline?: boolean
  /** Whether the person's Background execution switch is on for the integration: the document then also starts the component's background instance, which a component that exports `background.run` runs in. */
  readonly background: boolean
  /** Where the output of each library the site declares sits, by the id it declares it under; the Worker links those the glue imports. */
  readonly libraries?: Readonly<Record<string, { readonly glue: string, readonly base: string }>>
  /** The functions the component answers for each code it provides, by the names the code's module defines. */
  readonly codes: Readonly<Record<string, readonly string[]>>
}

const MAX_CODES = 64
const MAX_FUNCTIONS = 64
const MAX_LIBRARIES = 64

export function componentLaunchArgument (launch: ComponentLaunch): string {
  return `${INTEGRATION_HOST_COMPONENT_ARGUMENT}${JSON.stringify(launch)}`
}

const isNames = (value: unknown): value is string[] =>
  Array.isArray(value) && value.length > 0 && value.length <= MAX_FUNCTIONS && value.every((name) => typeof name === 'string' && name !== '')

function librariesOf (value: unknown): Record<string, { glue: string, base: string }> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const entries = Object.entries(value)
  if (entries.length > MAX_LIBRARIES) return undefined
  const libraries: Record<string, { glue: string, base: string }> = {}
  for (const [declared, where] of entries) {
    const { glue, base } = (where ?? {}) as Record<string, unknown>
    if (!LIBRARY_ID_PATTERN.test(declared) || typeof glue !== 'string' || typeof base !== 'string') return undefined
    libraries[declared] = { glue, base }
  }
  return libraries
}

/** The launch the argument carries, or undefined when there is none or it is malformed: a host that cannot read it serves nothing. */
export function parseComponentLaunch (argv: readonly string[]): ComponentLaunch | undefined {
  const argument = argv.find((candidate) => candidate.startsWith(INTEGRATION_HOST_COMPONENT_ARGUMENT))
  if (argument === undefined) return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(argument.slice(INTEGRATION_HOST_COMPONENT_ARGUMENT.length))
  } catch {
    return undefined
  }
  if (typeof parsed !== 'object' || parsed === null) return undefined
  const { glue, base, egress, offline, background, codes, libraries } = parsed as Record<string, unknown>
  if (typeof glue !== 'string' || typeof base !== 'string' || typeof egress !== 'boolean' || (offline !== undefined && typeof offline !== 'boolean') || typeof background !== 'boolean' || typeof codes !== 'object' || codes === null || Array.isArray(codes)) return undefined
  const entries = Object.entries(codes)
  if (entries.length === 0 || entries.length > MAX_CODES || !entries.every(([, names]) => isNames(names))) return undefined
  const linked = libraries === undefined ? undefined : librariesOf(libraries)
  if (libraries !== undefined && linked === undefined) return undefined
  return { glue, base, egress, ...(offline === true ? { offline } : {}), background, ...(linked === undefined ? {} : { libraries: linked }), codes: Object.fromEntries(entries) as Record<string, string[]> }
}
