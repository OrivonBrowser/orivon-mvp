import { describe, expect, it } from 'vitest'
import type { CodeHandle } from '../../../contracts/index.js'
import { createCodeAccess } from '../access.js'
import { NO_CODE_COUNTS, idbCountStorage, openCodeCounter } from '../counts.js'
import { IDBFactory } from 'fake-indexeddb'
import { recordingHandle } from './fixture.js'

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
    expect(asked).toEqual([['WEB_FETCH_0_1', 'NAMES_0_2', 'IPFS_0_2', 'SWARM_0_2']])
    expect(tools.map((tool) => tool.name)).toEqual(['WEB_FETCH_0_1__fetchText', 'IPFS_0_2__get', 'IPFS_0_2__add', 'plan'])
    expect(notAllowed).toEqual(['NAMES_0_2', 'SWARM_0_2'])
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
    const { access } = await begin({ WEB_FETCH_0_1: handleFor('WEB_FETCH_0_1', ['fetchText']), SWARM_0_2: null })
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
