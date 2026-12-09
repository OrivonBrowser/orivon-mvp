import { describe, expect, it, vi } from 'vitest'
import { SwarmStoragePart } from '../swarm-storage-part.js'
import { swarmGui } from '../index.js'
import type { OrivonInternal } from '../../../../renderer/pages/shared/bridge.js'

const VIEW = { node: 'ready', batches: [], uploads: [] }
const LISTED = { ...VIEW, batches: [{ state: 'waiting' }] }

function part (replies: unknown[]): { part: SwarmStoragePart, request: ReturnType<typeof vi.fn>, redraws: () => number } {
  let redraws = 0
  const request = vi.fn(async () => {
    const reply = replies.shift()
    if (reply instanceof Error) throw reply
    return reply
  })
  return { part: new SwarmStoragePart({ request } as unknown as OrivonInternal, () => { redraws += 1 }), request, redraws: () => redraws }
}

describe('the Swarm storage part of the Swarm package page', () => {
  it('is registered under its name', () => {
    expect(swarmGui.name).toBe('orivon.swarm')
    expect(swarmGui.parts.map((def) => def.name)).toContain('swarmStorage')
  })

  it('asks main for its view and keeps it', async () => {
    const { part: p, request } = part([VIEW])
    expect(p.view).toBeNull()
    await p.load()
    expect(p.view).toEqual(VIEW)
    expect(request).toHaveBeenCalledWith('swarmStorage', { type: 'view' })
  })

  it('reads the batches once when the section is drawn, and not on every redraw', async () => {
    const { part: p, request } = part([VIEW, VIEW])
    p.shown()
    expect(request).not.toHaveBeenCalled()
    await p.load()
    p.shown()
    p.shown()
    await vi.waitFor(() => { expect(request).toHaveBeenCalledTimes(2) })
    expect(request).toHaveBeenLastCalledWith('swarmStorage', { type: 'read' })
  })

  it('reads main\'s view again on a recheck, without a read of the batches', async () => {
    const running = { ...VIEW, uploads: [{ phase: 'paused', words: 'Waiting for credit.', site: undefined, bytes: 9, files: 1 }] }
    const { part: p, request } = part([VIEW, running])
    await p.load()
    await p.recheck()
    expect(request).toHaveBeenLastCalledWith('swarmStorage', { type: 'view' })
    expect(p.view).toEqual(running)
  })

  it('asks main to start the node and to read again, and has no command to price or buy anything', async () => {
    const { part: p, request } = part([LISTED, VIEW])
    await p.start()
    await p.refresh()
    expect(request).toHaveBeenNthCalledWith(1, 'swarmStorage', { type: 'start' })
    expect(request).toHaveBeenNthCalledWith(2, 'swarmStorage', { type: 'read' })
    expect(p.view).toEqual(VIEW)
    expect('quote' in p || 'buy' in p || 'choose' in p).toBe(false)
  })

  it('takes the view main publishes when it changes, and no other event', () => {
    const { part: p, redraws } = part([])
    expect(p.handle('settings.changed', VIEW)).toBe(false)
    expect(p.handle('swarmStorage.changed', LISTED)).toBe(true)
    expect(p.view).toEqual(LISTED)
    expect(redraws()).toBe(1)
    expect(p.handle('swarmStorage.changed', { node: 5 })).toBe(true)
    expect(p.view).toEqual(LISTED)
  })

  it('keeps the node\'s facts main added to its view, and takes them again from the view a change publishes', async () => {
    const facts = { ...VIEW, peers: 8, plainKeyLeft: true }
    const { part: p } = part([facts])
    await p.load()
    expect(p.view).toEqual(facts)
    expect(p.handle('swarmStorage.changed', { ...VIEW, peers: 9 })).toBe(true)
    expect(p.view).toEqual({ ...VIEW, peers: 9 })
  })

  it('shows what it showed when main does not answer', async () => {
    const { part: p, redraws } = part([VIEW, new Error('closed')])
    await p.load()
    await p.refresh()
    expect(p.view).toEqual(VIEW)
    expect(redraws()).toBe(1)
  })

  it('remembers that main said an earlier version\'s wallet was left where it was, through the views that follow', async () => {
    const { part: p } = part([{ ...VIEW, earlierWalletLeft: true }, VIEW])
    expect(p.earlierWalletLeft).toBe(false)
    await p.load()
    expect(p.earlierWalletLeft).toBe(true)
    await p.refresh()
    expect(p.earlierWalletLeft).toBe(true)
  })

  it("knows a private window shows nothing of this computer's node", async () => {
    const { part: p } = part([{ unavailable: 'private' }])
    await p.load()
    expect(p.isPrivate).toBe(true)
    expect(p.view).toBeNull()
  })
})
