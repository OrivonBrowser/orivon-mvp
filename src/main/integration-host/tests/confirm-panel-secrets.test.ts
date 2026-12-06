// The `secrets` of an Account's panel in the confirmation sheet (../confirm-panel.ts): the door it is answered by counts against the control budget
// the host's own doors count against, so a panel past the limit is refused as its host is.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BaseWindow } from 'electron'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { createControlLimiter } from '../../../broker/transport/control-limiter.js'
import type { PanelOpening } from '../../shell/confirm-sheet/panel-seam.js'
import type { SecretsDoor } from '../secrets-bridge.js'
import { secretsDoor } from '../secrets-bridge.js'
import { createConfirmPanelSource } from '../confirm-panel.js'

const ACCOUNT = integrationPrincipal('https://wallet.example', 'account') ?? ''

vi.mock('electron', () => ({ session: { fromPartition: () => ({}) } }))
vi.mock('../account-panel.js', () => ({
  accountPanelOf: () => ({ principal: ACCOUNT, origin: 'https://wallet.example', declarationId: 'account', name: 'Wallet', url: 'https://wallet.example/panel.html', partition: 'integration:wallet' })
}))
const doors: Array<SecretsDoor | undefined> = []
vi.mock('../panel-channel.js', () => ({
  answerPanel: (_contents: unknown, _url: string, _context: unknown, _hooks: unknown, secrets?: SecretsDoor) => { doors.push(secrets) }
}))
vi.mock('../panel-view.js', () => ({
  createPanelView: async (spec: { preload: { beforeLoad: (contents: unknown) => void } }) => {
    spec.preload.beforeLoad({ ipc: {}, mainFrame: {}, isDestroyed: () => false, on: () => {}, send: () => {} })
    return { reposition: () => true, restack: () => {}, close: () => {} }
  }
}))

const secrets = { available: async () => true, encrypt: async () => new Uint8Array(), decrypt: async () => new Uint8Array() }
const opening = { parent: {} as unknown as BaseWindow, placement: () => null, context: null, hooks: {}, onGone: () => {} } as unknown as PanelOpening

/** Opens the Account's panel over `limiter` and gives the door its `secrets` is answered by. */
async function panelDoor (limiter: ReturnType<typeof createControlLimiter>, state: 'on' | 'off' = 'on'): Promise<SecretsDoor> {
  const source = createConfirmPanelSource(() => ({
    integrations: { entries: () => [{ principal: ACCOUNT, type: 'account', state }], grants: {} } as never,
    carried: () => false,
    start: async () => ({ ok: true }) as never,
    tunnelOf: (() => undefined) as never,
    broker: () => ({ secrets }),
    limiter
  }))
  const resolved = source.resolve({ origin: 'https://wallet.example', path: '/panel.html' })
  expect(resolved).not.toBeNull()
  await resolved?.open(opening)
  const door = doors.at(-1)
  expect(door).toBeDefined()
  return door as SecretsDoor
}

/** How many of `count` calls a door refuses as a limit. */
async function refused (door: SecretsDoor, count: number): Promise<number> {
  let limited = 0
  for (let at = 0; at < count; at += 1) {
    try { await door('secrets.available', undefined) } catch (error) { if ((error as { code?: unknown }).code === 'limit') limited += 1 }
  }
  return limited
}

beforeEach(() => { doors.length = 0 })

describe('an Account\'s panel asking for its secrets', () => {
  it('is refused as a limit once it is past the budget, as its host\'s own door is', async () => {
    const limiter = createControlLimiter(() => 0)
    const hostDoor = secretsDoor(ACCOUNT, () => ({ secrets }), createControlLimiter(() => 0), () => true)
    const hostRefused = await refused(hostDoor, 400)
    expect(hostRefused).toBeGreaterThan(0)
    expect(await refused(await panelDoor(limiter), 400)).toBe(hostRefused)
  })

  it('counts against the budget its host\'s doors count against: calls from the host leave the panel less', async () => {
    const limiter = createControlLimiter(() => 0)
    const hostDoor = secretsDoor(ACCOUNT, () => ({ secrets }), limiter, () => true)
    await refused(hostDoor, 400)
    expect(await refused(await panelDoor(limiter), 10)).toBe(10)
  })

  it('answers inside the budget', async () => {
    const door = await panelDoor(createControlLimiter(() => 0))
    expect(await door('secrets.available', undefined)).toBe(true)
  })

  it('is refused while the Account\'s row is off, whatever grants the broker holds for it', async () => {
    const door = await panelDoor(createControlLimiter(() => 0), 'off')
    await expect(door('secrets.available', undefined)).rejects.toMatchObject({ code: 'denied' })
  })
})
