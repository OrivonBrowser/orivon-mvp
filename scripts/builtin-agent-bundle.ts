// The files of the built-in AI agent, made for the browser to carry: the page scripts bundled from src/builtin-agent/ (each one file with
// nothing to load beside it), put together with their pages and manifest and pinned by src/main/builtin-agent/assemble.ts.
// electron.vite.config.ts embeds the result in the main build; a unit test builds it the same way.
import { resolve } from 'node:path'
import { build } from 'vite'
import type { Plugin } from 'vite'
import { buildDataPlugin } from './agent-build-data.js'
import { assembleBundle } from '../src/main/builtin-agent/assemble.js'
import type { EmbeddedBundle } from '../src/main/builtin-agent/assemble.js'

export const BUILTIN_AGENT_HOST_SOURCE = 'src/builtin-agent/host.ts'
export const BUILTIN_AGENT_PANEL_SOURCE = 'src/builtin-agent/panel.ts'
export const BUILTIN_AGENT_WORKER_SOURCE = 'src/builtin-agent/build/worker.ts'

async function pageScript (root: string, source: string, plugins: Plugin[] = []): Promise<string> {
  const result = await build({
    configFile: false,
    root,
    logLevel: 'warn',
    plugins,
    build: {
      write: false,
      minify: false,
      target: 'chrome120',
      lib: { entry: resolve(root, source), formats: ['iife'], name: 'orivonAgent', fileName: () => 'page.js' }
    }
  })
  const chunks = [result].flat().flatMap((out) => 'output' in out ? out.output : []).filter((output) => output.type === 'chunk')
  const [chunk] = chunks
  if (chunks.length !== 1 || chunk === undefined) throw new Error(`bundling ${source} produced ${String(chunks.length)} chunks, not one`)
  return chunk.code
}

/** The build worker's script alone, with the bundler's module and the packages of the curated set carried inside it. */
export async function builtinAgentWorkerScript (root: string): Promise<string> {
  return await pageScript(root, BUILTIN_AGENT_WORKER_SOURCE, [buildDataPlugin(root)])
}

export async function builtinAgentBundle (root: string): Promise<EmbeddedBundle> {
  return await assembleBundle({
    host: await pageScript(root, BUILTIN_AGENT_HOST_SOURCE),
    panel: await pageScript(root, BUILTIN_AGENT_PANEL_SOURCE),
    worker: await builtinAgentWorkerScript(root)
  })
}
