import { describe, expect, it } from 'vitest'
import { heldPortFetch } from '../node-port.js'

function rig (holds: boolean, tried: Promise<void> = Promise.resolve()) {
  const sent: string[] = []
  const held = { holds }
  const fetch = heldPortFetch(async (url) => { sent.push(url); return new Response('ok') }, { holds: () => held.holds, tried })
  return { sent, held, fetch }
}

describe('a request to the node', () => {
  it('goes out while the page holds the node\'s port', async () => {
    const { sent, fetch } = rig(true)
    expect((await fetch('http://localhost:1/health')).ok).toBe(true)
    expect(sent).toEqual(['http://localhost:1/health'])
  })

  it('is not sent while the page does not hold the port, and is told the node is unavailable', async () => {
    const { sent, held, fetch } = rig(false)
    await expect(fetch('http://localhost:1/health')).rejects.toMatchObject({ code: 'unavailable' })
    held.holds = true
    await fetch('http://localhost:1/health')
    held.holds = false
    await expect(fetch('http://localhost:1/orivon/add', { method: 'POST', body: 'x' })).rejects.toMatchObject({ code: 'unavailable' })
    expect(sent).toHaveLength(1)
  })

  it('waits for the page to have tried the port, and no longer than its own signal', async () => {
    let tried = (): void => {}
    const { sent, held, fetch } = rig(false, new Promise<void>((resolve) => { tried = resolve }))
    const waiting = fetch('http://localhost:1/health')
    const given = new AbortController()
    const stopped = fetch('http://localhost:1/health', { signal: given.signal })
    given.abort(new Error('stopped'))
    await expect(stopped).rejects.toThrow('stopped')
    expect(sent).toEqual([])
    held.holds = true
    tried()
    await waiting
    expect(sent).toHaveLength(1)
  })
})
