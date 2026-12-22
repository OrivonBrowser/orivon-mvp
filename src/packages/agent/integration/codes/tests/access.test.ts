import { describe, expect, it } from 'vitest'
import type { CodeHandle } from '../../../../../contracts/index.js'
import { createCodeAccess } from '../access.js'
import { moduleOf } from '../modules.js'
import { NO_CODE_COUNTS, idbCountStorage, openCodeCounter } from '../counts.js'
import { IDBFactory } from 'fake-indexeddb'
import { recordingHandle } from './fixture.js'
import { SITE, inFolder, workspace } from './site-support.js'

const handleFor = (code: string, names: readonly string[]): CodeHandle => ({ ...recordingHandle(names).handle, code }) as CodeHandle

async function begin (granted: Record<string, CodeHandle | null>, withPlan = true) {
  const counter = await openCodeCounter(idbCountStorage(new IDBFactory()))
  const asked: string[][] = []
  const access = createCodeAccess({
    use: async (codes) => { asked.push([...codes]); return codes.map((code) => granted[code] ?? null) },
    ...(withPlan ? { plan: async () => {} } : {})
  }, counter)
  return { access, asked, counter }
}

describe('what the agent may use at the start of a task', () => {
  it('asks the browser once for every code it asks to use, and makes tools only from the handles it is given', async () => {
    const { access, asked } = await begin({ IPFS_0_2: handleFor('IPFS_0_2', ['get', 'add']), WEB_FETCH_0_1: handleFor('WEB_FETCH_0_1', ['fetchText']) })
    const { tools, notAllowed } = await access.tools()
    expect(asked).toEqual([['WEB_FETCH_0_1', 'NAMES_0_2', 'IPFS_0_2', 'SWARM_0_4']])
    expect(tools.map((tool) => tool.name)).toEqual(['WEB_FETCH_0_1__fetchText', 'IPFS_0_2__get', 'IPFS_0_2__add', 'plan'])
    expect(notAllowed).toEqual(['NAMES_0_2', 'SWARM_0_4'])
  })

  it('gives a code the person refused no tool, and names it', async () => {
    const { access } = await begin({ IPFS_0_2: handleFor('IPFS_0_2', ['get']), NAMES_0_2: null })
    const { tools, notAllowed } = await access.tools()
    expect(tools.some((tool) => tool.name.startsWith('NAMES_0_2'))).toBe(false)
    expect(notAllowed).toContain('NAMES_0_2')
  })

  it('offers no tool at all, and no plan tool, when nothing is allowed', async () => {
    const { access } = await begin({})
    const { tools, notAllowed } = await access.tools()
    expect(tools).toEqual([])
    expect(notAllowed).toHaveLength(4)
  })

  it('offers the plan tool only beside tools of codes, and only when the host has a plan member', async () => {
    const without = await (await begin({ WEB_FETCH_0_1: handleFor('WEB_FETCH_0_1', ['fetchText']) }, false)).access.tools()
    expect(without.tools.map((tool) => tool.name)).toEqual(['WEB_FETCH_0_1__fetchText'])
  })

  it('lets the plan name the codes that have tools and no others', async () => {
    const { access } = await begin({ WEB_FETCH_0_1: handleFor('WEB_FETCH_0_1', ['fetchText']), SWARM_0_4: null })
    const plan = (await access.tools()).tools.find((tool) => tool.name === 'plan')
    expect(JSON.stringify(plan?.parameters)).toContain('"enum":["WEB_FETCH_0_1"]')
  })

  it('treats a browser that cannot answer, or a page with no surface, as nothing allowed', async () => {
    const counter = await openCodeCounter(idbCountStorage(new IDBFactory()))
    const failing = await createCodeAccess({ use: async () => { throw Object.assign(new Error('x'), { code: 'denied' }) } }, counter).tools()
    expect(failing.tools).toEqual([])
    expect(failing.notAllowed).toHaveLength(4)
    expect((await createCodeAccess(undefined, counter).tools()).tools).toEqual([])
  })

  it('counts the calls of the tools it makes under the code they belong to', async () => {
    const { access, counter } = await begin({ WEB_FETCH_0_1: handleFor('WEB_FETCH_0_1', ['fetchText']) })
    const tool = (await access.tools()).tools[0]
    await tool?.execute('c1', { url: 'https://example.com/' })
    await tool?.execute('c2', {})
    expect(counter.usage().calls['WEB_FETCH_0_1']).toMatchObject({ ok: 1, invalid: 1 })
    expect(counter.usage().calls['IPFS_0_2']).toEqual(NO_CODE_COUNTS.calls['IPFS_0_2'])
  })
})

describe('the tools of a site the agent keeps', () => {
  it('has no tool that looks at a site running, whatever the code holds: a grant of every function IPFS_0_2 defines gives its calls, the keep tool and the plan, and no check', async () => {
    const files = await workspace(inFolder('site/dist', SITE))
    const names = Object.keys(moduleOf('IPFS_0_2')?.functions ?? {})
    const counter = await openCodeCounter(idbCountStorage(new IDBFactory()))
    const granted = handleFor('IPFS_0_2', [...names, 'previewInspect', 'previewInspectFolder'])
    const access = createCodeAccess({ use: async (codes) => codes.map((code) => code === 'IPFS_0_2' ? granted : null), plan: async () => {} }, counter, undefined, files)
    const made = (await access.tools()).tools.map((tool) => tool.name)
    expect(made).toContain('keep_site')
    expect(made).toContain('IPFS_0_2__previewOpen')
    expect(made).not.toContain('check_site')
    expect(made.filter((name) => /inspect|check/i.test(name))).toEqual([])
  })
})

describe('the groups of a code that are off', () => {
  /** The handles of every code with a function of each group of the module, which is every group switched on. */
  const everything = (): Record<string, CodeHandle> => Object.fromEntries(['WEB_FETCH_0_1', 'NAMES_0_2', 'IPFS_0_2', 'SWARM_0_4'].map((code) => {
    const module = moduleOf(code)
    const first = Object.keys(module?.groups ?? {}).map((group) => Object.keys(module?.functions ?? {}).find((fn) => module?.functions[fn]?.group === group) ?? '')
    return [code, handleFor(code, first)]
  }))

  it('names each group of a code it holds that its handle has no function of, in the browser\'s words for the group', async () => {
    const { access } = await begin({ IPFS_0_2: handleFor('IPFS_0_2', ['get', 'previewOpen']) })
    const { off } = await access.tools()
    expect(off.filter((each) => each.code === 'IPFS_0_2')).toEqual([
      { code: 'IPFS_0_2', group: 'store', words: 'Keep files on this computer through IPFS' },
      { code: 'IPFS_0_2', group: 'publish', words: 'Publish files from this computer to the IPFS network' },
      { code: 'IPFS_0_2', group: 'address', words: 'Keep a lasting IPFS address for your site' }
    ])
  })

  it('names none when every group of every code is on', async () => {
    const { access } = await begin(everything())
    const { off, notAllowed } = await access.tools()
    expect(off).toEqual([])
    expect(notAllowed).toEqual([])
  })

  it('names every group of a code the person did not allow, beside the code in the list of those not allowed', async () => {
    const { access } = await begin({ ...everything(), SWARM_0_4: null })
    const { off, notAllowed } = await access.tools()
    expect(notAllowed).toEqual(['SWARM_0_4'])
    expect(off).toEqual([
      { code: 'SWARM_0_4', group: 'read', words: 'Read files from Swarm' },
      { code: 'SWARM_0_4', group: 'publish', words: 'Publish files to Swarm' },
      { code: 'SWARM_0_4', group: 'keep', words: 'Keep files on your Swarm node' }
    ])
  })

  it('does not take a function the code does not define for a group turned on', async () => {
    const { access } = await begin({ ...everything(), SWARM_0_4: handleFor('SWARM_0_4', ['get', 'upload']) })
    const stray = await begin({ ...everything(), SWARM_0_4: handleFor('SWARM_0_4', ['get', 'publish']) })
    const keep = { code: 'SWARM_0_4', group: 'keep', words: 'Keep files on your Swarm node' }
    expect((await access.tools()).off).toEqual([keep])
    expect((await stray.access.tools()).off).toEqual([{ code: 'SWARM_0_4', group: 'publish', words: 'Publish files to Swarm' }, keep])
  })

  it('reads the handles again at each task, so a group the person turned off between two shows as off at the second', async () => {
    const granted: Record<string, CodeHandle | null> = { ...everything() }
    const counter = await openCodeCounter(idbCountStorage(new IDBFactory()))
    const access = createCodeAccess({ use: async (codes) => codes.map((code) => granted[code] ?? null) }, counter)
    expect((await access.tools()).off).toEqual([])
    granted['IPFS_0_2'] = handleFor('IPFS_0_2', ['get', 'previewOpen', 'add', 'keyCreate'])
    expect((await access.tools()).off).toEqual([{ code: 'IPFS_0_2', group: 'publish', words: 'Publish files from this computer to the IPFS network' }])
  })

  it('names nothing when the browser cannot answer or the page has no surface: it knows nothing of the groups', async () => {
    const counter = await openCodeCounter(idbCountStorage(new IDBFactory()))
    expect((await createCodeAccess({ use: async () => { throw Object.assign(new Error('x'), { code: 'denied' }) } }, counter).tools()).off).toEqual([])
    expect((await createCodeAccess(undefined, counter).tools()).off).toEqual([])
  })
})

