// The files of the built-in AI agent, made for the browser to carry: the page scripts bundled from src/packages/agent/integration/ (each one file with
// nothing to load beside it), put together with their pages and manifest and pinned by src/main/builtin-agent/assemble.ts.
// electron.vite.config.ts embeds the result in the main build; a unit test builds it the same way.
import { buildDataPlugin } from './agent-build-data.js'
import { pageScript } from './page-script.js'
import { assembleBundle } from '../../../src/main/builtin-agent/assemble.js'
import type { EmbeddedBundle } from '../../../src/main/shipped-bundle/assemble.js'

export const BUILTIN_AGENT_HOST_SOURCE = 'src/packages/agent/integration/host.ts'
export const BUILTIN_AGENT_PANEL_SOURCE = 'src/packages/agent/integration/panel.ts'
export const BUILTIN_AGENT_WORKER_SOURCE = 'src/packages/agent/integration/build/worker.ts'
const AGENT_SCRIPT_NAME = 'orivonAgent'

/** The build worker's script alone, with the bundler's module and the packages of the curated set carried inside it. */
export async function builtinAgentWorkerScript (root: string): Promise<string> {
  return await pageScript(root, BUILTIN_AGENT_WORKER_SOURCE, AGENT_SCRIPT_NAME, [buildDataPlugin(root)])
}

export async function builtinAgentBundle (root: string): Promise<EmbeddedBundle> {
  return await assembleBundle({
    host: await pageScript(root, BUILTIN_AGENT_HOST_SOURCE, AGENT_SCRIPT_NAME),
    panel: await pageScript(root, BUILTIN_AGENT_PANEL_SOURCE, AGENT_SCRIPT_NAME),
    worker: await builtinAgentWorkerScript(root)
  })
}
