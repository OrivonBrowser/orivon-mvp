import { IDBFactory } from 'fake-indexeddb'
import * as esbuild from 'esbuild-wasm'
import { validateToolArguments } from '@earendil-works/pi-ai'
import type { AgentTool } from '@earendil-works/pi-agent-core'
import { afterAll, describe, expect, it } from 'vitest'
import { fileURLToPath } from 'node:url'
import { curatedTexts } from '../../../../../../scripts/build/bundles/agent-build-data.js'
import { MAX_FILE_BYTES } from '../../workspace/bounds.js'
import { openWorkspaceStore } from '../../workspace/store.js'
import type { WorkspaceStore } from '../../workspace/store.js'
import { MAX_BUILD_OUTPUT_BYTES, MAX_BUILD_OUTPUT_FILES } from '../bounds.js'
import type { BuildClient, BuildResult } from '../client.js'
import { buildCountsOf } from '../counts.js'
import { checkCurated } from '../curated-set.js'
import { runBuild } from '../run.js'
import { createBuildTools } from '../tools.js'

const ROOT = fileURLToPath(new URL('../../../../../../', import.meta.url))

afterAll(async () => { await esbuild.stop() })

/** A client over the real bundler and the real files of the set, in this thread: what the worker does, without the worker. */
const set = checkCurated(curatedTexts(ROOT))

const real: BuildClient = {
  build: async (entry, files) => {
    const outcome = await runBuild(esbuild, { entry, files, curated: await set })
    return outcome.ok ? { kind: 'built', outputs: outcome.outputs, warnings: outcome.warnings } : { kind: 'failed', problems: outcome.problems }
  }
}

const saying = (result: BuildResult): BuildClient => ({ build: async () => result })

interface Run {
  readonly store: WorkspaceStore
  readonly step: { current: number }
  readonly call: (name: string, args: Record<string, unknown>) => Promise<{ readonly text: string, readonly isError: boolean }>
}

async function begin (client: BuildClient = real): Promise<Run> {
  const store = await openWorkspaceStore(new IDBFactory(), () => 1)
  const step = { current: 1 }
  const tools = createBuildTools(store, { task: 't1', note: 'Make a site', step: () => step.current }, client)
  return {
    store,
    step,
    call: async (name, args) => {
      const tool = tools.find((each: AgentTool<any>) => each.name === name)
      if (tool === undefined) throw new Error(`no tool ${name}`)
      const valid = validateToolArguments(tool, { type: 'toolCall', id: 'c1', name, arguments: args as never })
      const result = await tool.execute('c1', valid)
      const block = result.content[0]
      return { text: block?.type === 'text' ? block.text : '', isError: result.isError === true }
    }
  }
}

const pathsOf = async (run: Run): Promise<string[]> => (await run.store.files()).map((file) => file.path)
const write = async (run: Run, path: string, text: string): Promise<void> => {
  await run.store.change(path, () => ({ ok: true, text }), { task: 't0', step: 0, note: 'seed' })
}

describe('the tools that make a site', () => {
  it('are two, each with a schema the loop can validate', async () => {
    const run = await begin()
    const tools = createBuildTools(run.store, { task: 't', note: 'n', step: () => 1 }, real)
    expect(tools.map((tool) => tool.name)).toEqual(['new_site', 'build'])
    for (const tool of tools) expect(JSON.stringify(tool.parameters).length).toBeLessThan(16_000)
    expect(tools[1]?.description).toContain('preact, preact/hooks')
  })
})

describe('new_site', () => {
  it('writes the files of a template into a folder that does not exist yet, and says what to do next', async () => {
    const run = await begin()
    const result = await run.call('new_site', { template: 'app', folder: 'mysite' })
    expect(result.isError).toBe(false)
    expect(result.text).toContain('mysite')
    expect(result.text).toContain('call build')
    expect(await pathsOf(run)).toEqual(['mysite/index.html', 'mysite/site.json', 'mysite/src/main.jsx', 'mysite/style.css'])
    expect(await run.store.read('mysite/site.json')).toContain('src/main.jsx')
  })

  it('writes a static page, whose site.json has nothing to bundle', async () => {
    const run = await begin()
    await run.call('new_site', { template: 'static', folder: 'page' })
    expect(await pathsOf(run)).toEqual(['page/index.html', 'page/site.json', 'page/style.css'])
    expect(JSON.parse((await run.store.read('page/site.json')) ?? 'x')).toEqual({})
  })

  it('takes the checkpoint of the step before it writes, so the whole template can be taken back', async () => {
    const run = await begin()
    await write(run, 'keep.txt', 'mine')
    await run.call('new_site', { template: 'static', folder: 'page' })
    const [newest] = await run.store.checkpoints()
    expect(newest).toMatchObject({ kind: 'step', task: 't1', step: 1, added: 3, changed: 0, removed: 0 })
    await run.store.restore(newest?.seq ?? 0)
    expect(await pathsOf(run)).toEqual(['keep.txt'])
  })

  it('refuses a folder that holds a file, anywhere below it, and writes nothing', async () => {
    const run = await begin()
    await write(run, 'mysite/deep/notes.txt', 'mine')
    const before = (await run.store.checkpoints()).length
    const result = await run.call('new_site', { template: 'static', folder: 'mysite' })
    expect(result.isError).toBe(true)
    expect(result.text).toContain('already holds files')
    expect(await pathsOf(run)).toEqual(['mysite/deep/notes.txt'])
    expect((await run.store.checkpoints()).length).toBe(before)
  })

  it('refuses a folder with the name of a file, a folder too deep for the template, and a path the workspace refuses', async () => {
    const run = await begin()
    await write(run, 'taken', 'a file')
    for (const folder of ['taken', 'a/b/c/d/e', '../out', '/abs', 'a//b', 'C:/x']) {
      const result = await run.call('new_site', { template: 'app', folder })
      expect(result.isError, folder).toBe(true)
    }
    expect(await pathsOf(run)).toEqual(['taken'])
  })

  it('refuses a template it does not have before it runs, and writes nothing', async () => {
    const run = await begin()
    await expect(run.call('new_site', { template: 'blog', folder: 'x' })).rejects.toThrow()
    expect(await pathsOf(run)).toEqual([])
  })

  it('is refused when a call at the same moment has made the folder not empty', async () => {
    const run = await begin()
    const [one, other] = await Promise.all([run.call('new_site', { template: 'static', folder: 'x' }), run.call('new_site', { template: 'app', folder: 'x' })])
    expect([one.isError, other.isError].filter(Boolean).length).toBe(1)
    expect((await pathsOf(run)).every((path) => path.startsWith('x/'))).toBe(true)
    const files = await pathsOf(run)
    expect(files.length === 3 || files.length === 4).toBe(true)
  })
})

describe('build', () => {
  it('copies a static page into dist, without site.json, and replaces what dist held', async () => {
    const run = await begin()
    await run.call('new_site', { template: 'static', folder: 'page' })
    await write(run, 'page/dist/stale.html', 'old')
    const result = await run.call('build', { folder: 'page' })
    expect(result.isError).toBe(false)
    expect(result.text).toContain('page/dist')
    expect(await pathsOf(run)).toEqual(['page/dist/index.html', 'page/dist/style.css', 'page/index.html', 'page/site.json', 'page/style.css'])
    expect(await run.store.read('page/dist/index.html')).toBe(await run.store.read('page/index.html'))
  })

  it('bundles the client-side template with preact into dist, and leaves its sources out', async () => {
    const run = await begin()
    await run.call('new_site', { template: 'app', folder: 'mysite' })
    run.step.current = 2
    const result = await run.call('build', { folder: 'mysite' })
    expect(result.isError, result.text).toBe(false)
    expect(await pathsOf(run)).toEqual(['mysite/dist/index.html', 'mysite/dist/main.js', 'mysite/dist/style.css', 'mysite/index.html', 'mysite/site.json', 'mysite/src/main.jsx', 'mysite/style.css'])
    const script = (await run.store.read('mysite/dist/main.js')) ?? ''
    expect(script).toContain('Press')
    expect(script).toContain('You pressed the button')
    expect(script).not.toMatch(/from ["']preact["']/)
    expect(await run.store.read('mysite/dist/index.html')).toContain('src="main.js"')
  })

  it('fails an import outside the set in words that name the package and say it is not in the set, and writes nothing', async () => {
    const run = await begin()
    await run.call('new_site', { template: 'app', folder: 'mysite' })
    await write(run, 'mysite/src/main.jsx', 'import _ from "lodash"\nconsole.log(_)\n')
    const before = [await pathsOf(run), (await run.store.checkpoints()).length] as const
    run.step.current = 2
    const result = await run.call('build', { folder: 'mysite' })
    expect(result.isError).toBe(true)
    expect(result.text).toContain('"lodash"')
    expect(result.text).toContain('not in the set')
    expect(result.text).toContain('nothing was written')
    expect([await pathsOf(run), (await run.store.checkpoints()).length]).toEqual(before)
  })

  it('leaves what dist held in place when the build fails', async () => {
    const run = await begin()
    await run.call('new_site', { template: 'app', folder: 'mysite' })
    run.step.current = 2
    await run.call('build', { folder: 'mysite' })
    const built = await run.store.read('mysite/dist/main.js')
    await write(run, 'mysite/src/main.jsx', 'const x = (\n')
    run.step.current = 3
    const failed = await run.call('build', { folder: 'mysite' })
    expect(failed.isError).toBe(true)
    expect(failed.text).toMatch(/src\/main\.jsx:\d+:\d+/)
    expect(await run.store.read('mysite/dist/main.js')).toBe(built)
  })

  it('takes a checkpoint before it writes dist, holding the folder as it was', async () => {
    const run = await begin()
    await run.call('new_site', { template: 'app', folder: 'mysite' })
    run.step.current = 2
    await run.call('build', { folder: 'mysite' })
    const [newest] = await run.store.checkpoints()
    expect(newest).toMatchObject({ kind: 'step', step: 2, added: 3, removed: 0 })
    expect(newest?.paths.added).toEqual(['mysite/dist/index.html', 'mysite/dist/main.js', 'mysite/dist/style.css'])
    await run.store.restore(newest?.seq ?? 0)
    expect((await pathsOf(run)).some((path) => path.includes('/dist/'))).toBe(false)
  })

  it('builds the same site twice and changes nothing the second time', async () => {
    const run = await begin()
    await run.call('new_site', { template: 'app', folder: 'mysite' })
    run.step.current = 2
    await run.call('build', { folder: 'mysite' })
    const count = (await run.store.checkpoints()).length
    run.step.current = 3
    const again = await run.call('build', { folder: 'mysite' })
    expect(again.text).toContain('nothing changed')
    expect((await run.store.checkpoints()).length).toBe(count)
  })

  it('refuses a folder with no files, a folder name the workspace refuses, and a site.json it cannot read', async () => {
    const run = await begin()
    expect((await run.call('build', { folder: 'nothing' })).text).toContain('There are no files in "nothing"')
    for (const folder of ['../x', '/etc', 'a\\b', '']) expect((await run.call('build', { folder })).isError, folder).toBe(true)
    await write(run, 'bad/site.json', '{ not json')
    await write(run, 'bad/index.html', 'x')
    const result = await run.call('build', { folder: 'bad' })
    expect(result.isError).toBe(true)
    expect(result.text).toContain('site.json is not valid JSON')
    await write(run, 'worse/site.json', '{"entry": "../../x.js"}')
    expect((await run.call('build', { folder: 'worse' })).isError).toBe(true)
  })

  it('treats a folder with no site.json as a site with nothing to bundle', async () => {
    const run = await begin()
    await write(run, 'plain/index.html', '<p>hi</p>')
    await write(run, 'plain/script.js', 'console.log(1)')
    expect((await run.call('build', { folder: 'plain' })).isError).toBe(false)
    expect(await pathsOf(run)).toEqual(['plain/dist/index.html', 'plain/dist/script.js', 'plain/index.html', 'plain/script.js'])
  })

  it('refuses to write one file of dist twice, when the entry\'s style sheet has the name of a file of the site', async () => {
    const run = await begin()
    await write(run, 'site/site.json', '{"entry": "src/main.js"}')
    await write(run, 'site/src/main.js', 'import "./a.css"\n')
    await write(run, 'site/src/a.css', 'body { color: red }')
    await write(run, 'site/main.css', 'body {}')
    const clash = await run.call('build', { folder: 'site' })
    expect(clash.isError).toBe(true)
    expect(clash.text).toContain('twice')
    expect((await pathsOf(run)).some((path) => path.startsWith('site/dist/'))).toBe(false)
  })
})

describe('the bounds of a build', () => {
  it('stops a build that took too long, says so, and writes nothing', async () => {
    const run = await begin(saying({ kind: 'time' }))
    await run.call('new_site', { template: 'app', folder: 'mysite' })
    const count = (await run.store.checkpoints()).length
    const result = await run.call('build', { folder: 'mysite' })
    expect(result.isError).toBe(true)
    expect(result.text).toContain('took longer than 30 seconds')
    expect((await pathsOf(run)).some((path) => path.includes('/dist/'))).toBe(false)
    expect((await run.store.checkpoints()).length).toBe(count)
  })

  it('refuses a build that would write more files than the bound, naming the bound', async () => {
    const outputs = Array.from({ length: MAX_BUILD_OUTPUT_FILES + 1 }, (_, at) => ({ path: `f${String(at)}.js`, text: 'x' }))
    const run = await begin(saying({ kind: 'built', outputs, warnings: [] }))
    await run.call('new_site', { template: 'app', folder: 'mysite' })
    const result = await run.call('build', { folder: 'mysite' })
    expect(result.isError).toBe(true)
    expect(result.text).toContain(`at most ${String(MAX_BUILD_OUTPUT_FILES)}`)
    expect((await pathsOf(run)).some((path) => path.includes('/dist/'))).toBe(false)
  })

  it('refuses a build that would write more bytes than the bound, naming the bound', async () => {
    const outputs = Array.from({ length: 9 }, (_, at) => ({ path: `f${String(at)}.js`, text: 'x'.repeat(MAX_BUILD_OUTPUT_BYTES / 8) }))
    const run = await begin(saying({ kind: 'built', outputs, warnings: [] }))
    await run.call('new_site', { template: 'app', folder: 'mysite' })
    const result = await run.call('build', { folder: 'mysite' })
    expect(result.isError).toBe(true)
    expect(result.text).toContain(`at most ${String(MAX_BUILD_OUTPUT_BYTES)}`)
  })

  it('answers a worker that did not answer as a failed build, in words, and writes nothing', async () => {
    const run = await begin(saying({ kind: 'crashed' }))
    await run.call('new_site', { template: 'app', folder: 'mysite' })
    const result = await run.call('build', { folder: 'mysite' })
    expect(result.isError).toBe(true)
    expect(result.text).toContain('could not run')
  })

  it('shows the workspace\'s own words and writes nothing when a built file does not fit the workspace', async () => {
    const run = await begin(saying({ kind: 'built', outputs: [{ path: 'main.js', text: 'x'.repeat(MAX_FILE_BYTES + 1) }], warnings: [] }))
    await run.call('new_site', { template: 'app', folder: 'mysite' })
    const count = (await run.store.checkpoints()).length
    const result = await run.call('build', { folder: 'mysite' })
    expect(result.isError).toBe(true)
    expect(result.text).toContain('Nothing was written.')
    expect(result.text).toContain('128 KiB')
    expect((await run.store.checkpoints()).length).toBe(count)
  })

  it('tells a worker\'s failed check as a check, and an import as an import', async () => {
    const check = await begin(saying({ kind: 'failed', problems: [{ kind: 'check', words: 'The bundler could not start: its module is not the one that was pinned. Nothing was built.' }] }))
    await check.call('new_site', { template: 'app', folder: 'mysite' })
    expect((await check.call('build', { folder: 'mysite' })).text).toContain('not the one that was pinned')
    expect(buildCountsOf(await check.store.tallies()).endings.check).toBe(1)
  })
})

describe('what is counted', () => {
  it('counts the templates used and how each build ended, and nothing else', async () => {
    const run = await begin()
    await run.call('new_site', { template: 'app', folder: 'a' })
    await run.call('new_site', { template: 'static', folder: 'b' })
    await run.call('new_site', { template: 'static', folder: 'a' })
    await run.call('build', { folder: 'a' })
    await run.call('build', { folder: 'b' })
    await write(run, 'a/src/main.jsx', 'import x from "left-pad"\n')
    await run.call('build', { folder: 'a' })
    await run.call('build', { folder: 'nothing' })
    const counts = buildCountsOf(await run.store.tallies())
    expect(counts.templates).toEqual({ static: 1, app: 1 })
    expect(counts.endings).toEqual({ ok: 2, import: 1, source: 0, check: 0, time: 0, files: 0, bytes: 0, refused: 1, failed: 0 })
    expect(JSON.stringify(await run.store.tallies())).not.toMatch(/left-pad|main\.jsx/)
  })
})
