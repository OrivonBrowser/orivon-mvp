// The id a principal's calls carry as the site they serve in the shared profile: the construction an earlier version named the scope of a site's IPNS names by, so the value is the same for every site. Pure over the salt.
import { keyScopeOf } from '../../protocols/verifier-host/partition-key.js'
import { codePartition } from './code-partitions.js'

export const siteIdOfPrincipal = (salt: string, principal: string): string => keyScopeOf(salt, codePartition(principal, 0))
