// What a way out that looks a name up asks first: whether the name is under a domain found for a proxy or a tunnel integration (`../../protocols/found-domains.ts`). Such a
// name is looked up by its carrier alone (`found-domain-fence.ts` says which sessions that is), so every other way out refuses it before anything is asked: a resolver that
// does not hold the domain would be told what the person is about to open. The record is the browser's own (`tunnel-domains-subsystem.ts`); before it is open no domain is found.

import type { FoundDomain } from '../../protocols/found-domains.js'
import { foundDomains } from './tunnel-domains-subsystem.js'

/** Whether `host` is a name under a found domain, switched on or off; a way out that is handed one asks it in place of the browser's record. */
export type IsFoundName = (host: string) => boolean

/** What a refusal of Orivon's own says to the person when a name under a found domain is asked for by a way out that is not its carrier. */
export const FOUND_NAME_REFUSED = 'A name under a domain found for your proxy or for a tunnel integration opens only through it, and nowhere while the domain is switched off in Name resolution, so this name was not looked up here.'

/** The record of the found domain `host` is a name under, as the browser holds it now. */
export function foundRecordOf (host: string): FoundDomain | undefined {
  return foundDomains()?.foundFor(host)
}

/** `IsFoundName` over the browser's record. */
export const isFoundName: IsFoundName = (host) => foundRecordOf(host) !== undefined
