import { describe, expect, it } from 'vitest'
import { MAX_STORED_BYTES } from '../../../packages/agent/integration/bounds.js'
import { assembleBundle } from '../assemble.js'
import type { EmbeddedBundle } from '../../shipped-bundle/assemble.js'
import { bundleStateOf, createBuiltInFacts, parseUsage } from '../facts.js'

describe('the counts the agent writes for a bug report', () => {
  it('are read from the form the page writes, and from nothing else', () => {
    expect(parseUsage('3:2048')).toEqual({ conversations: 3, bytes: 2048 })
    expect(parseUsage('0:0')).toEqual({ conversations: 0, bytes: 0 })
    expect(parseUsage('3:2048:5,2,1,1,0,1,0,40,9000')).toEqual({ conversations: 3, bytes: 2048, tasks: { done: 5, stopped: 2, paused: 1, stepLimit: 1, tokenLimit: 0, failed: 1, running: 0, steps: 40, tokens: 9000 } })
    expect(parseUsage(`40:${String(MAX_STORED_BYTES)}`)).toEqual({ conversations: 40, bytes: MAX_STORED_BYTES })
    for (const value of ['', '3', '3:', ':4', '-1:5', '1:-5', '1.5:2', '1:2:3', '1:2:3,4', '1:2:1,2,3,4,5,6,7,8', '1:2:1,2,3,4,5,6,7,8,9,10', '1:2:1,2,3,4,5,6,7,8,x', '1:2:1,2,3,4,5,6,7,8,-9', '1:2:1,2,3,4,5,6,7,8,9\n', 'a:b', '1234567890:1', '1:1234567890123', ' 1:2', '1:2\n', '{"conversations":1}']) expect(parseUsage(value), value).toBeNull()
  })
})

describe('whether the files the browser carries are the ones pinned at the build', () => {
  const made = async (): Promise<EmbeddedBundle> => await assembleBundle({ host: 'host()', panel: 'panel()', worker: 'worker()' })

  it('says matched for the files as the build left them, and gives their hash', async () => {
    const bundle = await made()
    expect(await bundleStateOf(() => bundle)).toEqual({ bundle: 'matched', bundleHash: bundle.bundleHash })
  })

  it('says mismatch for a changed file, a pin of another hash, or a file added after the build', async () => {
    const bundle = await made()
    const changed = { ...bundle, files: { ...bundle.files, '/host.js': 'steal()' } }
    expect((await bundleStateOf(() => changed)).bundle).toBe('mismatch')
    const forged = { ...bundle, bundleHash: `sha256:${'f'.repeat(64)}` }
    expect((await bundleStateOf(() => forged)).bundle).toBe('mismatch')
    const dropped: EmbeddedBundle = { ...bundle, files: Object.fromEntries(Object.entries(bundle.files).filter(([path]) => path !== '/panel.js')) }
    expect((await bundleStateOf(() => dropped)).bundle).toBe('mismatch')
  })

  it('says absent, and does not throw, when the build carried no files', async () => {
    expect(await bundleStateOf(() => { throw new Error('none') })).toEqual({ bundle: 'absent', bundleHash: null })
  })
})

const NO_EXPORTS = { saved: 0, cancelled: 0, refused: 0, failed: 0 }
const WORKSPACE = '4,5120,3,1,2,0,5,1,6,2,3,4,7,8'
const BUILDS = '7,2,3,0,1,0,4,5,6,8,9'
const CODES = '1,2,3,4,21,5,0,0,0,22,6,7,8,9,23,0,0,1,0,24,10,11,12'

describe('the facts of the built-in agent', () => {
  it('know nothing until they are read, then hold the bundle state and the counts', async () => {
    const bundle = await assembleBundle({ host: 'host()', panel: 'panel()', worker: 'worker()' })
    const facts = createBuiltInFacts({ bundle: () => bundle, usageCookie: async () => '2:512', exports: () => NO_EXPORTS })
    expect(facts.reading()).toEqual({ bundle: 'absent', bundleHash: null, conversations: null, storageBytes: null, tasks: null, workspace: null, builds: null, codes: null, exports: NO_EXPORTS })
    await facts.refresh()
    expect(facts.reading()).toEqual({ bundle: 'matched', bundleHash: bundle.bundleHash, conversations: 2, storageBytes: 512, tasks: null, workspace: null, builds: null, codes: null, exports: NO_EXPORTS })
  })

  it('hold the counts of the tasks, by how they ended, when the page states them', async () => {
    const bundle = await assembleBundle({ host: 'host()', panel: 'panel()', worker: 'worker()' })
    const facts = createBuiltInFacts({ bundle: () => bundle, usageCookie: async () => '2:512:3,1,0,1,1,0,0,12,3400', exports: () => NO_EXPORTS })
    await facts.refresh()
    expect(facts.reading()).toMatchObject({ conversations: 2, tasks: { done: 3, stopped: 1, paused: 0, stepLimit: 1, tokenLimit: 1, failed: 0, running: 0, steps: 12, tokens: 3400 } })
  })

  it('hold the counts of the workspace, and the saves as a folder the browser tallied, read afresh each time', async () => {
    const bundle = await assembleBundle({ host: 'host()', panel: 'panel()', worker: 'worker()' })
    let exports = NO_EXPORTS
    const facts = createBuiltInFacts({ bundle: () => bundle, usageCookie: async () => `2:512:3,1,0,1,1,0,0,12,3400:${WORKSPACE}`, exports: () => exports })
    await facts.refresh()
    expect(facts.reading().workspace).toEqual({ files: 4, bytes: 5120, checkpoints: 3, restores: 1, calls: { list_files: { ok: 2, error: 0 }, read_file: { ok: 5, error: 1 }, write_file: { ok: 6, error: 2 }, edit_file: { ok: 3, error: 4 }, search_files: { ok: 7, error: 8 } } })
    expect(facts.reading().exports).toEqual(NO_EXPORTS)
    exports = { saved: 1, cancelled: 0, refused: 0, failed: 0 }
    expect(facts.reading().exports).toEqual({ saved: 1, cancelled: 0, refused: 0, failed: 0 })
  })

  it('hold the counts of the builds, by how each ended and by template, when the page states them', async () => {
    const bundle = await assembleBundle({ host: 'host()', panel: 'panel()', worker: 'worker()' })
    const facts = createBuiltInFacts({ bundle: () => bundle, usageCookie: async () => `2:512:3,1,0,1,1,0,0,12,3400:${WORKSPACE}:${BUILDS}`, exports: () => NO_EXPORTS })
    await facts.refresh()
    expect(facts.reading().builds).toEqual({
      endings: { ok: 7, import: 2, source: 3, check: 0, time: 1, files: 0, bytes: 4, refused: 5, failed: 6 },
      templates: { static: 8, app: 9 }
    })
  })

  it('hold the counts of the calls of codes and of the plans, by code and by how each ended', async () => {
    const bundle = await assembleBundle({ host: 'host()', panel: 'panel()', worker: 'worker()' })
    const facts = createBuiltInFacts({ bundle: () => bundle, usageCookie: async () => `2:512:3,1,0,1,1,0,0,12,3400:${WORKSPACE}:${BUILDS}:${CODES}`, exports: () => NO_EXPORTS })
    await facts.refresh()
    expect(facts.reading().codes).toEqual({
      calls: {
        WEB_FETCH_0_1: { ok: 1, invalid: 2, denied: 3, failed: 4, declined: 21 },
        NAMES_0_2: { ok: 5, invalid: 0, denied: 0, failed: 0, declined: 22 },
        IPFS_0_2: { ok: 6, invalid: 7, denied: 8, failed: 9, declined: 23 },
        SWARM_0_4: { ok: 0, invalid: 0, denied: 1, failed: 0, declined: 24 }
      },
      plans: { allowed: 10, declined: 11, failed: 12 }
    })
  })

  it('report no counts for a session that was never made or a cookie that is not theirs', async () => {
    const bundle = await assembleBundle({ host: 'host()', panel: 'panel()', worker: 'worker()' })
    const never = createBuiltInFacts({ bundle: () => bundle, usageCookie: async () => undefined, exports: () => NO_EXPORTS })
    await never.refresh()
    expect(never.reading()).toMatchObject({ bundle: 'matched', conversations: null, storageBytes: null, tasks: null })
    const garbled = createBuiltInFacts({ bundle: () => bundle, usageCookie: async () => 'my secret question', exports: () => NO_EXPORTS })
    await garbled.refresh()
    expect(garbled.reading()).toMatchObject({ conversations: null, storageBytes: null })
  })
})
