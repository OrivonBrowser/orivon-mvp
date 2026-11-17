import { describe, expect, it, vi } from 'vitest'
import { NamesPart } from '../names-part.js'
import { keptWords, names } from '../names-section.js'
import { ipfsGui } from '../index.js'
import { pinning } from '../pinning-section.js'
import type { OrivonInternal } from '../../../../renderer/pages/shared/bridge.js'
import type { SettingsState } from '../../../../renderer/pages/settings/state.js'

const VIEW = { keep: true, kept: 2, nodeInUse: true }

function part (replies: unknown[]) {
  let redraws = 0
  const request = vi.fn(async () => {
    const reply = replies.shift()
    if (reply instanceof Error) throw reply
    return reply
  })
  return { part: new NamesPart({ request } as unknown as OrivonInternal, () => { redraws += 1 }), request, redraws: () => redraws }
}

/** The state a section's row draws over: the one part, as `SettingsState.part` hands it out. */
const stateOf = (names: NamesPart): SettingsState => ({ part: () => names }) as unknown as SettingsState

describe('the names part of the IPFS package page', () => {
  it('is registered with the module, over the names section and after the pinning one', () => {
    expect(ipfsGui.parts.map((def) => def.name)).toEqual(['names', 'pinning'])
    expect(ipfsGui.sections).toEqual([pinning, names])
  })

  it('asks main for its view and keeps it, and takes the one main pushes', async () => {
    const { part: p, request, redraws } = part([VIEW])
    expect(p.view).toBeNull()
    await p.load()
    expect(p.view).toEqual(VIEW)
    expect(request).toHaveBeenCalledWith('names', { type: 'view' })
    expect(p.handle('names.changed', { ...VIEW, kept: 3 })).toBe(true)
    expect(p.view?.kept).toBe(3)
    expect(redraws()).toBe(1)
    expect(p.handle('pinning.changed', VIEW)).toBe(false)
    expect(p.handle('names.changed', { keep: 'yes' })).toBe(true)
    expect(p.view?.kept).toBe(3)
  })

  it('sends the switch to main and shows the view main answers with, and the last one when main did not answer', async () => {
    const { part: p, request, redraws } = part([{ ...VIEW, keep: false }, new Error('gone')])
    p.view = VIEW
    await p.keep(false)
    expect(request).toHaveBeenCalledWith('names', { type: 'keep', on: false })
    expect(p.view?.keep).toBe(false)
    await p.keep(true)
    expect(p.view?.keep).toBe(false)
    expect(redraws()).toBe(2)
  })

  it('says the count in a sentence: none until main has said, and why none while the node is not in use', () => {
    expect(keptWords(null)).toBe('None.')
    expect(keptWords({ kept: 0, nodeInUse: true })).toBe('None.')
    expect(keptWords({ kept: 0, nodeInUse: false })).toBe('None: the IPFS node is not in use.')
    expect(keptWords({ kept: 1, nodeInUse: true })).toBe('One name.')
    expect(keptWords({ kept: 5, nodeInUse: true })).toBe('5 names.')
    const info = names.rows[1]?.control
    if (info?.type !== 'info') throw new Error('the second row is an info control')
    const { part: p } = part([])
    p.view = VIEW
    expect(info.text(stateOf(p))).toBe('2 names.')
  })
})
