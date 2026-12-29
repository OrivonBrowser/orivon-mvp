// The addresses the mirror asks both Chromium's own answer and its copy about, to see that the copy sends them where the system does.
// Never a name the verifier serves, and never one Orivon's composed script answers itself (a name on the integration path, one the
// launch rules hold): Chromium's own answer comes from a session on the system's config, which hands a URL to any script the system
// names, and the copy sends those names elsewhere whatever the exceptions say. Pure.

import { ADDRESSES } from '../../../protocols/address.js'

/** Two ordinary sites the system's rules send to the proxy or past it by scheme alone. */
export const BASE_CANARIES: readonly string[] = ['https://example.com/', 'http://example.com/']

/** The same two as an address in a block set aside for documentation, for where Orivon's script would answer for any ordinary name. */
export const ADDRESS_CANARIES: readonly string[] = ['https://192.0.2.1/', 'http://192.0.2.1/']

/** What stands for the answer of an address Chromium did not answer for. */
export const UNANSWERED = 'unanswered'

/** Whether an address goes another way in `now` than in `before`; one with no answer in either tells nothing. */
export function otherWay (before: readonly string[], now: readonly string[]): boolean {
  return before.some((answer, at) => answer !== UNANSWERED && now[at] !== undefined && now[at] !== UNANSWERED && answer !== now[at])
}

/** Chromium's answers for the ordinary addresses as last seen, whoever asked; one that did not come leaves the one before it. */
export function createOrdinaryAnswers (): { readonly moved: (answers: string) => boolean, readonly namesProxy: () => boolean } {
  let looked: readonly string[] = []
  return {
    /** Whether `answers`, joined by a newline, name another way than the ones last looked at, which they replace. */
    moved: (answers) => {
      const before = looked
      looked = answers.split('\n').map((answer, at) => answer === UNANSWERED ? before[at] ?? answer : answer)
      return otherWay(before, looked)
    },
    namesProxy: () => looked.some((answer) => answer !== 'DIRECT' && answer !== UNANSWERED)
  }
}

/** Whether Orivon's composed script leaves `host` to the computer's own answer; every host when the check is of the system's copy alone. */
export type LeftToComputer = (host: string) => boolean

/** The most addresses made from the system's exceptions: the check costs a question to two sessions for each, and a second for the address just outside it. */
const MOST_FROM_EXCEPTIONS = 3
const NAME = /^[A-Za-z0-9][A-Za-z0-9.-]*$/
const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\/(\d{1,2}))?$/
/** The first octets Chromium sends direct before it reads a list or runs a script. */
const IMPLICIT_FIRST_OCTETS = [0, 127, 169]
const EVERY_HOST: LeftToComputer = () => true

/** The two ordinary sites, or the documentation address where the composed script would answer for them. */
export function baseCanaries (leftToComputer: LeftToComputer = EVERY_HOST): readonly string[] {
  return leftToComputer('example.com') ? BASE_CANARIES : ADDRESS_CANARIES
}

/** An address an exception covers and, where one is easy to name, one just outside it. */
interface Covered {
  readonly hit: string
  readonly miss?: string
}

function ipv4Covered (octets: number[], prefix: number): Covered | undefined {
  if (octets.some((octet) => octet > 255) || prefix > 32 || IMPLICIT_FIRST_OCTETS.includes(octets[0] as number)) return undefined
  const urlOf = (bytes: number[]): string => `https://${bytes.join('.')}/`
  if (prefix === 0) return { hit: urlOf(octets) }
  const outside = [...octets]
  const index = Math.floor((prefix - 1) / 8)
  outside[index] = (outside[index] as number) ^ (0x80 >> ((prefix - 1) % 8))
  return IMPLICIT_FIRST_OCTETS.includes(outside[0] as number) ? { hit: urlOf(octets) } : { hit: urlOf(octets), miss: urlOf(outside) }
}

/** What an exception covers, or undefined for one that says nothing a plain question can show (a port, a scheme, `<local>`, `*`, a loopback address, an IPv6 range). */
function coveredBy (exception: string): Covered | undefined {
  const ip = IPV4.exec(exception)
  if (ip !== null) return ipv4Covered(ip.slice(1, 5).map(Number), ip[5] === undefined ? 32 : Number(ip[5]))
  const suffix = exception.replace(/^\*\.?/, '').replace(/^\./, '')
  if (!NAME.test(suffix) || suffix === 'localhost') return undefined
  const wild = /^[*.]/.test(exception)
  return { hit: wild ? `https://probe.${suffix}/` : `https://${suffix}/`, miss: wild ? `https://probe.x${suffix}/` : `https://x${suffix}/` }
}

const hostOf = (url: string): string => new URL(url).hostname

export interface CanaryOptions {
  /** Where the copy is Orivon's composed script: the hosts it answers itself are never asked about. */
  readonly leftToComputer?: LeftToComputer
  /** Also an address just outside each exception that names a block or a domain: a copy that sends too many hosts direct shows in it, as one that sends too few shows in the covered one. */
  readonly misses?: boolean
}

/** Up to three addresses the system's exceptions cover, in their order, and with `misses` one just outside each. */
export function exceptionCanaries (exceptions: readonly string[], options: CanaryOptions = {}): string[] {
  const leftToComputer = options.leftToComputer ?? EVERY_HOST
  const found: string[] = []
  const misses: string[] = []
  const usable = (url: string): boolean => !ADDRESSES.onIntegrationPath(hostOf(url)) && leftToComputer(hostOf(url))
  for (const exception of exceptions) {
    const covered = coveredBy(exception)
    if (covered === undefined || !usable(covered.hit) || found.includes(covered.hit)) continue
    found.push(covered.hit)
    if (options.misses === true && covered.miss !== undefined && usable(covered.miss) && !misses.includes(covered.miss)) misses.push(covered.miss)
    if (found.length === MOST_FROM_EXCEPTIONS) break
  }
  return [...found, ...misses.filter((miss) => !found.includes(miss))]
}
