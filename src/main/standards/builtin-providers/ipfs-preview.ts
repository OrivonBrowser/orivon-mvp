// IPFS_0_2's preview group answered by the browser itself, for the page that asked: a folder the caller keeps, shown in a tab of its own
// that is not published. It is registered as a core provider, so the router asks it and no installed integration, whichever integrations
// declare IPFS_0_2: what a preview opens and reads is the browser's own business (`../../preview/`), reached through the environment.

import { fail } from '../../../broker/errors.js'
import { canonicalCid } from '../../../protocols/ipfs/names.js'
import type { CodeProvider } from '../standard-router.js'
import { codeFailureCode, failedWith, msLeft, routeOriginOf, servedForHost, type BuiltinEnvironment } from './environment.js'

export const IPFS_PREVIEW_PROVIDER_ID = 'builtin-ipfs-preview'

/** A host name's label is 63 characters at most, and the content id is the label of the preview's address. */
const MAX_HOST_LABEL = 63

export function createIpfsPreviewProvider (env: BuiltinEnvironment): CodeProvider {
  return {
    id: IPFS_PREVIEW_PROVIDER_ID,
    name: "Orivon's previews",
    where: 'this computer',
    codes: ['IPFS_0_2'],
    groups: { IPFS_0_2: ['preview'] },
    async call (code, fn, args, context) {
      if (code !== 'IPFS_0_2' || fn !== 'previewOpen') throw fail('unavailable', 'no provider can answer this call now')
      const parties = servedForHost(env, context)
      const cid = typeof args[0] === 'string' ? canonicalCid(args[0]) : undefined
      // Text that is no content id is invalid whether or not a tab could be opened.
      if (cid === undefined || cid.length > MAX_HOST_LABEL) throw fail('invalid', 'the request was refused')
      const previews = env.previews
      if (previews === undefined) throw fail('unavailable', 'no provider can answer this call now')
      const outcome = await previews({ cid, caller: parties.caller, origin: routeOriginOf(parties), sender: parties.sender, ms: msLeft(env, context), signal: context.signal })
      if (outcome.ok) return true
      // A folder the caller does not keep is `invalid`, as one it never imported is.
      switch (outcome.why) {
        case 'not-kept': return failedWith('invalid')
        case 'limit': return failedWith('limit')
        case 'no-window': return failedWith('unavailable')
        default: return failedWith(codeFailureCode(outcome.failure))
      }
    }
  }
}
