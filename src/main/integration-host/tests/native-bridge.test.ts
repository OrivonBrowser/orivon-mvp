// Who a door answers: only the main frame of its host, only an installed integration that runs, and in a private window only where its row says so.
import { readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Integration } from '../../../contracts/index.js'
import { NO_BUDGET } from '../../channels.js'
import { builtIn, installed, nodeDeclaration, profile, ORIGIN } from '../../integrations/tests/support.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import { answerNative, createNativeHosts, nativeDoorOf } from '../native-bridge.js'
import type { NativeHostsDeps } from '../native-bridge.js'
import type { NativeDoor } from '../../native/native-door.js'
import { workFolderIn } from '../../native/work-folders.js'

const PRINCIPAL = integrationPrincipal(ORIGIN, 'mine')!
const declaration: Integration = { ...nodeDeclaration('mine', ['ETH_NET_0_1_READONLY']), capabilities: { native: { programs: [{ name: 'fixture', title: 'Fixture', file: 'orivon-absent', commands: { run: [] } }] } } }

function deps (over: Partial<NativeHostsDeps> = {}): NativeHostsDeps {
  const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  service.seedBuiltIns([builtIn('helios', 'network-node', 'ETH_NET_0_1_READONLY', { provides: ['ETH_NET_0_1_READONLY'] })])
  service.install(installed(declaration, 'ETH_NET_0_1_READONLY'))
  return {
    integrations: service,
    broker: () => ({ app: { grants: async () => [{ capability: 'native.run', patterns: ['fixture'] }] } }) as never,
    limiter: undefined,
    privateSession: false,
    home: '/nonexistent',
    webFolders: () => [], workRoot: '/nonexistent',
    log: () => {},
    ...over
  }
}

const connect = { program: 'fixture', command: 'run' }

describe('the hosts\' programs, when the browser starts', () => {
  it('are given a place to work in that holds nothing of a run that crashed', async () => {
    const workRoot = join(profile(), 'native-work')
    const left = workFolderIn(workRoot)
    writeFileSync(join(left, 'file'), 'left')
    createNativeHosts(deps({ workRoot }))
    await vi.waitFor(() => { expect(readdirSync(workRoot)).toEqual([]) })
  })
})

describe('the door a host is given', () => {
  it('reaches the program search for an installed integration that runs', async () => {
    await expect(nativeDoorOf(deps(), { principal: PRINCIPAL, kind: 'installed' }).connect(connect)).rejects.toMatchObject({ code: 'unavailable', platformCode: 'not-found' })
  })

  it.each(['on-the-fly', 'install-check'] as const)('starts nothing for a host of the kind %s', async (kind) => {
    await expect(nativeDoorOf(deps(), { principal: PRINCIPAL, kind }).connect(connect)).rejects.toMatchObject({ code: 'denied' })
  })

  it('starts nothing in a private window the row does not allow', async () => {
    await expect(nativeDoorOf(deps({ privateSession: true }), { principal: PRINCIPAL, kind: 'installed' }).connect(connect)).rejects.toMatchObject({ code: 'denied' })
  })

  it('answers only the main frame, and only methods it knows', async () => {
    const door = nativeDoorOf(deps(), { principal: PRINCIPAL, kind: 'installed' })
    const envelope = (method: string, timeoutMs = 5_000): unknown => ({ id: '1', method, payload: connect, timeoutMs })
    expect(await answerNative(door, { limiter: undefined }, PRINCIPAL, false, envelope('native.connect'))).toMatchObject({ ok: false, code: 'denied' })
    expect(await answerNative(door, { limiter: undefined }, PRINCIPAL, true, envelope('native.other'))).toMatchObject({ ok: false, code: 'invalid' })
    expect(await answerNative(door, { limiter: undefined }, PRINCIPAL, true, envelope('native.connect'))).toMatchObject({ ok: false, code: 'unavailable', platformCode: 'not-found' })
    // Only the calls that last as long as the program may carry no budget.
    expect(await answerNative(door, { limiter: undefined }, PRINCIPAL, true, envelope('native.connect', NO_BUDGET))).toMatchObject({ ok: false, code: 'invalid' })
    expect(await answerNative(door, { limiter: undefined }, PRINCIPAL, true, envelope('native.read', NO_BUDGET))).toMatchObject({ ok: false, code: 'closed' })
  })
})

describe('a start that outlasts the call\'s budget', () => {
  it('ends the program the page will never hear of', async () => {
    vi.useFakeTimers()
    const closed: unknown[] = []
    let started: (value: { id: string }) => void = () => {}
    const door = { connect: async () => await new Promise<{ id: string }>((resolve) => { started = resolve }), close: async (id: unknown) => { closed.push(id) } } as unknown as NativeDoor
    const answered = answerNative(door, { limiter: undefined }, 'integration:held' as never, true, { id: '1', method: 'native.connect', payload: {}, timeoutMs: 100 })
    await vi.advanceTimersByTimeAsync(100)
    await expect(answered).resolves.toMatchObject({ ok: false, code: 'timeout' })
    expect(closed).toEqual([])
    started({ id: 'native-1' })
    await vi.advanceTimersByTimeAsync(0)
    expect(closed).toEqual(['native-1'])
    vi.useRealTimers()
  })
})
