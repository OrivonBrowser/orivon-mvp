// Test builds only: a stand-in for the nodes a suite serves from a loopback JSON-RPC endpoint. For each module code a suite lists (`ORIVON_TEST_NODE_RPC`) the router asks it first
// among the rows of the code (`FIXTURE_NODE_IN_PLACE_OF`), so a call of the code is answered by the endpoint, with the rows behind it for a call the endpoint cannot answer, and a code no suite lists is never
// asked of it. It answers as a node of the module does, over the same function table, with the endpoint's word and nothing it checked, unless the suite names a block its answers about a contract's code
// and storage read as proven at. It sets no `servesTunnel`, so a call that serves a website in a tunnel's profile goes on to the rows, whose reads leave by that tunnel. Gated on the same compiled-in flag as the
// developer grant (../dev/dev-grant.ts), so an ordinary build carries none of it: scripts/guards/dev-grant-absent.mjs looks for the names below in the output.

import { fail } from '../../broker/errors.js'
import { answerEthRpc, fixtureEthSource } from '../../protocols/verifier-host/eth-rpc.js'
import { ethTestSeam, provenAt } from '../verifier/test-seam.js'
import type { FixtureNode, FixtureNodes } from '../verifier/test-seam.js'
import type { BuiltinEnvironment, BuiltinVerifier } from './builtin-providers/environment.js'
import { createEthNetProvider } from './builtin-providers/eth-net.js'
import type { CodeProvider } from './standard-router.js'
import type { InPlaceOf } from './standards-service.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

/** The id of the one provider that stands for every node a suite lists. */
export const FIXTURE_NODE_ID = 'orivon-dev-fixture-node'

/**
 * The turn the stand-in takes: the first of the code's rows, so it is asked first with every row behind it. Core ships no node of its own to take the place of, since a node is a package's row that
 * core cannot name, so a row the person put above the shipped node is asked after the stand-in (provisional: a way to name the shipped node's row, from the suite or from the row itself, settles it).
 */
export const FIXTURE_NODE_IN_PLACE_OF: InPlaceOf = (rows) => rows[0]

/** The host's request for a read, answered by the endpoint of `node` in the host's own way and marked proven at the block the suite named, if it named one. */
function askNode (node: FixtureNode): BuiltinVerifier['verifierEthRpc'] {
  const source = fixtureEthSource(node.endpoint, fetch)
  return async (_origin, method, params, deadlineMs, ccipRead, signal) => {
    const reply = await answerEthRpc({ kind: 'eth-rpc', method, params, deadlineMs, ...(ccipRead === false && { ccipRead }) }, source, signal)
    return node.provenBlock === undefined ? reply : provenAt(method, reply, node.provenBlock)
  }
}

/** The provider that answers each code of `nodes` from its endpoint, and no other code: a call of a code it does not list is `unavailable`. */
export function createFixtureNodeProvider (nodes: FixtureNodes, env: BuiltinEnvironment): CodeProvider {
  const answering = new Map(Object.entries(nodes).map(([code, node]) => [code, createEthNetProvider({ verifierEthRpc: askNode(node) }, env)]))
  return {
    id: FIXTURE_NODE_ID,
    name: 'Test node',
    where: 'this computer',
    codes: [...answering.keys()],
    async call (code, fn, args, context) {
      const own = answering.get(code)
      if (own === undefined) throw fail('unavailable', 'no provider can answer this call now')
      return await own.call(code, fn, args, context)
    }
  }
}

/** The stand-in for the nodes this run's suite listed; undefined in an ordinary build, and in a test build that lists none. */
export function fixtureNodeProvider (env: BuiltinEnvironment): CodeProvider | undefined {
  if (!SEAM_ENABLED) return undefined
  const nodes = ethTestSeam()?.nodes
  return nodes === undefined ? undefined : createFixtureNodeProvider(nodes, env)
}
