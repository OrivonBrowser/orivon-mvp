import { describe, expect, it } from 'vitest'
import { MAX_STORED_BYTES } from '../../../builtin-agent/bounds.js'
import { assembleBundle } from '../assemble.js'
import type { EmbeddedBundle } from '../assemble.js'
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
  const made = async (): Promise<EmbeddedBundle> => await assembleBundle({ host: 'host()', panel: 'panel()' })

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

describe('the facts of the built-in agent', () => {
  it('know nothing until they are read, then hold the bundle state and the counts', async () => {
    const bundle = await assembleBundle({ host: 'host()', panel: 'panel()' })
    const facts = createBuiltInFacts({ bundle: () => bundle, usageCookie: async () => '2:512' })
    expect(facts.reading()).toEqual({ bundle: 'absent', bundleHash: null, conversations: null, storageBytes: null, tasks: null })
    await facts.refresh()
    expect(facts.reading()).toEqual({ bundle: 'matched', bundleHash: bundle.bundleHash, conversations: 2, storageBytes: 512, tasks: null })
  })

  it('hold the counts of the tasks, by how they ended, when the page states them', async () => {
    const bundle = await assembleBundle({ host: 'host()', panel: 'panel()' })
    const facts = createBuiltInFacts({ bundle: () => bundle, usageCookie: async () => '2:512:3,1,0,1,1,0,0,12,3400' })
    await facts.refresh()
    expect(facts.reading()).toMatchObject({ conversations: 2, tasks: { done: 3, stopped: 1, paused: 0, stepLimit: 1, tokenLimit: 1, failed: 0, running: 0, steps: 12, tokens: 3400 } })
  })

  it('report no counts for a session that was never made or a cookie that is not theirs', async () => {
    const bundle = await assembleBundle({ host: 'host()', panel: 'panel()' })
    const never = createBuiltInFacts({ bundle: () => bundle, usageCookie: async () => undefined })
    await never.refresh()
    expect(never.reading()).toMatchObject({ bundle: 'matched', conversations: null, storageBytes: null, tasks: null })
    const garbled = createBuiltInFacts({ bundle: () => bundle, usageCookie: async () => 'my secret question' })
    await garbled.refresh()
    expect(garbled.reading()).toMatchObject({ conversations: null, storageBytes: null })
  })
})
