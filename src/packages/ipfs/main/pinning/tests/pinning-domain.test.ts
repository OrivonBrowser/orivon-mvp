import { describe, expect, it } from 'vitest'
import type { InternalCaller } from '../../../../../main/pages/internal-ipc.js'
import { pinningDomain } from '../pinning-domain.js'
import type { PinningView } from '../../../pinning/pinning-connection.js'
import type { PinningSetup } from '../../../pinning/pinning-setup.js'

const CALLER = { contents: {} } as unknown as InternalCaller
const SET: PinningView = { set: true, host: 'pins.example', persistent: true }

function harness (): { calls: string[], told: PinningView[], handle: (command: unknown) => Promise<unknown> } {
  const calls: string[] = []
  const told: PinningView[] = []
  const made: PinningSetup = {
    view: async () => { calls.push('view'); return SET },
    connect: async (input) => { calls.push(`connect ${input.url} [${input.gateway}] ${input.token}`); return { ok: true, outcome: 'kept', view: SET } },
    forget: async () => { calls.push('forget'); return { ok: true, outcome: 'forgotten', view: { set: false, persistent: true } } }
  }
  const domain = pinningDomain({ setup: () => made, changed: (view) => { told.push(view) } })
  return { calls, told, handle: async (command) => await domain.handle(command, CALLER) }
}

describe('the pinning domain', () => {
  it('is for the package page of the browser\'s own IPFS package, and for no other page', () => {
    expect(pinningDomain({ setup: () => undefined, changed: () => undefined }).pages).toEqual(['package-gui'])
  })

  it('reads the view, sets a connection up and forgets it, telling the pages of each change', async () => {
    const { calls, told, handle } = harness()
    expect(await handle({ type: 'view' })).toEqual(SET)
    expect(await handle({ type: 'connect', url: 'https://pins.example/psa', token: 'tk-0123456789' })).toEqual({ ok: true, outcome: 'kept', view: SET })
    expect(await handle({ type: 'connect', url: 'https://pins.example/psa', gateway: 'https://gw.example', token: 'tk-0123456789' })).toEqual({ ok: true, outcome: 'kept', view: SET })
    expect(await handle({ type: 'forget' })).toEqual({ ok: true, outcome: 'forgotten', view: { set: false, persistent: true } })
    expect(calls).toEqual(['view', 'connect https://pins.example/psa [] tk-0123456789', 'connect https://pins.example/psa [https://gw.example] tk-0123456789', 'forget'])
    expect(told).toHaveLength(3)
  })

  it('does not answer a command of another shape, and asks nothing for it', async () => {
    const { calls, handle } = harness()
    for (const bad of [undefined, 'connect', { type: 'delete' }, { type: 'connect' }, { type: 'connect', url: 1, token: 'x' }, { type: 'connect', url: 'https://a.test', token: 'tk-0123456789', gateway: 4 }]) {
      expect(await handle(bad)).toBeUndefined()
    }
    expect(calls).toEqual([])
  })

  it('tells the page no service is set while the browser is still starting', async () => {
    const domain = pinningDomain({ setup: () => undefined, changed: () => undefined })
    expect(await domain.handle({ type: 'view' }, CALLER)).toEqual({ set: false, persistent: false })
    expect(await domain.handle({ type: 'forget' }, CALLER)).toMatchObject({ ok: false })
  })
})
