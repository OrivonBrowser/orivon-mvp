import { ResolutionError } from '../../../protocols/resolution/records.js'
import { homeOf } from './endings.js'
import type { HomeChain } from './endings.js'

/** One label of a name: the letters, digits and hyphens Unstoppable Domains sells. The URL parser has already put the host in lower case. */
const LABEL = /^[a-z0-9-]{1,63}$/

export interface UnstoppableName {
  /** The whole name, without a trailing dot. */
  readonly name: string
  readonly labels: readonly string[]
  readonly home: HomeChain
}

/** The name a host stands for and the chain that holds it, refused before any request when there is none. */
export function unstoppableNameFromHost (host: string): UnstoppableName {
  const name = host.endsWith('.') ? host.slice(0, -1) : host
  const labels = name.split('.')
  const home = homeOf(labels.at(-1) ?? '')
  if (home === undefined || labels.length < 2) throw new ResolutionError('invalid-name', `${host} is not a name of Unstoppable Domains`)
  // A name is letters, digits and hyphens there, so an internationalised one, which a host writes in punycode, is nobody's.
  if (labels.some((label) => !LABEL.test(label) || label.startsWith('xn--'))) throw new ResolutionError('invalid-name', `${host} has a label Unstoppable Domains does not sell`)
  return { name, labels, home }
}
