// The command line a session starts with. The model and the names of the tools are the only values it takes from a request, and the instructions
// are in a file it only names, since a command line is readable by every user of the computer: every other flag is fixed, and the tests fail
// when one is missing or one more appears.
import { BRIDGE_SERVER_NAME, BRIDGE_TOOL_PREFIX, DEFAULT_INSTRUCTIONS } from './limits.js'

export interface SessionLaunch {
  readonly model: string
  /** The file that holds the instructions (`instructionsText`): the program reads them from it, and a command line is readable by every user of the computer. */
  readonly instructionsPath: string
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
    '--system-prompt-file', launch.instructionsPath,
    '--tools', '',
    '--setting-sources', '',
    '--strict-mcp-config',
    '--mcp-config', launch.bridgeConfigPath,
    '--restricted',
    '--permission-mode', 'dontAsk',
    '--no-session-persistence',
    '--disable-slash-commands'
  ]
  if (launch.toolNames.length > 0) args.push('--allowedTools', launch.toolNames.map((name) => `${BRIDGE_TOOL_PREFIX}${name}`).join(','))
  return args
}

/** What the instructions file holds: the caller's instructions in place of the program's own, or a fixed line when there are none. */
export function instructionsText (instructions: string | undefined): string {
  return instructions === undefined || instructions === '' ? DEFAULT_INSTRUCTIONS : instructions
}

/** The configuration file: the bridge, reached over HTTP with its bearer token, as the only server the program may use. */
export function bridgeConfigText (url: string, bearer: string): string {
  return JSON.stringify({ mcpServers: { [BRIDGE_SERVER_NAME]: { type: 'http', url, headers: { Authorization: `Bearer ${bearer}` } } } })
}
