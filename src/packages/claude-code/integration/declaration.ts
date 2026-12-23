// How the Claude Code package declares itself: one `network-node` integration that answers `LLM_0_1`, a hidden page that runs the person's Claude Code through the
// browser's `native`, and a page of the package's own drawn in its session. The program, its three commands, the folders it is looked for in and the
// places a managed policy is looked for are all stated here, and the browser starts nothing the manifest does not state.
import type { NativeProgram, NetworkNodeIntegration, PackageInfo } from '../../../contracts/index.js'
import { SERVER_NAME } from './limits.js'

export const CLAUDE_CODE_ADDRESS = 'claude-code.orivon.eth'
export const CLAUDE_CODE_ORIGIN = `https://${CLAUDE_CODE_ADDRESS}`
export const CLAUDE_CODE_VERSION = '1.0.0'
export const CLAUDE_CODE_APP_ID = 'orivon.claude-code'
export const CLAUDE_CODE_APP_NAME = 'Claude Code'
export const CLAUDE_CODE_SUMMARY = 'Answers AI calls with the Claude Code on this computer, paid by your Claude plan.'

/** Shown on the package's Info page, where the person adds it: whose terms apply when Claude Code answers. */
export const CLAUDE_CODE_DESCRIPTION = [
  'Orivon uses your own Claude Code, under your plan’s terms. It starts the program you installed and signed in, with fixed settings, as you would run it yourself. It never reads, copies or keeps its sign-in, and what it answers counts against your plan’s limits.',
  'Anthropic says it does not permit third-party developers to route requests through plan credentials on behalf of their users, and that this does not prevent an end user from signing in to the unmodified Claude Code with their own subscription. The responsibility for how you use your plan is yours.'
].join('\n')

export const MODEL_CODE = 'LLM_0_1'
export const CLAUDE_CODE_DECLARATION_ID = 'claude-code'
export const CLAUDE_CODE_NAME = 'Claude'
export const CLAUDE_CODE_ENTRY = 'claude-code.html'
export const CLAUDE_CODE_SCRIPT_PATH = '/claude-code.js'
export const CLAUDE_CODE_GUI = 'gui.html'
export const CLAUDE_CODE_GUI_SCRIPT_PATH = '/gui.js'
export const CLAUDE_CODE_ICON = 'claude.png'

/** The session: the program reads its turns and writes its events as lines, has no tool or setting of its own, asks nothing and keeps nothing. */
const SESSION = [
  '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
  '--tools', '', '--setting-sources', '', '--strict-mcp-config', '--restricted', '--permission-mode', 'dontAsk',
  '--no-session-persistence', '--disable-slash-commands', '--allowedTools', `mcp__${SERVER_NAME}`
] as const

/** A managed policy of the computer: the program is not run while any of these is there. */
const POLICIES = [
  '/etc/claude-code/managed-settings.json', '/etc/claude-code/managed-mcp.json', '/etc/claude-code/managed-settings.d',
  '/Library/Application Support/ClaudeCode/managed-settings.json', '/Library/Application Support/ClaudeCode/managed-mcp.json',
  '/Library/Application Support/ClaudeCode/managed-settings.d', '/Library/Managed Preferences/com.anthropic.claudecode.plist', '/Library/Managed Preferences/{user}/com.anthropic.claudecode.plist',
  'C:/Program Files/ClaudeCode/managed-settings.json', 'C:/Program Files/ClaudeCode/managed-mcp.json', 'C:/Program Files/ClaudeCode/managed-settings.d',
  'HKLM\\SOFTWARE\\Policies\\ClaudeCode', 'HKCU\\SOFTWARE\\Policies\\ClaudeCode'
] as const

/** The program is given the browser's own short list of environment names and no more: never a key, a token, a base address, a provider switch or a `CLAUDE_*` name, so the plan login is the only one it can use. */
export const PROGRAM: NativeProgram = {
  name: 'claude-code',
  title: 'Claude Code',
  file: 'claude',
  places: ['~/.local/bin', '~/AppData/Local/Microsoft/WinGet/Links', '/opt/homebrew/bin', '/usr/local/bin'],
  commands: { version: ['--version'], login: ['auth', 'status', '--json'], session: SESSION },
  refuseWhile: POLICIES
}

export const CLAUDE_CODE_DECLARATION: NetworkNodeIntegration = {
  type: 'network-node',
  id: CLAUDE_CODE_DECLARATION_ID,
  name: CLAUDE_CODE_NAME,
  hosting: 'page',
  entry: CLAUDE_CODE_ENTRY,
  icon: CLAUDE_CODE_ICON,
  codes: [MODEL_CODE],
  capabilities: { native: { programs: [PROGRAM] } }
}

export const CLAUDE_CODE_PACKAGE_INFO: PackageInfo = { summary: CLAUDE_CODE_SUMMARY, description: CLAUDE_CODE_DESCRIPTION, picture: CLAUDE_CODE_ICON, gui: CLAUDE_CODE_GUI, guiHost: CLAUDE_CODE_DECLARATION_ID }

/** The manifest of the packet: `assets` lists every file but the entry and the manifest, as a site's does. */
export function claudeCodeManifest (paths: readonly string[]): string {
  return JSON.stringify({
    orivonApiVersion: 0,
    id: CLAUDE_CODE_APP_ID,
    name: CLAUDE_CODE_APP_NAME,
    version: CLAUDE_CODE_VERSION,
    entry: CLAUDE_CODE_ENTRY,
    assets: paths.filter((path) => path !== CLAUDE_CODE_ENTRY),
    capabilities: {},
    integrations: [CLAUDE_CODE_DECLARATION],
    package: CLAUDE_CODE_PACKAGE_INFO
  }, null, 2)
}
