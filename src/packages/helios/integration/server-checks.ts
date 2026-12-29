// What the package's page checks of the servers a person types, and what the first start's carry checks of the ones an earlier setting held: the rules of what an address may be are core's
// (`server-address.ts`), and what the package's declaration reaches is added here: an https address on port 443 on the internet, or an address on this computer. Pure: no I/O.
import { classifyAddress } from '../../../broker/policy/address.js'
import { MAX_RPCS } from '../../../main/settings/rpc-checks.js'
import { isInternetHost, serverAddressProblem } from '../../../protocols/servers/server-address.js'
import type { ServerKind } from '../../../protocols/servers/server-address.js'

/** Why a server on a home network is not reached, in the words the page and the report's note share. */
export const HOME_NETWORK_WORDS = 'Helios reaches servers on the internet and on this computer only.'

const bare = (host: string): string => host.replace(/^\[|\]$/g, '')

/** Whether `host` is `localhost` or a loopback literal: this computer, which the declaration's `localhost:*` reaches whatever the scheme and the port. */
export function isThisComputer (host: string): boolean {
  const name = bare(host)
  return name === 'localhost' || classifyAddress(name) === 'loopback'
}

/** Whether the declaration's patterns reach the server at `address`: this computer, or the internet over https on the usual port. An address that is not one is not reached either. */
export function isReached (address: string): boolean {
  let url: URL
  try {
    url = new URL(address)
  } catch {
    return false
  }
  if (isThisComputer(url.hostname)) return url.protocol === 'http:' || url.protocol === 'https:'
  return url.protocol === 'https:' && (url.port === '' || url.port === '443') && isInternetHost(bare(url.hostname))
}

/** Why `text` cannot be the address of a server of this package, as a sentence that holds no part of it; undefined when it can. */
export function addressProblem (text: string, kind: ServerKind): string | undefined {
  const problem = serverAddressProblem(text, kind)
  if (problem !== undefined) return problem
  return isReached(text) ? undefined : `A server on your home network cannot be reached from here. ${HOME_NETWORK_WORDS}`
}

/** The lines of a list of servers, trimmed and none blank. */
export const linesOf = (text: string): string[] => text.split('\n').map((line) => line.trim()).filter((line) => line !== '')

/** Why the servers a person typed cannot be saved, or undefined: at most `MAX_RPCS` execution servers none twice, and one beacon server. */
export function settingsProblem (rpcs: string, beacon: string): string | undefined {
  const execution = linesOf(rpcs)
  if (execution.length > MAX_RPCS) return `At most ${String(MAX_RPCS)} addresses can be listed.`
  for (const line of execution) {
    const problem = addressProblem(line, 'execution')
    if (problem !== undefined) return problem
  }
  if (new Set(execution.map((line) => new URL(line).href)).size !== execution.length) return 'An address is listed twice.'
  const single = beacon.trim()
  return single === '' ? undefined : addressProblem(single, 'beacon')
}
