// The check an AI agent's read of IPFS or Swarm meets first: the content id or reference and the path leave this computer to the network, so
// one the agent was never shown asks the person (`../../agent-floor/reads.ts`). Another caller is not asked, and a reference the node would refuse
// without a request is left to be refused.
import { fail } from '../../../broker/errors.js'
import { readKey } from '../../agent-floor/address-keys.js'
import { canonicalCid } from '../../../protocols/ipfs/names.js'
import { parseReference } from '../../../protocols/swarm/reference.js'
import type { ProviderContext, ServedParties } from '../standard-router.js'
import { agentServed, type BuiltinEnvironment } from './environment.js'

const NETWORKS = { ipfs: { scheme: 'ipfs', target: 'the IPFS network' }, swarm: { scheme: 'bzz', target: 'the Swarm network' } } as const

/** Whether the node would read `reference` at all: IPFS reads a CIDv1 in base32 as written, and Swarm a reference in hex or as a CID. */
const readable = (kind: 'ipfs' | 'swarm', reference: string): boolean => kind === 'ipfs' ? canonicalCid(reference) === reference : parseReference(reference) !== undefined

/** Resolves when the read may go on; throws `denied`, the words every refusal of an agent's call has, when the person refused. */
export async function admitReference (env: BuiltinEnvironment, parties: ServedParties, context: ProviderContext, kind: 'ipfs' | 'swarm', reference: unknown, path: unknown): Promise<void> {
  const agent = agentServed(env, parties)
  const reads = env.agentReads
  if (agent === undefined || reads === undefined || typeof reference !== 'string' || !readable(kind, reference)) return
  const named = typeof path === 'string' ? path : undefined
  const inside = (named ?? '').replace(/^\/+|\/+$/gu, '')
  const { scheme, target } = NETWORKS[kind]
  const allowed = await reads.admit({ agent, caller: parties.caller, kind, key: readKey(reference, named), shown: `${scheme}://${reference}${inside === '' ? '' : `/${inside}`}`, target, ...(parties.sender === undefined ? {} : { sender: parties.sender }), signal: context.signal })
  if (!allowed) throw fail('denied', 'this call is not allowed')
}
