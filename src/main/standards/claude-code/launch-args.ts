// The command line a session starts with. Nothing here is read from the caller but the model, the instructions and the names of the tools: every
// other flag is fixed, and the tests fail when one is missing or one more appears.
import { BRIDGE_SERVER_NAME, BRIDGE_TOOL_PREFIX, DEFAULT_INSTRUCTIONS } from './limits.js'

export interface SessionLaunch {
  readonly model: string
  readonly instructions: string | undefined
  /** The file that names the bridge and holds its bearer token. */
  readonly bridgeConfigPath: string
  readonly toolNames: readonly string[]
}

/** The flags in the order they are passed. */
export function launchArguments (launch: SessionLaunch): string[] {
  const args = [
    '-p',
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--model', launch.model,
    '--system-prompt', launch.instructions === undefined || launch.instructions === '' ? DEFAULT_INSTRUCTIONS : launch.instructions,
    '--tools', '',
    '--setting-sources', '',
    '--strict-mcp-config',
    '--mcp-config', launch.bridgeConfigPath,
    '--restricted',
    '--permission-mode', 'dontAsk',
    '--no-session-persistence'
  ]
  if (launch.toolNames.length > 0) args.push('--allowedTools', launch.toolNames.map((name) => `${BRIDGE_TOOL_PREFIX}${name}`).join(','))
  return args
}

/** The configuration file: the bridge, reached over HTTP with its bearer token, as the only server the program may use. */
export function bridgeConfigText (url: string, bearer: string): string {
  return JSON.stringify({ mcpServers: { [BRIDGE_SERVER_NAME]: { type: 'http', url, headers: { Authorization: `Bearer ${bearer}` } } } })
}
