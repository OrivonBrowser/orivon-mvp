import { describe, expect, it, vi } from 'vitest'
import { budgetKey, throughKey } from '../settings/web3sites/web3sites-model.js'
import { Web3sitesPart } from '../settings/web3sites/web3sites-part.js'
import type { OrivonInternal } from '../shared/bridge.js'

const ROW = { code: 'LLM_0_1', group: 'respond' }
const SITE = 'https://chat.eth'

describe('Web3sitesPart.setBudget', () => {
  it('names the site, the module\'s code, the group and the number, and reads the list again', async () => {
    const request = vi.fn(async (_domain: string, command: { type: string }) => command.type === 'list' ? { apps: [], identity: 'keychain' } : { ok: true })
    const apps = new Web3sitesPart({ request } as unknown as OrivonInternal, () => {})

    await apps.setBudget(SITE, ROW, 50_000)

    expect(request).toHaveBeenCalledWith('apps', { type: 'setBudget', origin: SITE, code: 'LLM_0_1', group: 'respond', dailyBudget: 50_000 })
    expect(request.mock.calls.map(([, command]) => (command as { type: string }).type)).toEqual(['setBudget', 'list'])
    expect(apps.budgetRefused.size).toBe(0)
    expect(apps.budgetBusy.size).toBe(0)
  })

  it('remembers a change main refused, or that failed, until the next try', async () => {
    const request = vi.fn(async (_domain: string, command: { type: string }): Promise<unknown> => command.type === 'list' ? { apps: [], identity: 'keychain' } : { ok: false })
    const apps = new Web3sitesPart({ request } as unknown as OrivonInternal, () => {})
    await apps.setBudget(SITE, ROW, 50_000)
    expect(apps.budgetRefused.has(budgetKey(SITE, ROW))).toBe(true)

    request.mockImplementation(async (_domain: string, command: { type: string }): Promise<unknown> => command.type === 'list' ? { apps: [], identity: 'keychain' } : { ok: true })
    await apps.setBudget(SITE, ROW, 50_000)
    expect(apps.budgetRefused.size).toBe(0)

    request.mockImplementation(async (_domain: string, command: { type: string }): Promise<unknown> => { if (command.type === 'list') return { apps: [], identity: 'keychain' }; throw new Error('closed') })
    await apps.setBudget(SITE, ROW, 50_000)
    expect(apps.budgetRefused.has(budgetKey(SITE, ROW))).toBe(true)
  })

  it('holds the row while a change is under way, so a second press does not cross the first', async () => {
    let answer: (value: unknown) => void = () => {}
    const request = vi.fn(async (_domain: string, command: { type: string }): Promise<unknown> => command.type === 'list' ? { apps: [], identity: 'keychain' } : await new Promise((resolve) => { answer = resolve }))
    const apps = new Web3sitesPart({ request } as unknown as OrivonInternal, () => {})
    const first = apps.setBudget(SITE, ROW, 50_000)
    expect(apps.budgetBusy.has(budgetKey(SITE, ROW))).toBe(true)
    await apps.setBudget(SITE, ROW, 60_000)
    expect(request.mock.calls.filter(([, command]) => (command as { type: string }).type === 'setBudget')).toHaveLength(1)
    answer({ ok: true })
    await first
    expect(apps.budgetBusy.size).toBe(0)
  })
})

describe('Web3sitesPart.setThroughBudget', () => {
  const list = { apps: [], identity: 'keychain' }

  it('names the site, the metered group\'s code and group and the number, never an integration, and reads the list again', async () => {
    const request = vi.fn(async (_domain: string, command: { type: string }) => command.type === 'list' ? list : { ok: true })
    const apps = new Web3sitesPart({ request } as unknown as OrivonInternal, () => {})

    await apps.setThroughBudget(SITE, ROW, 30_000)

    expect(request).toHaveBeenCalledWith('apps', { type: 'setBudgetThrough', origin: SITE, code: 'LLM_0_1', group: 'respond', dailyBudget: 30_000 })
    expect(request.mock.calls.map(([, command]) => (command as { type: string }).type)).toEqual(['setBudgetThrough', 'list'])
    expect(apps.budgetRefused.size).toBe(0)
    expect(apps.budgetBusy.size).toBe(0)
  })

  it('keeps its busy and refused marks apart from the site\'s own limit of the same group', async () => {
    expect(throughKey(SITE, ROW)).not.toBe(budgetKey(SITE, ROW))
    const request = vi.fn(async (_domain: string, command: { type: string }): Promise<unknown> => command.type === 'list' ? list : { ok: false })
    const apps = new Web3sitesPart({ request } as unknown as OrivonInternal, () => {})
    await apps.setThroughBudget(SITE, ROW, 30_000)
    expect(apps.budgetRefused.has(throughKey(SITE, ROW))).toBe(true)
    expect(apps.budgetRefused.has(budgetKey(SITE, ROW))).toBe(false)
  })

  it('remembers a change main refused, or that failed, until the next try', async () => {
    const request = vi.fn(async (_domain: string, command: { type: string }): Promise<unknown> => command.type === 'list' ? list : { ok: false })
    const apps = new Web3sitesPart({ request } as unknown as OrivonInternal, () => {})
    await apps.setThroughBudget(SITE, ROW, 30_000)
    expect(apps.budgetRefused.has(throughKey(SITE, ROW))).toBe(true)
    request.mockImplementation(async (_domain: string, command: { type: string }): Promise<unknown> => command.type === 'list' ? list : { ok: true })
    await apps.setThroughBudget(SITE, ROW, 30_000)
    expect(apps.budgetRefused.size).toBe(0)
    request.mockImplementation(async (_domain: string, command: { type: string }): Promise<unknown> => { if (command.type === 'list') return list; throw new Error('closed') })
    await apps.setThroughBudget(SITE, ROW, 30_000)
    expect(apps.budgetRefused.has(throughKey(SITE, ROW))).toBe(true)
  })

  it('holds the line while a change is under way, so a second press does not cross the first', async () => {
    let answer: (value: unknown) => void = () => {}
    const request = vi.fn(async (_domain: string, command: { type: string }): Promise<unknown> => command.type === 'list' ? list : await new Promise((resolve) => { answer = resolve }))
    const apps = new Web3sitesPart({ request } as unknown as OrivonInternal, () => {})
    const first = apps.setThroughBudget(SITE, ROW, 30_000)
    expect(apps.budgetBusy.has(throughKey(SITE, ROW))).toBe(true)
    await apps.setThroughBudget(SITE, ROW, 40_000)
    expect(request.mock.calls.filter(([, command]) => (command as { type: string }).type === 'setBudgetThrough')).toHaveLength(1)
    answer({ ok: true })
    await first
    expect(apps.budgetBusy.size).toBe(0)
  })
})
