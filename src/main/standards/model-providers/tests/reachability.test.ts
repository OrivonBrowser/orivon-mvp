// The model library ships more than this browser uses: sign-in flows, a catalogue of every vendor, and two providers that present another program's
// client id to a service. What the main process is built from must carry none of that. This builds the bridge the way the main process is built
// and looks for the marks of each.
import { readdirSync, readFileSync } from 'node:fs'
import { isBuiltin } from 'node:module'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { build } from 'vite'
import { createPiRunner } from '../pi-bridge.js'

const HERE = join(import.meta.dirname, '..')
/** Parts of the library the browser never registers: where each is spelled out in its source. */
const MARKS: ReadonlyArray<readonly [string, string]> = [
  ['the Anthropic sign-in (another program\'s client id)', 'OWQxYzI1MGEtZTYxYi00NGQ5LTg4ZWQtNTk0NGQxOTYyZjVl'],
  ['the Anthropic sign-in address', 'platform.claude.com/v1/oauth/token'],
  ['the legacy Codex provider', 'chatgpt.com/backend-api'],
  ['the Claude Code identity', "You are Claude Code, Anthropic's official CLI for Claude."]
]

interface Chunk {
  readonly entry: boolean
  readonly code: string
}

async function chunksOf (entry: string): Promise<Chunk[]> {
  const output = await build({
    configFile: false,
    logLevel: 'silent',
    ssr: { noExternal: true },
    build: { write: false, minify: false, ssr: entry, rollupOptions: { external: (id: string) => id === 'electron' || isBuiltin(id) } }
  })
  const bundles = Array.isArray(output) ? output : [output]
  return bundles.flatMap((bundle) => 'output' in bundle ? bundle.output : []).flatMap((file) => file.type === 'chunk' ? [{ entry: file.isEntry, code: file.code }] : [])
}

describe('what the main process carries of the model library', () => {
  it.each(MARKS)('does not carry %s', { timeout: 180_000 }, async (_name, mark) => {
    expect(await bundled()).not.toContain(mark)
  })

  it('carries the OpenAI-compatible API it speaks', { timeout: 180_000 }, async () => {
    expect(await bundled()).toContain('chat.completions')
  })

  it('carries the Responses API the ChatGPT plan speaks', { timeout: 180_000 }, async () => {
    expect(await bundled()).toContain('responses.create')
  })

  it('imports nothing of the library but its core and the two APIs it speaks, from one file', () => {
    const importers = readdirSync(HERE).filter((name) => name.endsWith('.ts')).filter((name) => /(?:from|import\()\s*'@earendil-works\//.test(readFileSync(join(HERE, name), 'utf8')))
    expect(importers).toEqual(['pi-bridge.ts'])
    const specifiers = [...readFileSync(join(HERE, 'pi-bridge.ts'), 'utf8').matchAll(/(?:from|import\()\s*'(@earendil-works\/[^']+)'/g)].map((match) => match[1])
    expect(new Set(specifiers)).toEqual(new Set(['@earendil-works/pi-ai', '@earendil-works/pi-ai/api/openai-completions.lazy', '@earendil-works/pi-ai/api/openai-responses.lazy']))
  })

  it('keeps the library out of the chunk the main process starts from, so it is read when a connection is first asked', { timeout: 180_000 }, async () => {
    const chunks = await chunksOf(join(HERE, 'pi-bridge.ts'))
    const library = chunks.filter((chunk) => chunk.code.includes('class InMemoryCredentialStore'))
    expect(library.length, 'the library is in the bundle').toBeGreaterThan(0)
    expect(library.some((chunk) => chunk.entry), 'but not in the chunk that starts first').toBe(false)
  })

  it('registers no provider of its own accord', () => {
    expect(createPiRunner().providers()).toEqual([])
  })
})

let cached: Promise<string> | undefined
async function bundled (): Promise<string> {
  cached ??= chunksOf(join(HERE, 'pi-bridge.ts')).then((chunks) => chunks.map((chunk) => chunk.code).join('\n'))
  return await cached
}
