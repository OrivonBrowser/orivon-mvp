// How the agent's package declares itself: one manifest, `orivon.agent`, that declares the one AI agent and describes the package as a person reads it on the
// shelf. Imported by the package's packet, which the build turns into the files of the package's site, and by its main side, which names the site.
import type { AiAgentIntegration } from '../../../contracts/index.js'
import { CODE_USES } from './codes/uses.js'

export const AGENT_APP_ID = 'orivon.agent'
/** The name the site is added from, and the origin it is served at. */
export const AGENT_ADDRESS = 'agent.orivon.eth'
export const AGENT_ORIGIN = `https://${AGENT_ADDRESS}`
export const AGENT_DECLARATION_ID = 'agent'
export const AGENT_NAME = 'Orivon AI agent'
export const AGENT_VERSION = '1.0.0'
export const AGENT_SUMMARY = 'An assistant that answers in the side panel with your AI model, and works through the standards you allow.'

export const AGENT_ENTRY = 'index.html'
export const AGENT_PANEL = 'panel.html'
/** The picture of the agent: the spark the browser's own agent button draws, on a plate. */
export const AGENT_ICON = 'icon.svg'
/** The script of the one worker the hidden page starts, to bundle a site, as the path it is served at. */
export const BUILD_WORKER_PATH = '/build-worker.js'

export const AGENT_DECLARATION: AiAgentIntegration = {
  type: 'ai-agent',
  id: AGENT_DECLARATION_ID,
  name: AGENT_NAME,
  entry: AGENT_ENTRY,
  panel: AGENT_PANEL,
  icon: AGENT_ICON,
  uses: [{ code: 'LLM_0_1', why: 'Asks your AI model to answer what you write.' }, ...CODE_USES]
}

/** The manifest of the site: `assets` lists every file but the entry and the manifest, as a site's does. */
export function agentManifest (paths: readonly string[]): string {
  return JSON.stringify({
    orivonApiVersion: 0,
    id: AGENT_APP_ID,
    name: AGENT_NAME,
    version: AGENT_VERSION,
    entry: AGENT_ENTRY,
    assets: paths.filter((path) => path !== AGENT_ENTRY),
    capabilities: {},
    package: { summary: AGENT_SUMMARY, picture: AGENT_ICON },
    integrations: [AGENT_DECLARATION]
  }, null, 2)
}
