// The codes the built-in agent asks the person to let it use besides its model, each with the line the person reads. Every one is optional: the
// agent works with the model alone, and a group the person does not allow gives it no tool.
//
// *Provisional.* The list is the work an agent for a person's notes and site exists for: read a page, look up and point a name, and keep or publish
// files on IPFS or Swarm. Whatever of these writes, spends or reaches an Account is asked about by the browser (a plan card, then each call), never
// by this page. A code that moves money waits until the cards have been used on these.
import type { IntegrationUse } from '../../../../contracts/index.js'

export const CODE_USES: readonly IntegrationUse[] = [
  { code: 'WEB_FETCH_0_1', optional: true, why: 'Reads a public web page as text when you ask it to.' },
  { code: 'NAMES_0_2', optional: true, why: 'Looks up where a name points, and points your own names where you ask.' },
  { code: 'IPFS_0_2', optional: true, why: 'Reads files from IPFS, and keeps and publishes files and folders when you ask.' },
  { code: 'SWARM_0_4', optional: true, why: 'Reads files from Swarm, publishes a folder and keeps files on your node when you ask.' }
]

/** The codes whose functions become tools, in the order they are offered. */
export const TOOL_CODES: readonly string[] = CODE_USES.map((use) => use.code)
