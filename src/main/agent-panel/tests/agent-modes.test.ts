// The modes of the agents over a real registry: an agent is a row of type `ai-agent`, a mode kept for it is gone with it, and the report reads each one.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import { ORIGIN, OTHER_ORIGIN, installed, nodeDeclaration, profile } from '../../integrations/tests/support.js'
import { agentModeReadings, startAgentModes } from '../agent-modes.js'

const helper: Integration = { type: 'ai-agent', id: 'helper', name: 'Helper', entry: 'agent.html', panel: 'panel.html' }
const second: Integration = { type: 'ai-agent', id: 'second', name: 'Second', entry: 'agent.html', panel: 'panel.html' }
const folders: string[] = []
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }) })

function setup (privateSession = false) {
  const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  const folder = mkdtempSync(join(tmpdir(), 'agent-modes-panel-'))
  folders.push(folder)
  const path = join(folder, 'agent-modes.json')
  const store = startAgentModes({ path, privateSession, integrations: service })
  const principalOf = (id: string): string => service.entries().find((row) => row.declaration?.id === id)?.principal ?? ''
  return { service, store, path, principalOf }
}

describe('which principal is an AI agent', () => {
  it('is the principal of a row of type ai-agent, and no other row or site', () => {
    const { service, store, principalOf } = setup()
    service.install(installed(helper, 'ai-agent'))
    service.install(installed(nodeDeclaration('node', ['ETH_NET_0_1_READONLY']), 'ETH_NET_0_1_READONLY', OTHER_ORIGIN))
    expect(principalOf('helper')).not.toBe('')
    expect(store.setMode(principalOf('helper'), 'auto')).toEqual({ ok: true, mode: 'auto' })
    expect(store.setMode(principalOf('node'), 'auto')).toEqual({ ok: false, reason: 'unknown-agent' })
    expect(store.setMode(ORIGIN, 'auto')).toEqual({ ok: false, reason: 'unknown-agent' })
  })
})

describe('when an agent is removed', () => {
  it('forgets its mode and its yes to Auto, so the same agent installed again starts in Manual, and leaves the others as they are', () => {
    const { service, store, principalOf } = setup()
    service.install(installed(helper, 'ai-agent'))
    service.install(installed(second, 'ai-agent', OTHER_ORIGIN))
    const [one, two] = [principalOf('helper'), principalOf('second')]
    store.setMode(one, 'auto')
    store.acceptAuto(one)
    store.setMode(two, 'plan')
    expect(service.uninstall(`${ORIGIN}#helper`).ok).toBe(true)
    expect(store.modeOf(one)).toBe('manual')
    expect(store.autoAccepted(one)).toBe(false)
    expect(store.modeOf(two)).toBe('plan')
    service.install(installed(helper, 'ai-agent'))
    expect(store.modeOf(principalOf('helper'))).toBe('manual')
    expect(store.autoAccepted(principalOf('helper'))).toBe(false)
  })

  it('tells whoever listens that the agent is back in Manual', () => {
    const { service, store, principalOf } = setup()
    service.install(installed(helper, 'ai-agent'))
    const one = principalOf('helper')
    store.setMode(one, 'edits')
    const heard: unknown[] = []
    store.onChange((change) => heard.push(change))
    service.uninstall(`${ORIGIN}#helper`)
    expect(heard).toEqual([{ principal: one, mode: 'manual' }])
  })

  it('keeps the mode of an agent that is still installed through an unrelated change of the registry', () => {
    const { service, store, principalOf } = setup()
    service.install(installed(helper, 'ai-agent'))
    store.setMode(principalOf('helper'), 'plan')
    service.install(installed(nodeDeclaration('node', ['ETH_NET_0_1_READONLY']), 'ETH_NET_0_1_READONLY', OTHER_ORIGIN))
    expect(store.modeOf(principalOf('helper'))).toBe('plan')
  })
})

describe('what a report states of each agent', () => {
  it('is the declaration id and the mode of each AI agent the registry holds, Manual for one the person never chose for', () => {
    const { service, store, principalOf } = setup()
    service.install(installed(helper, 'ai-agent'))
    service.install(installed(second, 'ai-agent', OTHER_ORIGIN))
    service.install(installed(nodeDeclaration('node', ['ETH_NET_0_1_READONLY']), 'ETH_NET_0_1_READONLY', OTHER_ORIGIN))
    store.setMode(principalOf('second'), 'auto')
    expect(agentModeReadings(service, (principal) => store.modeOf(principal))).toEqual([{ id: 'helper', mode: 'manual' }, { id: 'second', mode: 'auto' }])
  })

  it('is empty with no agent installed', () => {
    const { service, store } = setup()
    expect(agentModeReadings(service, (principal) => store.modeOf(principal))).toEqual([])
  })
})
