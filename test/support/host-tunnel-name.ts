// The name an integration host signs in to a SOCKS5 tunnel under, for a spec that reads a tunnel's log by who asked. A browser whose whole traffic is on a tunnel sends its own errands through it
// as well (a package's own read of the files it ships), each under the name of the identity that made it, so what a tunnel was asked is told apart by name, never taken whole as one host's.
// The name is the keyed hash of the host's identity key under the profile's secret, which the browser made at its start: this reads that secret and refuses a profile that has none, where
// asking the store for it would make one and name nobody.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { isolationCredentials } from '../../src/broker/route/socks5.js'
import { integrationIdentityKey, integrationOf } from '../../src/main/route/integration-identity.js'
import { VerifierStore } from '../../src/main/verifier/verifier-store.js'

/** The folder of the profile's verifier state, and the file in it that holds the secret the proxy user names are made under (`src/main/route/isolation-secret.ts`). */
const VERIFIER_FOLDER = 'verifier'
const SECRET_FILE = 'ipfs-node-partition-salt.json'

/**
 * @param userDataDir The profile folder of a launch that has started.
 * @param origin The origin the host was opened for.
 * @param declarationId The declaration it runs.
 */
export function hostTunnelName (userDataDir: string, origin: string, declarationId: string): string {
  const principal = integrationPrincipal(origin, declarationId)
  const parsed = principal === null ? undefined : integrationOf(principal)
  if (parsed === undefined) throw new Error(`${origin}#${declarationId} is not the principal of an integration host`)
  const folder = join(userDataDir, VERIFIER_FOLDER)
  if (!existsSync(join(folder, SECRET_FILE))) throw new Error(`the profile ${userDataDir} holds no secret for the proxy user names: the browser has not made one, so no name can be told from another`)
  const secret = Buffer.from(new VerifierStore(folder).partitionSalt(), 'hex')
  return isolationCredentials(undefined, secret)(integrationIdentityKey(parsed)).userId
}
