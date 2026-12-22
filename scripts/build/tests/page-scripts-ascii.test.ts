// test:changed reads src/packages/ src/builtin-agent/ scripts/build/
// Every page script the build makes is ASCII, so V8 keeps it at one byte a character. The preloads are the other scripts of that kind: the same step is a plugin of their build and fails it
// on a character outside ASCII (ascii-output-plugin.test.ts holds both).
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PREINSTALLED_PACKETS } from '../../../src/packages/preinstalled.js'
import { builtinAgentBundle } from '../bundles/builtin-agent-bundle.js'
import { pageScript } from '../bundles/page-script.js'
import { PACKAGES_DIR, packetContent } from '../bundles/preinstalled-sites-bundle.js'

const root = resolve(__dirname, '../../..')
const NON_ASCII = /[^\x00-\x7f]/u

describe('a page script', () => {
  let folder: string
  beforeAll(async () => { folder = await mkdtemp(join(tmpdir(), 'orivon-ascii-')) })
  afterAll(async () => { await rm(folder, { recursive: true, force: true }) })

  const built = async (source: string): Promise<string> => {
    await writeFile(join(folder, 'entry.js'), source)
    return await pageScript(folder, 'entry.js', 'page')
  }

  it('means what its source means with an astral character in a string, a template and a u regular expression', async () => {
    const source = 'const n = 1\nexport const result = ["a \u{1f600}", `${n} \u{1f600} \u2026`, /^[\u{1f600}]$/u.test("\u{1f600}"), (function () { return "\u{20000}" }).toString().includes("return")]\nglobalThis.result = result'
    const code = await built(source)
    expect(code).not.toMatch(NON_ASCII)
    const context: { result?: unknown } = {}
    runInNewContext(code, context)
    expect(JSON.parse(JSON.stringify(context.result))).toEqual(['a \u{1f600}', '1 \u{1f600} \u2026', true, true])
  }, 60_000)

  it('is refused for a tagged template whose raw text an escape would change, and keeps an ASCII one', async () => {
    await expect(built('globalThis.result = String.raw`\u{1f600}`')).rejects.toThrow(/tagged template/u)
    const context: { result?: unknown } = {}
    runInNewContext(await built('globalThis.result = String.raw`\\u{1f600}`'), context)
    expect(context.result).toBe('\\u{1f600}')
  }, 60_000)
})

describe('every page script the build ships', () => {
  const ascii = (name: string, code: string): void => {
    const at = code.search(NON_ASCII)
    expect(at === -1 ? '' : `${name}: ${JSON.stringify(code.slice(Math.max(0, at - 40), at + 40))}`).toBe('')
  }

  it.each(PREINSTALLED_PACKETS.map((listing) => listing.name))('of the package %s is ASCII', async (name) => {
    const content = await packetContent(root, PACKAGES_DIR, name)
    for (const [path, source] of Object.entries(content.scripts)) ascii(`${name}${path}`, await pageScript(root, source, 'orivonPacket'))
  }, 240_000)

  it('of the built-in agent is ASCII', async () => {
    const { files } = await builtinAgentBundle(root)
    const scripts = Object.entries(files).filter(([path]) => path.endsWith('.js'))
    expect(scripts.length).toBeGreaterThan(0)
    for (const [path, code] of scripts) ascii(`agent${path}`, Buffer.from(code as string).toString())
  }, 240_000)
})
