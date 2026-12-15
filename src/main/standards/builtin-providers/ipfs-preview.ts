// IPFS_0_2's and IPFS_0_3's inspect group answered by the browser itself, for the page that asked: a folder the caller keeps, run in a view nobody sees and
// described, as is a folder the caller hands in as a CAR and keeps no part of. It is registered as a core provider, so the router asks it and no installed
// integration, whichever integrations declare IPFS_0_2 or IPFS_0_3: what an inspection runs and reads is the browser's own business (`../../preview/`),
// reached through the environment. The preview group is the IPFS integration's, answered by its node page.

import { fail } from '../../../broker/errors.js'
import { carRoot } from '../../../protocols/ipfs/car-root.js'
import { canonicalContentId } from '../../../standards/content-id.js'
import { INSPECT_LIMITS, planInspection } from '../../preview/preview-inspect-rules.js'
import type { InspectFolderAsk, PreviewAsk } from '../../preview/preview-ports.js'
import { MAX_HOST_LABEL } from '../../preview/preview-rules.js'
import type { CodeProvider } from '../standard-router.js'
import { codeFailureCode, failedWith, msLeft, routeOriginOf, servedForHost, type BuiltinEnvironment } from './environment.js'

export const IPFS_PREVIEW_PROVIDER_ID = 'builtin-ipfs-preview'

export function createIpfsPreviewProvider (env: BuiltinEnvironment): CodeProvider {
  return {
    id: IPFS_PREVIEW_PROVIDER_ID,
    name: "Orivon's previews",
    where: 'this computer',
    codes: ['IPFS_0_2', 'IPFS_0_3'],
    groups: { IPFS_0_2: ['inspect'], IPFS_0_3: ['inspect'] },
    async call (code, fn, args, context) {
      if ((code !== 'IPFS_0_2' && code !== 'IPFS_0_3') || (fn !== 'previewInspect' && fn !== 'previewInspectFolder')) throw fail('unavailable', 'no provider can answer this call now')
      const parties = servedForHost(env, context)
      const who = { caller: parties.caller, origin: routeOriginOf(parties), sender: parties.sender, ms: msLeft(env, context), signal: context.signal }
      if (fn === 'previewInspectFolder') return await inspectFolder(env, who, args[0], args[1])
      const cid = typeof args[0] === 'string' ? canonicalContentId(args[0]) : undefined
      // Text that is no content id is invalid.
      if (cid === undefined || cid.length > MAX_HOST_LABEL) throw fail('invalid', 'the request was refused')
      return await inspect(env, { cid, ...who }, args[1])
    }
  }
}

/** What `previewInspect` answers: what the folder showed when it ran, or the refusal of a folder the caller does not keep, in the words of a preview's. */
async function inspect (env: BuiltinEnvironment, ask: PreviewAsk, options: unknown): Promise<unknown> {
  const plan = planInspection(options)
  if (plan === undefined) throw fail('invalid', 'the request was refused')
  const inspections = env.inspections
  if (inspections === undefined) throw fail('unavailable', 'no provider can answer this call now')
  const outcome = await inspections({ ...ask, plan })
  if (outcome.ok) return outcome.result
  switch (outcome.why) {
    case 'not-kept': return failedWith('invalid')
    case 'limit': return failedWith('limit')
    case 'unavailable': return failedWith('unavailable')
    default: return failedWith(codeFailureCode(outcome.failure))
  }
}

/** What `previewInspectFolder` answers: what the folder handed in showed when it ran, or a refusal of a CAR that is not a folder this browser will run, in the words of any other invalid call. */
async function inspectFolder (env: BuiltinEnvironment, who: Omit<InspectFolderAsk, 'plan' | 'car'>, car: unknown, options: unknown): Promise<unknown> {
  const plan = planInspection(options)
  // The standard refuses a CAR of no bytes or past the bound first; this is the second look, with the header a CAR must start with.
  if (plan === undefined || !(car instanceof Uint8Array) || car.length === 0 || car.length > INSPECT_LIMITS.carBytes || !carRoot(car).ok) throw fail('invalid', 'the request was refused')
  const inspections = env.folderInspections
  if (inspections === undefined) throw fail('unavailable', 'no provider can answer this call now')
  const outcome = await inspections({ ...who, plan, car })
  if (outcome.ok) return outcome.result
  return failedWith(outcome.why)
}
