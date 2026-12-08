import { describe, expect, it } from 'vitest'
import type { InternalCaller } from '../../../../main/pages/internal-ipc.js'
import { namesDomain, namesView } from '../names-domain.js'
import type { NamesInputs, NamesView } from '../names-domain.js'

const CALLER = { contents: {} } as unknown as InternalCaller

function harness (options: { node?: { keptNames: number }, keep?: boolean, locked?: boolean } = {}) {
  const state = { keep: options.keep ?? true, node: options.node as { keptNames: number } | undefined }
  const told: NamesView[] = []
  const listeners: Array<() => void> = []
  const settingsListeners: Array<(change: { key: string }) => void> = []
  const inputs = {
    settings: {
      get: () => state.keep,
      set: (_key: string, value: unknown) => {
        if (options.locked === true) return { ok: false, reason: 'locked' }
        state.keep = value as boolean
        for (const listener of settingsListeners) listener({ key: 'web3.ipfsKeepReadNames' })
        return { ok: true }
      },
      onChange: (listener: (change: { key: string }) => void) => { settingsListeners.push(listener); return () => undefined }
    },
    node: () => state.node,
    onChange: (listener: () => void) => { listeners.push(listener) }
  } as unknown as NamesInputs
  const domain = namesDomain(inputs, (view) => { told.push(view) })
  return { state, told, domain, inputs, verifierChanged: () => { for (const listener of listeners) listener() }, handle: async (command: unknown) => await domain.handle(command, CALLER) }
}

describe('the names domain of the IPFS package page', () => {
  it('is for the package page of the browser\'s own IPFS package, and for no other page', () => {
    expect(harness().domain.pages).toEqual(['package-gui'])
  })

  it('answers the switch, the count and whether the node is in use', async () => {
    const { handle, state } = harness({ node: { keptNames: 3 } })
    expect(await handle({ type: 'view' })).toEqual({ keep: true, kept: 3, nodeInUse: true })
    state.node = undefined
    state.keep = false
    expect(await handle({ type: 'view' })).toEqual({ keep: false, kept: 0, nodeInUse: false })
  })

  it('turns the switch with the setting, answers the new view and tells the pages once', async () => {
    const { handle, told, state } = harness({ node: { keptNames: 2 } })
    expect(await handle({ type: 'keep', on: false })).toEqual({ keep: false, kept: 2, nodeInUse: true })
    expect(state.keep).toBe(false)
    expect(told).toEqual([{ keep: false, kept: 2, nodeInUse: true }])
  })

  it('answers a switch the browser holds as it is, and tells no one', async () => {
    const { handle, told, state } = harness({ locked: true })
    expect(await handle({ type: 'keep', on: false })).toEqual({ ok: false })
    expect(state.keep).toBe(true)
    expect(told).toEqual([])
  })

  it('tells the pages when the count moves, and not when what the verifier shows changed in another way', async () => {
    const { state, told, verifierChanged } = harness({ node: { keptNames: 0 } })
    verifierChanged()
    expect(told).toEqual([])
    state.node = { keptNames: 1 }
    verifierChanged()
    verifierChanged()
    expect(told).toEqual([{ keep: true, kept: 1, nodeInUse: true }])
  })

  it('does not answer a command of another shape, and changes nothing for it', async () => {
    const { handle, state, told } = harness()
    for (const bad of [undefined, 'keep', { type: 'forget' }, { type: 'keep' }, { type: 'keep', on: 'yes' }, { type: 'keep', on: 1 }]) expect(await handle(bad)).toBeUndefined()
    expect(state.keep).toBe(true)
    expect(told).toEqual([])
  })

  it('reads the view from its inputs alone', () => {
    const { inputs, state } = harness({ node: { keptNames: 4 } })
    expect(namesView(inputs)).toEqual({ keep: true, kept: 4, nodeInUse: true })
    state.node = undefined
    expect(namesView(inputs)).toEqual({ keep: true, kept: 0, nodeInUse: false })
  })
})
