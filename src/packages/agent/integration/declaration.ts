// How the built-in agent declares itself. It declares itself exactly as a site that offers an agent would, in a manifest of its own
// bundle, and the browser reads that declaration the way it reads any other: the only differences are where the files come from and
// the origin they are said to come from. Imported by the build (which writes the manifest) and by the browser (which reads the row).
import type { AiAgentIntegration } from '../../../contracts/index.js'
import { RESERVED_HOST } from '../../../integrations/reserved-origin.js'
import { CODE_USES } from './codes/uses.js'

/** The origin the bundle is served as: a name under the one the browser reserves for its own integrations (`src/integrations/reserved-origin.ts`). */
export const AGENT_ORIGIN = `https://agent.${RESERVED_HOST}`
export const AGENT_DECLARATION_ID = 'agent'
export const AGENT_NAME = 'Orivon AI agent'
/** The registry row of the built-in agent. */
export const AGENT_ROW_ID = 'builtin:orivon-agent'
export const AGENT_VERSION = '1.0.0'
export const AGENT_APP_ID = `agent.${RESERVED_HOST}`

export const AGENT_ENTRY = 'index.html'
export const AGENT_PANEL = 'panel.html'
/** The script of the one worker the hidden page starts, to bundle a site, as the path it is served at. */
export const BUILD_WORKER_PATH = '/build-worker.js'

export const AGENT_DECLARATION: AiAgentIntegration = {
  type: 'ai-agent',
  id: AGENT_DECLARATION_ID,
  name: AGENT_NAME,
  entry: AGENT_ENTRY,
  panel: AGENT_PANEL,
  uses: [{ code: 'LLM_0_1', why: 'Asks your AI model to answer what you write.' }, ...CODE_USES]
}

/** The manifest of the bundle: `assets` lists every file but the entry and the manifest, as a site's does. */
export function agentManifest (paths: readonly string[]): string {
  return JSON.stringify({
    orivonApiVersion: 0,
    id: AGENT_APP_ID,
    name: AGENT_NAME,
    version: AGENT_VERSION,
    entry: AGENT_ENTRY,
    assets: paths.filter((path) => path !== AGENT_ENTRY),
    capabilities: {},
    integrations: [AGENT_DECLARATION]
  }, null, 2)
}
