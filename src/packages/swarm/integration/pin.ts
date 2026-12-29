// `pin`, `unpin` and `pins` of `SWARM_0_4`: keeping a Swarm reference's files on the node that publishes. The node the browser runs in this page is a light node with no disk to keep
// anything on (its API's `/pins` rests on a disk cache that cannot open here), so it keeps nothing: `pin` says so in words, text that is no reference is still `invalid`, and the lists
// of what a site keeps are empty. A node that can keep files answers these instead, by the same code.
import { ResolutionError } from '../../../protocols/resolution/records.js'
import { canonicalCid } from '../reader/address.js'

export const PIN_UNAVAILABLE = 'This node keeps no files: it runs with no disk to keep them on.'

export interface PinDeps {
  readonly refusal: (reason: string) => Error
  readonly unavailable: (words: string) => Error
  /** `orivonIntegration.unsent`: a pin is refused before anything is sent or kept. */
  readonly unsent: (words: string) => Error
}

export interface Pin {
  readonly pin: (context: unknown, reference: unknown) => Promise<never>
  readonly unpin: (context: unknown, reference: unknown) => Promise<boolean>
  readonly pins: (context: unknown) => Promise<string[]>
}

export function createPin (deps: PinDeps): Pin {
  const checked = (reference: unknown): void => {
    try {
      canonicalCid(String(reference))
    } catch (error) {
      throw deps.refusal(error instanceof ResolutionError ? error.message : 'the reference is not a Swarm reference')
    }
  }
  return {
    pin: async (_context, reference) => {
      checked(reference)
      throw deps.unsent(PIN_UNAVAILABLE)
    },
    unpin: async (_context, reference) => {
      checked(reference)
      return false
    },
    pins: async () => []
  }
}
