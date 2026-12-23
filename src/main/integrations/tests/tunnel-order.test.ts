// The tunnels of the whole browser are one list in the person's order: a new one lands on top, nothing else moves them, and the setting that sends the whole browser through one is never written by it.

import { writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { move, setState, updateDeclaration } from '../../../integrations/registry-edit.js'
import { entriesOf } from '../../../integrations/registry-model.js'
import { SOCKS5_ID } from '../builtins/tunnels.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { builtIn, installed, profile } from './support.js'

const tunnel = (id: string): Integration => ({ type: 'tunnel', id, name: id, kinds: ['tcp'] })
const socks5 = builtIn('socks5', 'tunnel', 'browser', { id: SOCKS5_ID, name: 'Own' })

function open (folder = profile(), builtins = [socks5]): IntegrationsService {
  const service = createIntegrationsService({ userData: folder, privateSession: false, log: () => {} })
  service.seedBuiltIns(builtins)
  return service
}

const order = (service: IntegrationsService): string[] => entriesOf(service.entries(), 'tunnel', 'browser').map((row) => row.name)

describe('the order of the tunnels', () => {
  it('has a new installed tunnel on top, ahead of the built-in one and the earlier installs', () => {
    const service = open()
    expect(service.install(installed(tunnel('alpha'), 'browser')).ok).toBe(true)
    expect(order(service)).toEqual(['alpha', 'Own'])
    expect(service.install(installed(tunnel('beta'), 'browser', 'https://other.example')).ok).toBe(true)
    expect(order(service)).toEqual(['beta', 'alpha', 'Own'])
  })

  it('is what a later start reads, a move included, and a built-in seeded later does not move it', () => {
    const folder = profile()
    const first = open(folder)
    first.install(installed(tunnel('alpha'), 'browser'))
    first.install(installed(tunnel('beta'), 'browser', 'https://other.example'))
    expect(first.change((rows) => move(rows, { id: SOCKS5_ID, key: 'browser' }, 0)).ok).toBe(true)
    expect(order(open(folder))).toEqual(['Own', 'beta', 'alpha'])
    expect(order(open(folder, [socks5, builtIn('late', 'tunnel', 'browser', { id: 'builtin:late', name: 'Late' })]))).toEqual(['Own', 'beta', 'alpha', 'Late'])
  })

  it('keeps the switch a person set across a start', () => {
    const folder = profile()
    const first = open(folder)
    first.install(installed(tunnel('alpha'), 'browser'))
    first.change((rows) => setState(rows, { id: SOCKS5_ID, key: 'browser' }, 'off'))
    first.change((rows) => setState(rows, { id: 'https://site.example#alpha', key: 'browser' }, 'off'))
    expect(entriesOf(open(folder).entries(), 'tunnel', 'browser').map((row) => `${row.name}:${row.state}`)).toEqual(['alpha:off', 'Own:off'])
  })

  it('reads a row an earlier build stored as idle as on, and drops one stored as asking', () => {
    const folder = profile()
    open(folder).install(installed(tunnel('alpha'), 'browser'))
    const file = join(folder, 'integrations', 'installed.json')
    const stored = readFileSync(file, 'utf8')
    const withState = (state: string): void => { writeFileSync(file, stored.replace('"state":"on"', `"state":"${state}"`)) }
    expect(stored).toContain('"state":"on"')
    withState('idle')
    expect(entriesOf(open(folder).entries(), 'tunnel', 'browser').map((row) => `${row.name}:${row.state}`)).toEqual(['alpha:on', 'Own:on'])
    withState('ask')
    expect(order(open(folder))).toEqual(['Own'])
  })
})

describe('a profile an earlier build wrote, where no tunnel could be placed', () => {
  const kept = (state: string): IntegrationsService => {
    const folder = profile()
    open(folder).install(installed(tunnel('alpha'), 'browser'))
    const file = join(folder, 'integrations', 'installed.json')
    writeFileSync(file, readFileSync(file, 'utf8').replace(/"order":\d+/, '"order":2'))
    writeFileSync(join(folder, 'integrations', 'builtins.json'), JSON.stringify({ version: 1, entries: [{ id: SOCKS5_ID, key: 'browser', order: 1, state }] }))
    return open(folder)
  }

  it('shows the tunnel the person added above their own address, which is on', () => {
    expect(entriesOf(kept('idle').entries(), 'tunnel', 'browser').map((row) => `${row.name}:${row.state}`)).toEqual(['alpha:on', 'Own:on'])
  })

  it('keeps the place and the switch of an address in a state of this build', () => {
    expect(entriesOf(kept('off').entries(), 'tunnel', 'browser').map((row) => `${row.name}:${row.state}`)).toEqual(['Own:off', 'alpha:on'])
  })
})

describe('an update of an installed tunnel', () => {
  it('leaves its row where the person had it', () => {
    const service = open()
    service.install(installed(tunnel('alpha'), 'browser'))
    service.install(installed(tunnel('beta'), 'browser', 'https://other.example'))
    const next = { ...tunnel('alpha'), name: 'alpha two' }
    expect(service.change((rows) => updateDeclaration(rows, 'https://site.example#alpha', { declaration: next, declarationHash: declarationHashOf(next), origin: 'https://site.example', installedAt: 3 })).ok).toBe(true)
    expect(order(service)).toEqual(['beta', 'alpha two', 'Own'])
  })
})
