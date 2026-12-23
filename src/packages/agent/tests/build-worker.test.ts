import { Worker } from 'node:worker_threads'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { REACHES, esbuildWasmPacked } from '../../../../scripts/build/bundles/agent-build-data.js'
import { buildDataPlugin } from '../../../../scripts/build/bundles/agent-build-data.js'
import { pageScript } from '../../../../scripts/build/bundles/page-script.js'
import type { BuildReply, BuildRequest } from '../integration/build/protocol.js'
import { parseBuildReply } from '../integration/build/protocol.js'

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url))

/** Gives the script the scope of a browser worker, where `self` is the global scope itself, and passes the parent's messages to its `onmessage`. */
const HARNESS = `
const { parentPort, workerData } = require('node:worker_threads')
globalThis.self = globalThis
globalThis.postMessage = (data) => { parentPort.postMessage(data) }
parentPort.on('message', (data) => { globalThis.onmessage?.({ data }) })
;(0, eval)(workerData.script)
`

let script = ''
const started: Worker[] = []
beforeAll(async () => { script = await pageScript(ROOT, 'src/packages/agent/integration/build/worker.ts', 'orivonPacket', [buildDataPlugin(ROOT)]) }, 60_000)
afterAll(async () => { await Promise.all(started.map(async (worker) => await worker.terminate())) })

function spawn (): { ask: (request: BuildRequest) => Promise<BuildReply | null>, worker: Worker } {
  const worker = new Worker(HARNESS, { eval: true, workerData: { script } })
  started.push(worker)
  return {
    worker,
    ask: async (request) => await new Promise((resolve, reject) => {
      worker.once('message', (data: unknown) => { resolve(parseBuildReply(data)) })
      worker.once('error', reject)
      worker.postMessage(request)
    })
  }
}

const request = (id: number, entry: string, files: Record<string, string>): BuildRequest => ({ type: 'build', id, entry, files: Object.entries(files).map(([path, text]) => ({ path, text })) })

describe('the build worker as the bundle carries it', () => {
  it('names none of the ways a script reaches the network or starts another worker', () => {
    for (const reach of REACHES) expect(script.includes(reach), reach).toBe(false)
  })

  it('carries the bundler\'s module inside its own text, packed the way the build packs it', () => {
    expect(script).toContain(esbuildWasmPacked(ROOT).slice(0, 200))
  })

  it('builds a site of its own files with a package of the set, and answers by the id it was asked with', async () => {
    const { ask } = spawn()
    const reply = await ask(request(7, 'src/main.jsx', {
      'src/main.jsx': 'import { h, render } from "preact"\nimport { word } from "./word.js"\nrender(<p>{word}</p>, document.body)\n',
      'src/word.js': 'export const word = "worked"\n'
    }))
    expect(reply?.type).toBe('built')
    if (reply?.type !== 'built') return
    expect(reply.id).toBe(7)
    expect(reply.outputs.map((file) => file.path)).toEqual(['main.js'])
    expect(reply.outputs[0]?.text).toContain('"worked"')
    expect(reply.outputs[0]?.text).toContain('Math.random')
  }, 60_000)

  it('answers an import outside the set in words, and a second build on the same worker still works', async () => {
    const { ask } = spawn()
    const failed = await ask(request(1, 'a.js', { 'a.js': 'import x from "left-pad"\nconsole.log(x)\n' }))
    expect(failed?.type).toBe('failed')
    if (failed?.type === 'failed') {
      expect(failed.problems[0]?.words).toContain('"left-pad"')
      expect(failed.problems[0]?.words).toContain('not in the set')
    }
    const built = await ask(request(2, 'b.js', { 'b.js': 'console.log("ok")\n' }))
    expect(built?.type).toBe('built')
  }, 60_000)

  it('reads no file outside the site it was given, however the import is spelled', async () => {
    const { ask } = spawn()
    for (const specifier of ['../../package.json', '/etc/passwd', 'file:///etc/passwd', 'https://example.invalid/x.js', 'node:fs']) {
      const reply = await ask(request(1, 'a.js', { 'a.js': `import x from "${specifier}"\nconsole.log(x)\n` }))
      expect(reply?.type, specifier).toBe('failed')
      expect(JSON.stringify(reply), specifier).not.toMatch(/"name": "orivon|root:x/)
    }
  }, 60_000)

  it('ignores a message that is not a build request, and answers nothing to it', async () => {
    const { worker, ask } = spawn()
    const heard: unknown[] = []
    worker.on('message', (data: unknown) => { heard.push(data) })
    worker.postMessage({ type: 'build', id: 'nope' })
    worker.postMessage('a string')
    const reply = await ask(request(3, 'a.js', { 'a.js': 'console.log(1)\n' }))
    expect(reply?.id).toBe(3)
    expect(heard).toHaveLength(1)
  }, 60_000)
})
