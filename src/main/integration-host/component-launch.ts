// What a component's host document is told when it starts: where its glue is and what it answers. Handed over as a launch argument,
// which only main can set, and read back by the host's preload. No Electron import.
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
  /** The functions the component answers for each code it provides, by the names the code's module defines. */
  readonly codes: Readonly<Record<string, readonly string[]>>
}

const MAX_CODES = 64
const MAX_FUNCTIONS = 64

export function componentLaunchArgument (launch: ComponentLaunch): string {
  return `${INTEGRATION_HOST_COMPONENT_ARGUMENT}${JSON.stringify(launch)}`
}

const isNames = (value: unknown): value is string[] =>
  Array.isArray(value) && value.length > 0 && value.length <= MAX_FUNCTIONS && value.every((name) => typeof name === 'string' && name !== '')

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
  const { glue, base, egress, offline, background, codes } = parsed as Record<string, unknown>
  if (typeof glue !== 'string' || typeof base !== 'string' || typeof egress !== 'boolean' || (offline !== undefined && typeof offline !== 'boolean') || typeof background !== 'boolean' || typeof codes !== 'object' || codes === null || Array.isArray(codes)) return undefined
  const entries = Object.entries(codes)
  if (entries.length === 0 || entries.length > MAX_CODES || !entries.every(([, names]) => isNames(names))) return undefined
  return { glue, base, egress, ...(offline === true ? { offline } : {}), background, codes: Object.fromEntries(entries) as Record<string, string[]> }
}
