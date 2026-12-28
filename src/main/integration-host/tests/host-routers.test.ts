import { describe, expect, it, vi } from 'vitest'
import { createHostRouters, releaseAtQuit } from '../host-routers.js'

function router (log: string[], name: string, fails = false) {
  return {
    open: async (port: number) => ({ state: 'mapped' as const, port }),
    close: async () => {},
    closeAll: async () => {
      log.push(`${name} start`)
      await new Promise<void>((resolve) => { setImmediate(resolve) })
      log.push(`${name} end`)
      if (fails) throw new Error('the router did not answer')
    }
  }
}

describe('letting go of the routers of the live hosts at quit', () => {
  it('lets go of every port of every live router and waits for each to finish', async () => {
    const log: string[] = []
    const routers = createHostRouters()
    routers.track(router(log, 'a'))
    routers.track(router(log, 'b'))
    await routers.closeAll()
    expect(log.sort()).toEqual(['a end', 'a start', 'b end', 'b start'])
  })

  it('leaves out a router whose host ended and let go of its own ports, and lets go of it once at most', async () => {
    const log: string[] = []
    const routers = createHostRouters()
    const ended = routers.track(router(log, 'ended'))
    routers.track(router(log, 'live'))
    await ended.closeAll()
    expect(log).toEqual(['ended start', 'ended end'])
    await routers.closeAll()
    await routers.closeAll()
    expect(log.filter((line) => line.startsWith('live'))).toEqual(['live start', 'live end'])
    expect(log.filter((line) => line.startsWith('ended'))).toEqual(['ended start', 'ended end'])
  })

  it('goes on with the others when one cannot let go, and never rejects', async () => {
    const log: string[] = []
    const routers = createHostRouters()
    routers.track(router(log, 'bad', true))
    routers.track(router(log, 'good'))
    await expect(routers.closeAll()).resolves.toBeUndefined()
    expect(log).toContain('good end')
  })

  it('has nothing to wait for with no host', async () => {
    await expect(createHostRouters().closeAll()).resolves.toBeUndefined()
  })

  it('hands back a router that opens and closes ports as the host\'s did', async () => {
    const routers = createHostRouters()
    const tracked = routers.track(router([], 'a'))
    expect(await tracked.open(49_200)).toEqual({ state: 'mapped', port: 49_200 })
  })
})

describe('what a quit lets go of', () => {
  const settled = async (work: Promise<void>): Promise<boolean> => await Promise.race([work.then(() => true), new Promise<boolean>((resolve) => { setTimeout(() => { resolve(false) }, 50) })])

  it('ends the programs while a router has not answered, and waits for both', async () => {
    let answer = (): void => {}
    const programs = vi.fn(async () => {})
    const quit = releaseAtQuit({ closeAll: async () => { await new Promise<void>((resolve) => { answer = resolve }) } }, { endAtQuit: programs })
    expect(programs).toHaveBeenCalledOnce()
    expect(await settled(quit)).toBe(false)
    answer()
    expect(await settled(quit)).toBe(true)
  })

  it('waits for the programs too, and needs none', async () => {
    const quit = releaseAtQuit({ closeAll: async () => {} }, { endAtQuit: async () => { await new Promise(() => {}) } })
    expect(await settled(quit)).toBe(false)
    expect(await settled(releaseAtQuit({ closeAll: async () => {} }, undefined))).toBe(true)
  })
})
