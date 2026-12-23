// The build worker's script: the one worker the agent's hidden page starts. It unpacks and checks the bundler's module and the packages of the set the
// first time it is asked to build, then answers one build request at a time. It reaches nothing outside itself: it names no `fetch`, socket or worker,
// and the bundle test fails the build when it does.
import * as bundler from 'esbuild-wasm/esm/browser.js'
import { ESBUILD_WASM_GZ_BASE64, CURATED_SOURCES } from 'virtual:orivon-agent-build-data'
import { loadEsbuildModule } from './esbuild-module.js'
import { checkCurated } from './curated-set.js'
import { parseBuildRequest } from './protocol.js'
import type { BuildReply } from './protocol.js'
import { runBuild } from './run.js'
import type { CuratedSources } from './run.js'

interface Ready {
  readonly ok: true
  readonly curated: CuratedSources
}

type Start = Ready | { readonly ok: false, readonly words: string }

let started: Promise<Start> | undefined

function start (): Promise<Start> {
  started ??= (async () => {
    const loaded = await loadEsbuildModule(ESBUILD_WASM_GZ_BASE64)
    if (!loaded.ok) return loaded
    try {
      await bundler.initialize({ wasmModule: loaded.module, worker: false })
    } catch {
      return { ok: false as const, words: 'The bundler could not start. Nothing was built.' }
    }
    return { ok: true as const, curated: await checkCurated(CURATED_SOURCES) }
  })()
  return started
}

async function answer (data: unknown): Promise<BuildReply | null> {
  const request = parseBuildRequest(data)
  if (request === null) return null
  const ready = await start()
  if (!ready.ok) return { type: 'failed', id: request.id, problems: [{ kind: 'check', words: ready.words }] }
  const outcome = await runBuild(bundler, { entry: request.entry, files: request.files, curated: ready.curated })
  return outcome.ok
    ? { type: 'built', id: request.id, outputs: outcome.outputs, warnings: outcome.warnings }
    : { type: 'failed', id: request.id, problems: outcome.problems }
}

self.onmessage = (event: MessageEvent<unknown>) => {
  answer(event.data).then((reply) => { if (reply !== null) self.postMessage(reply) }, () => {
    const request = parseBuildRequest(event.data)
    if (request !== null) self.postMessage({ type: 'failed', id: request.id, problems: [{ kind: 'source', words: 'The build stopped without saying why.' }] } satisfies BuildReply)
  })
}
