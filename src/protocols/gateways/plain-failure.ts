// What a failed fetch means to the person looking at the page, from what each source answered: an address and a status
// code say nothing to them. The reasons themselves are kept for the log. Pure.

/** A node Orivon or the person runs on this computer is asked at a loopback address. */
const LOOPBACK = /^https?:\/\/(?:127(?:\.\d{1,3}){3}|localhost|\[::1\])(?::\d+)?(?:\/|$)/i

/** One source's reason as gateways.ts words it: `<origin> answered <status>`, or `<origin>: <what stopped the request>`. */
const answered = (reason: string): number | undefined => {
  const status = / answered (\d{3})$/.exec(reason)?.[1]
  return status === undefined ? undefined : Number(status)
}

const SLOW = /: (?:sent nothing in time|stopped sending|took too long overall) \(/

export interface PlainFailure {
  readonly page: string
  readonly log: string
}

/**
 * `network` is what would be searched: `IPFS` or `Swarm`. `sources` are the addresses that were asked, `reasons` what
 * each attempt ended with. `refused` is set when a source sent what failed its check, and names what was asked: a lie
 * is told with the content it was about, which the log leaves out.
 */
export function plainFailure (network: 'IPFS' | 'Swarm', sources: readonly string[], reasons: readonly string[], refused?: string): PlainFailure {
  return { page: words(network, sources, reasons, refused), log: [...new Set(reasons)].join('; ') || 'no source answered' }
}

function words (network: string, sources: readonly string[], reasons: readonly string[], refused: string | undefined): string {
  const node = sources.length > 0 && sources.every((source) => LOOPBACK.test(source))
  const asked = node ? `the ${network} node on this computer` : `the public ${network} gateways`
  if (refused !== undefined) return `What ${asked} sent for ${refused} did not match it, so none of it was used.`
  const statuses = reasons.map(answered)
  if (statuses.includes(429)) return `${capital(asked)} ${node ? 'is' : 'are'} asking Orivon to slow down. Try again in a little while.`
  // A node's 404 or 5xx is how it says its search for a holder ended with nothing.
  if (statuses.some((status) => status !== undefined)) {
    return node
      ? `The ${network} node on this computer found nobody who has this file. Whoever publishes it may be offline; try again later.`
      : `None of the public ${network} gateways could give this file. Whoever publishes it may be offline; try again later.`
  }
  if (reasons.some((reason) => SLOW.test(reason))) {
    return node
      ? `The ${network} node on this computer is still looking for someone who has this file. Try again in a moment.`
      : `The public ${network} gateways did not send this file in time. Try again in a moment.`
  }
  return `Orivon could not reach ${asked}. Check the connection and try again.`
}

const capital = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`
