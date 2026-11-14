// Whether the requests the host makes with `net` (a gateway, an Ethereum node, a checkpoint, a DNS-over-HTTPS server) leave by a front of Orivon's that decides a
// name on the integration path, as main last said (`HostConfig.requestsCarried`, then `requests-carried`). Those requests have no session, so no hook in main sees
// them: where they leave by the computer's own setting, such a name would reach its DNS or its proxy, and `integration-guard.ts` refuses it. Main says so before
// the road stops being carried and after it begins, and until it has said anything the road is not carried.

export interface RequestsRoad {
  readonly carried: () => boolean
  /** Replaces what is held with what main sent. A message that is not a boolean leaves the road not carried: it fails closed. */
  readonly set: (carried: unknown) => void
}

export function createRequestsRoad (initial: unknown, log: (message: string) => void = () => {}): RequestsRoad {
  let held = initial === true
  if (initial !== undefined && typeof initial !== 'boolean') log('[verifier] the road of the requests in the config was not what main sends; they are not carried until it is told')
  return {
    carried: () => held,
    set (carried) {
      if (typeof carried === 'boolean') held = carried
      else {
        held = false
        log('[verifier] main sent a road of the requests that is not what it sends; the requests are not carried until it is told')
      }
    }
  }
}
