// What the load of a site was, as a grant given while it is shown is recorded: the one place both the code grants and the Account (specific) grant read it.
import type { GivenUnder } from '../../broker/grants/code-grant-storage.js'
import { servedByVerifier } from '../../loader/fetch/verifier-origin.js'
import { loadedUnder } from './name-evidence.js'
import { siteProvenance } from './verifier-subsystem.js'

/** Whether Orivon checked the files of `origin`'s page, or undefined for a site the verifier does not serve (a grant then records no load). */
export async function loadedUnderOrigin (origin: string): Promise<GivenUnder | undefined> {
  const provenance = servedByVerifier(origin) ? await siteProvenance(origin) : null
  return provenance === null ? undefined : loadedUnder(provenance)
}
