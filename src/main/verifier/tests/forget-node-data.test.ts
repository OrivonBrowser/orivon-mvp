import { afterEach, describe, expect, it, vi } from 'vitest'
import { HOST_EXIT_WAIT_MS, forgetNodeData } from '../forget-node-data.js'
import type { ForgetDeps } from '../forget-node-data.js'

afterEach(() => { vi.useRealTimers() })

describe('forgetting what the nodes and the host kept', () => {
  function deps (events: string[], hostGone: () => Promise<void> = async () => { events.push('host exited') }): ForgetDeps {
    return {
      forgetIpfsNode: async () => { events.push('ipfs node forgotten') },
      replaceSalt: () => { events.push('salt replaced') },
      sleepHost: () => { events.push('host asleep') },
      hostGone
    }
  }

  it('replaces the salt, puts the host to sleep, and is over only once the host has exited', async () => {
    const events: string[] = []
    let exit!: () => void
    const exited = new Promise<void>((resolve) => { exit = resolve })
    let over = false
    const done = forgetNodeData({ ...deps(events, async () => { events.push('waiting'); await exited; events.push('host exited') }), cleared: () => { over = true } })
    await vi.waitFor(() => { expect(events).toEqual(['ipfs node forgotten', 'salt replaced', 'host asleep', 'waiting']) })
    expect(over).toBe(false)
    exit()
    await done
    expect(events.at(-1)).toBe('host exited')
    expect(over).toBe(true)
  })

  it('says the clear has begun before it deletes anything or replaces the salt, so a quit between the two still owes the hosts the clear', async () => {
    const events: string[] = []
    await forgetNodeData({ ...deps(events), clearing: () => { events.push('clear begun') }, cleared: () => { events.push('cleared') } })
    expect(events).toEqual(['clear begun', 'ipfs node forgotten', 'salt replaced', 'host asleep', 'host exited', 'cleared'])
  })

  it('goes on with every step when saying the clear has begun failed, and then reports it', async () => {
    const events: string[] = []
    const failing = { ...deps(events), clearing: () => { throw new Error('the mark could not be written') } }
    await expect(forgetNodeData(failing)).rejects.toThrow('the mark could not be written')
    expect(events).toEqual(['ipfs node forgotten', 'salt replaced', 'host asleep', 'host exited'])
  })

  it('does not wait for ever on a host that does not exit', async () => {
    vi.useFakeTimers()
    let over = false
    const done = forgetNodeData({ ...deps([], async () => await new Promise<void>(() => {})), cleared: () => { over = true } })
    await vi.advanceTimersByTimeAsync(HOST_EXIT_WAIT_MS - 1)
    expect(over).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await done
    expect(over).toBe(true)
  })

  it('still puts the host to sleep when the salt could not be replaced, and then reports it', async () => {
    const events: string[] = []
    const failing = { ...deps(events), replaceSalt: () => { throw new Error('the salt file is read-only') } }
    await expect(forgetNodeData(failing)).rejects.toThrow('the salt file is read-only')
    expect(events).toEqual(['ipfs node forgotten', 'host asleep', 'host exited'])
  })

  it('reports the first failure when the IPFS node and the salt both fail', async () => {
    const failing = {
      ...deps([]),
      forgetIpfsNode: async () => { throw new Error('locked') },
      replaceSalt: () => { throw new Error('read-only') }
    }
    await expect(forgetNodeData(failing)).rejects.toThrow('locked')
  })

  it('still replaces the salt when the IPFS node could not be forgotten, and then reports it', async () => {
    const events: string[] = []
    const failing = { ...deps(events), forgetIpfsNode: async () => { throw new Error('locked') } }
    await expect(forgetNodeData(failing)).rejects.toThrow('locked')
    expect(events).toContain('salt replaced')
  })

  it('tells the sender the salt was replaced in the same turn, before the host is put to sleep and before anything is awaited, so a stamp named after it is not one the clear retires', async () => {
    const events: string[] = []
    await forgetNodeData({
      ...deps(events),
      replaceSalt: () => { events.push('salt replaced'); queueMicrotask(() => { events.push('a turn later') }) },
      saltReplaced: () => { events.push('sender told') }
    })
    expect(events).toEqual(['ipfs node forgotten', 'salt replaced', 'sender told', 'host asleep', 'host exited', 'a turn later'])
  })

  it('tells the sender nothing when the salt could not be replaced: every stamp is still the one a site is named with', async () => {
    const events: string[] = []
    const failing = { ...deps(events), replaceSalt: () => { throw new Error('the salt file is read-only') }, saltReplaced: () => { events.push('sender told') } }
    await expect(forgetNodeData(failing)).rejects.toThrow('the salt file is read-only')
    expect(events).not.toContain('sender told')
  })

  it('ends the clear when the host could not be put to sleep, and then reports it', async () => {
    const events: string[] = []
    const failing = { ...deps(events), sleepHost: () => { throw new Error('no host to stop') }, cleared: () => { events.push('cleared') } }
    await expect(forgetNodeData(failing)).rejects.toThrow('no host to stop')
    expect(events.at(-1)).toBe('cleared')
  })

  it('ends the clear when waiting for the host fails, whether it rejects or throws, and then reports it', async () => {
    for (const hostGone of [async () => { throw new Error('the supervisor failed') }, () => { throw new Error('the supervisor failed') }]) {
      const events: string[] = []
      await expect(forgetNodeData({ ...deps(events, hostGone), cleared: () => { events.push('cleared') } })).rejects.toThrow('the supervisor failed')
      expect(events.at(-1)).toBe('cleared')
    }
  })

  it('reports the first failure when the host could not be put to sleep and the clear\'s end also fails', async () => {
    const failing = { ...deps([]), sleepHost: () => { throw new Error('no host to stop') }, cleared: () => { throw new Error('a listener failed') } }
    await expect(forgetNodeData(failing)).rejects.toThrow('no host to stop')
  })

  it('tells that cached data was cleared, and also when a step failed, so what remembers what was published forgets it too', async () => {
    const events: string[] = []
    await forgetNodeData({ ...deps(events), cleared: () => { events.push('cleared') } })
    expect(events.at(-1)).toBe('cleared')
    const failing: string[] = []
    await expect(forgetNodeData({ ...deps(failing), forgetIpfsNode: async () => { throw new Error('locked') }, cleared: () => { failing.push('cleared') } })).rejects.toThrow('locked')
    expect(failing.at(-1)).toBe('cleared')
  })
})
