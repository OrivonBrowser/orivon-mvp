// What it takes to start the host of the built-in agent: the same HostSpec an installed agent's host is started from, read from the same
// registry row (`../shipped-bundle/host-spec.ts`). The two differ in one place, where the files come from: the browser's own embedded bundle, pinned when the browser was built,
// where an installed agent's come from the pin the person accepted. Everything else a spec carries is the installed agent's: its kind, its network
// (read from the record, as for every row, and none for a type of the logic class), no background run, a session of its own and the seal that session
// puts on every page.
import { AGENT_DECLARATION_ID, AGENT_ORIGIN, AGENT_ROW_ID } from '../../packages/agent/integration/declaration.js'
import { shippedHost } from '../shipped-bundle/host-spec.js'
import { embeddedBundle } from './embedded.js'

/** The host of the built-in agent. It answers nothing, and its row runs a host only while AI agents are switched on. */
const agentHost = shippedHost<boolean>({
  name: 'builtin-agent',
  origin: AGENT_ORIGIN,
  declarationId: AGENT_DECLARATION_ID,
  rowId: AGENT_ROW_ID,
  type: 'ai-agent',
  bundle: embeddedBundle,
  agentsOn: (agentsOn) => agentsOn,
  provides: () => ({}),
  agent: true
})

/** The principal of the built-in agent: the one the browser's own files hold, since no site can be published at the origin it is built from. */
export const AGENT_PRINCIPAL = agentHost.principal

/** The files of the built-in agent, as the host of a session serves them. Throws when the build carries none. */
export const builtinHostSource = agentHost.source

/**
 * The spec of the built-in agent's host, or null when `principal` is not its principal, its row lets no host run (`runsHost`, which takes
 * the switch for AI agents), the row does not carry the declaration the browser ships, or the build has no files for it.
 */
export const builtinAgentSpec = agentHost.spec
