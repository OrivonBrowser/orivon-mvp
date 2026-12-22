// The built-in agent's bundle: its files, the manifest that declares the agent, and the pin, made by the same assembly every shipped
// integration's bundle goes through (`../shipped-bundle/assemble.ts`). The build runs this once and embeds the result in the browser
// (embedded.ts). Unit tests run it over scripts of their own.
import { BUILD_WORKER_PATH, AGENT_ORIGIN, AGENT_VERSION, agentManifest } from '../../packages/agent/integration/declaration.js'
import { HOST_PAGE, PANEL_CSS, PANEL_PAGE } from '../../packages/agent/integration/pages.js'
import { assembleShipped } from '../shipped-bundle/assemble.js'
import type { EmbeddedBundle } from '../shipped-bundle/assemble.js'

/** The scripts the build made from `host.ts`, `panel.ts` and `build/worker.ts`. */
export interface AgentScripts {
  readonly host: string
  readonly panel: string
  /** The build worker the hidden page starts to bundle a site. */
  readonly worker: string
}

export async function assembleBundle (scripts: AgentScripts): Promise<EmbeddedBundle> {
  const pages = { '/index.html': HOST_PAGE, '/panel.html': PANEL_PAGE, '/panel.css': PANEL_CSS, '/host.js': scripts.host, '/panel.js': scripts.panel, [BUILD_WORKER_PATH]: scripts.worker }
  return await assembleShipped({ origin: AGENT_ORIGIN, version: AGENT_VERSION, pages, manifest: agentManifest })
}
