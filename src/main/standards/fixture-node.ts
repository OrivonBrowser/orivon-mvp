// Test builds only: a stand-in for the nodes a suite serves from a loopback JSON-RPC endpoint. For each module code a suite lists (`ORIVON_TEST_NODE_RPC`) the router asks it first
// among the rows of the code (`FIXTURE_NODE_IN_PLACE_OF`), so a call of the code is answered by the endpoint, with the rows behind it for a call the endpoint cannot answer, and a code no suite lists is never
// asked of it. How a code's functions become requests to the endpoint, and its replies the answers of the module, is the kind of node that serves the code (`FixtureNodeKind`): a package that implements a
// node gives it (`FIXTURE_NODE_KINDS`, `src/packages/preinstalled.ts`), so this file names no chain. It answers with the endpoint's word and nothing it checked, unless the suite names a block. It sets no `servesTunnel`, so a call that serves a website in a tunnel's profile goes on to the rows, whose reads leave by that tunnel. Gated on the same compiled-in flag as the
// developer grant (../dev/dev-grant.ts), so an ordinary build carries none of it: scripts/guards/dev-grant-absent.mjs looks for the names below in the output.

import { fail } from '../../broker/errors.js'
import { FIXTURE_NODE_KINDS } from '../../packages/preinstalled.js'
import { ethTestSeam } from '../verifier/test-seam.js'
import type { FixtureNode, FixtureNodes } from '../verifier/test-seam.js'
import type { BuiltinEnvironment } from './builtin-providers/environment.js'
import type { CodeProvider } from './standard-router.js'

export type { FixtureNode }

/** How a kind of node answers the codes it serves from the endpoint a suite gave: `answers` says which codes, `provider` the provider of one code's node. */
export interface FixtureNodeKind {
  readonly answers: (code: string) => boolean
  readonly provider: (node: FixtureNode, env: BuiltinEnvironment) => CodeProvider
}

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

/** The id of the one provider that stands for every node a suite lists. */
export const FIXTURE_NODE_ID = 'orivon-dev-fixture-node'

/**
 * The turn the stand-in takes: the first of the code's rows, so it is asked first with every row behind it. Core ships no node of its own to take the place of, since a node is a package's row that
 * core cannot name, so a row the person put above the shipped node is asked after the stand-in (provisional: a way to name the shipped node's row, from the suite or from the row itself, settles it).
 */
export const FIXTURE_NODE_IN_PLACE_OF = (rows: readonly CodeProvider[]): CodeProvider | undefined => rows[0]

/** The provider that answers each code of `nodes` from its endpoint, and no other code: a call of a code it does not list, or that no kind of node serves, is `unavailable`. */
export function createFixtureNodeProvider (nodes: FixtureNodes, env: BuiltinEnvironment, kinds: readonly FixtureNodeKind[] = FIXTURE_NODE_KINDS): CodeProvider {
  const answering = new Map(Object.entries(nodes).flatMap(([code, node]): Array<[string, CodeProvider]> => {
    const kind = kinds.find((each) => each.answers(code))
    return kind === undefined ? [] : [[code, kind.provider(node, env)]]
  }))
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
