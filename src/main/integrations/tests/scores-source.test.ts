import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { move, setState } from '../../../integrations/registry-edit.js'
import { ATTILA_DECLARATION, ATTILA_ROW_ID } from '../../../packages/components/integration/declaration.js'
import { SCORE_KEY, scoreSourcesFrom, scoreSourcesOf } from '../builtins/scores.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { builtinEnv, seedBuiltins } from '../seed-builtins.js'
import { installed, profile } from './support.js'

const ATTILA_ID = ATTILA_ROW_ID
const ATTILA_ADDRESS = ATTILA_DECLARATION.address
const kann = (address: string): Integration => ({ type: 'web3-score', id: 'kann', name: 'Kann', address })

function start (userData = profile(), privateSession = false): IntegrationsService {
  const service = createIntegrationsService({ userData, privateSession, log: () => {} })
  seedBuiltins(service, builtinEnv())
  return service
}

describe('the Web3 Score providers the registry lists', () => {
  it('ships the official provider, on, as the only row of the type, and seeding again changes nothing', () => {
    const service = start()
    seedBuiltins(service, builtinEnv())
    const rows = service.entries().filter((row) => row.type === 'web3-score')
    expect(rows.map((row) => [row.id, row.key, row.state, row.builtIn])).toEqual([[ATTILA_ID, SCORE_KEY, 'on', true]])
    expect(scoreSourcesOf(service.entries())).toEqual([{ id: ATTILA_ID, name: 'Attila', address: ATTILA_ADDRESS, own: true }])
  })

  it('lists the providers that are on, in the person\'s order, with the address each declaration names', () => {
    const service = start()
    expect(service.install(installed(kann('https://kann.example/score'), SCORE_KEY, 'https://kann.example')).ok).toBe(true)
    expect(scoreSourcesOf(service.entries()).map((source) => source.name)).toEqual(['Attila', 'Kann'])
    expect(service.change((entries) => move(entries, { id: 'https://kann.example#kann', key: SCORE_KEY }, 0)).ok).toBe(true)
    expect(scoreSourcesOf(service.entries())).toEqual([
      { id: 'https://kann.example#kann', name: 'Kann', address: 'https://kann.example/score' },
      { id: ATTILA_ID, name: 'Attila', address: ATTILA_ADDRESS, own: true }
    ])
  })

  it('leaves out a provider that is off, and one that asks, since a lookup about every page cannot wait for an answer', () => {
    const service = start()
    service.install(installed(kann('https://kann.example/score'), SCORE_KEY, 'https://kann.example'))
    service.change((entries) => setState(entries, { id: ATTILA_ID, key: SCORE_KEY }, 'off'))
    expect(scoreSourcesOf(service.entries()).map((source) => source.name)).toEqual(['Kann'])
    service.change((entries) => setState(entries, { id: 'https://kann.example#kann', key: SCORE_KEY }, 'ask'))
    expect(scoreSourcesOf(service.entries())).toEqual([])
  })

  it('has no provider to ask before the registry has started', () => {
    expect(scoreSourcesFrom(undefined)).toEqual([])
  })

  it('lists in a private session the official provider as the profile left it, and an installed one only if it was let in', () => {
    const dir = profile()
    const normal = start(dir)
    normal.install(installed(kann('https://kann.example/score'), SCORE_KEY, 'https://kann.example'))
    expect(scoreSourcesOf(start(dir, true).entries()).map((source) => source.name)).toEqual(['Attila'])
    normal.setPrivateWindows('https://kann.example#kann', true)
    expect(scoreSourcesOf(start(dir, true).entries()).map((source) => source.name)).toEqual(['Attila', 'Kann'])
    normal.setPrivateWindows(ATTILA_ID, false)
    expect(scoreSourcesOf(start(dir, true).entries()).map((source) => source.name)).toEqual(['Kann'])
  })
})
