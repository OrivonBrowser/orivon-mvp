import { describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import type { Integration } from '../../../contracts/index.js'
import { integrationsDomain } from '../integrations-domain.js'
import type { IntegrationsDomainDeps } from '../integrations-domain.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import type { ModuleFacts, PageList } from '../page-rows.js'
import { entriesOf } from '../../../integrations/registry-model.js'
import { builtIn, installed, profile } from './support.js'

const caller = { page: 'settings' as const, contents: {} as WebContents }
const MODULES: readonly ModuleFacts[] = [{ code: 'IPFS_0_1', title: 'IPFS', kind: 'network-node' }]

function open (): IntegrationsService {
  const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  service.seedBuiltIns([builtIn('ipfs-node', 'network-node', 'IPFS_0_1'), builtIn('swarm-node', 'network-node', 'IPFS_0_1'), builtIn('ens', 'name-resolution', '.eth')])
  return service
}

function domainOver (service: IntegrationsService, extra: Partial<IntegrationsDomainDeps> = {}) {
  const remove: IntegrationsDomainDeps['remove'] = async (id) => {
    const result = service.uninstall(id)
    return result.ok ? { ok: true, bundleReleased: false } : { ok: false, reason: result.reason === 'unknown-entry' ? 'unknown' : result.reason as 'built-in' }
  }
  const domain = integrationsDomain({ service, modules: MODULES, remove, ...extra })
  return async (command: unknown): Promise<unknown> => await domain.handle(command, caller)
}

const listOf = async (ask: (command: unknown) => Promise<unknown>): Promise<PageList> => await ask({ type: 'list' }) as PageList

describe('the integrations domain: choosing an AI agent', () => {
  const helper: Integration = { type: 'ai-agent', id: 'helper', name: 'Helper', entry: 'agent.html', panel: 'panel.html' }
  const second: Integration = { type: 'ai-agent', id: 'second', name: 'Second', entry: 'agent.html', panel: 'panel.html' }
  const SECOND = { id: 'https://other.example#second', key: 'ai-agent' }

  function withTwo (): IntegrationsService {
    const service = open()
    expect(service.install(installed(helper, 'ai-agent')).ok).toBe(true)
    expect(service.install(installed(second, 'ai-agent', 'https://other.example')).ok).toBe(true)
    return service
  }

  it('hands a switch on and a Make default of an agent to the question that asks first, and changes nothing itself', async () => {
    const service = withTwo()
    const useAgent = vi.fn(async () => ({ ok: false as const, reason: 'declined' as const, detail: 'Helper stays as it was: you did not replace it.' }))
    const ask = domainOver(service, { useAgent })
    expect(await ask({ type: 'setState', ...SECOND, state: 'on' })).toEqual({ ok: false, reason: 'declined', detail: 'Helper stays as it was: you did not replace it.' })
    expect(await ask({ type: 'makeDefault', ...SECOND })).toMatchObject({ ok: false, reason: 'declined' })
    expect(useAgent).toHaveBeenCalledTimes(2)
    expect(useAgent).toHaveBeenCalledWith(SECOND, caller)
    expect(entriesOf(service.entries(), 'ai-agent', 'ai-agent').map((row) => [row.name, row.state])).toEqual([['Helper', 'on'], ['Second', 'idle']])
  })

  it('asks nothing to switch an agent off, and chooses one like any exclusive row in a build with no question', async () => {
    const service = withTwo()
    const useAgent = vi.fn(async () => ({ ok: true as const }))
    const ask = domainOver(service, { useAgent })
    expect(await ask({ type: 'setState', id: 'https://site.example#helper', key: 'ai-agent', state: 'off' })).toEqual({ ok: true })
    expect(useAgent).not.toHaveBeenCalled()
    expect(await domainOver(service)({ type: 'makeDefault', ...SECOND })).toEqual({ ok: true })
    expect(entriesOf(service.entries(), 'ai-agent', 'ai-agent').map((row) => [row.name, row.state])).toEqual([['Helper', 'off'], ['Second', 'on']])
  })
})

describe('the integrations domain: the switch for AI agents', () => {
  const switchOf = (on: boolean, accepts = true): NonNullable<IntegrationsDomainDeps['agentSwitch']> & { now: () => boolean } => {
    const state = { on }
    return { now: () => state.on, get: () => state.on, set: (next) => { if (accepts) state.on = next; return accepts } }
  }

  it('lists whether AI agents are on when the build has the switch, and says nothing of it when it has not', async () => {
    expect(await listOf(domainOver(open(), { agentSwitch: switchOf(true) }))).toMatchObject({ agentsOn: true })
    expect(await listOf(domainOver(open(), { agentSwitch: switchOf(false) }))).toMatchObject({ agentsOn: false })
    expect('agentsOn' in await listOf(domainOver(open()))).toBe(false)
  })

  it('turns AI agents on and off, and lists them as they were set', async () => {
    const agents = switchOf(false)
    const ask = domainOver(open(), { agentSwitch: agents })
    expect(await ask({ type: 'setAgentsOn', on: true })).toEqual({ ok: true })
    expect(agents.now()).toBe(true)
    expect(await listOf(ask)).toMatchObject({ agentsOn: true })
    expect(await ask({ type: 'setAgentsOn', on: false })).toEqual({ ok: true })
    expect(agents.now()).toBe(false)
  })

  it('refuses a value that is not true or false, and changes nothing', async () => {
    const agents = switchOf(false)
    const ask = domainOver(open(), { agentSwitch: agents })
    for (const on of [undefined, 'true', 1, null, {}]) expect(await ask({ type: 'setAgentsOn', on })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(agents.now()).toBe(false)
  })

  it('says the control is unavailable in a build without the switch, and failed when the setting would not take it', async () => {
    expect(await domainOver(open())({ type: 'setAgentsOn', on: true })).toEqual({ ok: false, reason: 'unavailable' })
    expect(await domainOver(open(), { agentSwitch: switchOf(false, false) })({ type: 'setAgentsOn', on: true })).toEqual({ ok: false, reason: 'failed' })
  })
})

describe('the integrations domain: a tunnel asked to change', () => {
  const tor: Integration = { type: 'tunnel', id: 'tor', name: 'Tor', kinds: ['tcp'] }
  const TOR = { id: 'https://site.example#tor', key: 'browser' }

  it('is switched or moved in the registry and nothing else: no question of another type is put, and no press makes it the default', async () => {
    const service = open()
    expect(service.install(installed(tor, 'browser')).ok).toBe(true)
    const useAgent = vi.fn(async () => ({ ok: true as const }))
    const ask = domainOver(service, { useAgent })
    expect(await ask({ type: 'setState', ...TOR, state: 'off' })).toEqual({ ok: true })
    expect(await ask({ type: 'setState', ...TOR, state: 'on' })).toEqual({ ok: true })
    expect(await ask({ type: 'move', ...TOR, toIndex: 0 })).toEqual({ ok: true })
    expect(await ask({ type: 'makeDefault', ...TOR })).toEqual({ ok: false, reason: 'no-default' })
    expect(useAgent).not.toHaveBeenCalled()
  })
})
