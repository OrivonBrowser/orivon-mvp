// IPFS_0_2's and IPFS_0_3's preview and inspect groups answered by the browser itself, for the page that asked: a folder the caller keeps, shown in a tab
// of its own that is not published, or run in a view nobody sees and described, as is a folder the caller hands in as a CAR and keeps no
// part of. It is registered as a core provider, so the router asks it and no installed integration, whichever integrations declare
// IPFS_0_2 or IPFS_0_3: what a preview opens and reads is the browser's own business (`../../preview/`), reached through the environment.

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
    groups: { IPFS_0_2: ['preview', 'inspect'], IPFS_0_3: ['preview', 'inspect'] },
    async call (code, fn, args, context) {
      if ((code !== 'IPFS_0_2' && code !== 'IPFS_0_3') || (fn !== 'previewOpen' && fn !== 'previewInspect' && fn !== 'previewInspectFolder')) throw fail('unavailable', 'no provider can answer this call now')
      const parties = servedForHost(env, context)
      const who = { caller: parties.caller, origin: routeOriginOf(parties), sender: parties.sender, ms: msLeft(env, context), signal: context.signal }
      if (fn === 'previewInspectFolder') return await inspectFolder(env, who, args[0], args[1])
      const cid = typeof args[0] === 'string' ? canonicalContentId(args[0]) : undefined
      // Text that is no content id is invalid whether or not a tab could be opened.
      if (cid === undefined || cid.length > MAX_HOST_LABEL) throw fail('invalid', 'the request was refused')
      const ask = { cid, ...who }
      if (fn === 'previewInspect') return await inspect(env, ask, args[1])
      const previews = env.previews
      if (previews === undefined) throw fail('unavailable', 'no provider can answer this call now')
      const outcome = await previews(ask)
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
