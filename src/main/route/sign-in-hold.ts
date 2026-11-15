// What the guards ask once the computer's proxy has asked the bridge for a sign-in: the sessions are then on the system's own config, which
// would hand a name on the integration path to that proxy, so such a name is held and the page says why. The mirror's status says whether
// the sign-in stands (`reason: 'sign-in'`, until a setting changes or the block lapses and the bridge is tried again). Pure over what it is handed.

import type { NamePath } from '../../protocols/name-router.js'
import type { MirrorStatus } from './proxy-mirror/mirror-status.js'

export interface SignInHold {
  /** Whether the computer's proxy asked for a sign-in and the sessions are on the system's config for it. */
  readonly standing: () => boolean
  /** Whether `url` is held for it: a sign-in stands and the host is on the integration path. A URL that does not parse is none. */
  readonly holdsUrl: (url: string) => boolean
}

export function createSignInHold (deps: { readonly status: () => Pick<MirrorStatus, 'reason'>, readonly pathOf: (host: string) => NamePath }): SignInHold {
  const standing = (): boolean => deps.status().reason === 'sign-in'
  return {
    standing,
    holdsUrl: (url) => {
      if (!standing()) return false
      try {
        return deps.pathOf(new URL(url).hostname) === 'integration'
      } catch {
        return false
      }
    }
  }
}
