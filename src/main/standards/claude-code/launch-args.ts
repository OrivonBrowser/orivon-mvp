// The command line a session starts with. The model, the effort and the names of the tools are the only values it takes from a request, and the
// instructions are in a file it only names, since a command line is readable by every user of the computer: every other flag is fixed, and the tests
// fail when one is missing or one more appears. The question that asks the program which models it offers is started with the same locked-down flags
// and no prompt (`detectionArguments`).
import { BRIDGE_SERVER_NAME, BRIDGE_TOOL_PREFIX, DEFAULT_INSTRUCTIONS } from './limits.js'
import type { EffortLevel } from './limits.js'

export interface SessionLaunch {
  readonly model: string
  /** The reasoning effort the model is asked to work at (`--effort`); none when it is not set, and the model's own applies. Only a level the model lists is ever given. */
  readonly effort?: EffortLevel
  /** The file that holds the instructions (`instructionsText`): the program reads them from it, and a command line is readable by every user of the computer. */
  readonly instructionsPath: string
  /** The file that names the bridge and holds its bearer token. */
  readonly bridgeConfigPath: string
  readonly toolNames: readonly string[]
}

/** The program's own tools and settings off, so nothing but what it is given is there. */
const NO_TOOLS_OR_SETTINGS = ['--tools', '', '--setting-sources', ''] as const
/** Restricted, asking nothing and keeping nothing, with no slash command or skill that could run. */
const RESTRICTED = ['--restricted', '--permission-mode', 'dontAsk', '--no-session-persistence', '--disable-slash-commands'] as const
/** A configuration that names no server: with `--strict-mcp-config`, the program has no tool of any other. */
const NO_SERVERS = '{"mcpServers":{}}'

/** The flags in the order they are passed. */
export function launchArguments (launch: SessionLaunch): string[] {
  const args = [
    '-p',
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--model', launch.model,
    ...(launch.effort === undefined ? [] : ['--effort', launch.effort]),
    '--system-prompt-file', launch.instructionsPath,
    ...NO_TOOLS_OR_SETTINGS,
    '--strict-mcp-config',
    '--mcp-config', launch.bridgeConfigPath,
    ...RESTRICTED
  ]
  if (launch.toolNames.length > 0) args.push('--allowedTools', launch.toolNames.map((name) => `${BRIDGE_TOOL_PREFIX}${name}`).join(','))
  return args
}

/** The flags of the program started only to be asked which models it offers: the locked-down ones of a session, no server and no prompt (the question goes to its input as a control request). */
export function detectionArguments (): string[] {
  return ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', ...NO_TOOLS_OR_SETTINGS, '--strict-mcp-config', '--mcp-config', NO_SERVERS, ...RESTRICTED]
}

/** What the instructions file holds: the caller's instructions in place of the program's own, or a fixed line when there are none. */
export function instructionsText (instructions: string | undefined): string {
  return instructions === undefined || instructions === '' ? DEFAULT_INSTRUCTIONS : instructions
}

/** The configuration file: the bridge, reached over HTTP with its bearer token, as the only server the program may use. */
export function bridgeConfigText (url: string, bearer: string): string {
  return JSON.stringify({ mcpServers: { [BRIDGE_SERVER_NAME]: { type: 'http', url, headers: { Authorization: `Bearer ${bearer}` } } } })
}
