import { describe, expect, it } from 'vitest'
import { pinningReading, refreshPinningReading } from '../../../../../main/diagnostics/pinning-hook.js'
import { PINNING_CODE } from '../../../pinning/declaration.js'
import { createPinningClient } from '../pinning-client.js'
import type { AskPinning } from '../pinning-client.js'
import { installPinning } from '../install-pinning.js'
import { PinningStats } from '../pinning-stats.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const TIMEOUT = Object.assign(new Error('late'), { code: 'timeout' })
const UNAVAILABLE = Object.assign(new Error('no provider'), { code: 'unavailable' })

function clientOver (ask: AskPinning): { client: ReturnType<typeof createPinningClient>, stats: PinningStats, lines: string[], told: boolean[] } {
  const lines: string[] = []
  const told: boolean[] = []
  const stats = new PinningStats((line) => { lines.push(line) }, () => true)
  return { client: createPinningClient({ ask, stats, standing: (set) => { told.push(set) } }), stats, lines, told }
}

describe('the browser\'s side when the integration cannot be asked', () => {
  it('has no service set, names no folder as held, and throws nothing', async () => {
    const { client } = clientOver(async () => await Promise.reject(UNAVAILABLE))
    expect(await client.service.name()).toBeUndefined()
    expect(await client.service.release(CID, undefined, async () => new Set())).toBe('no-service')
  })

  it('tells a call that ran out of time as a timeout', async () => {
    const { client } = clientOver(async (fn) => fn === 'name' ? 'pins.example' : await Promise.reject(TIMEOUT))
    expect(await client.service.release(CID)).toBe('timeout')
  })
})

describe('the question of other sites, which only the browser can answer', () => {
  it('is asked before a folder is let go of, and the integration is asked only for the folders no other site keeps', async () => {
    const asked: unknown[][] = []
    const { client, lines } = clientOver(async (fn, args) => { asked.push([fn, ...args]); return fn === 'name' ? 'pins.example' : 'released' })
    expect(await client.service.releaseMany([CID, 'bafy2'], undefined, async () => new Set([CID]))).toBe('released')
    expect(asked).toEqual([['name'], ['release', ['bafy2']]])
    expect(lines).toEqual(['[ipfs-pinning] release: kept-for-another', '[ipfs-pinning] release: released'])
    expect(lines.join('\n')).not.toContain(CID)
  })

  it('asks the integration nothing, and says it may still hold a copy, when it cannot be told', async () => {
    const asked: string[] = []
    const { client } = clientOver(async (fn) => { asked.push(fn); return 'pins.example' })
    expect(await client.service.release(CID, undefined, async () => undefined)).toBe('unchecked')
    expect(asked).toEqual(['name'])
  })

  it('is not asked at all while no service is set', async () => {
    let others = 0
    const { client } = clientOver(async () => null)
    expect(await client.service.release(CID, undefined, async () => { others += 1; return new Set() })).toBe('no-service')
    expect(others).toBe(0)
  })
})

describe('whether a service is set, as the report states it', () => {
  it('is told by every answer that says so: a name, a request that found none, a view', async () => {
    const answers: Record<string, unknown> = { name: 'pins.example', view: { set: false, persistent: false } }
    const { client, told } = clientOver(async (fn) => answers[fn])
    await client.service.name()
    expect(told).toEqual([true])
    answers['name'] = null
    expect(await client.service.release(CID, undefined, async () => new Set())).toBe('no-service')
    expect(told).toEqual([true, false])
    answers['view'] = { set: true, host: 'pins.example', persistent: true }
    await client.refresh()
    expect(told.at(-1)).toBe(true)
  })

  it('is told nothing by an ask that failed, since that says nothing of the service', async () => {
    const { client, told } = clientOver(async () => await Promise.reject(UNAVAILABLE))
    await client.service.name()
    await client.service.release(CID, undefined, async () => new Set())
    await client.refresh()
    expect(told).toEqual([])
  })

  it('follows a connection the page set up through the integration, which the browser never made, in the build of the report after it', async () => {
    let set = false
    const installed = installPinning({
      callInternal: () => async (...call) => call[2] === 'view' ? { set, persistent: true } : 'asked',
      log: () => undefined
    })
    const built = async (): Promise<boolean> => {
      refreshPinningReading()
      await new Promise<void>((resolve) => { setImmediate(resolve) })
      return pinningReading().serviceSet
    }
    expect(await built()).toBe(false)
    set = true
    expect(await built()).toBe(true)
    set = false
    expect(await built()).toBe(false)
    expect(Object.keys(installed.stats.reading())).toEqual(['serviceSet', 'releases'])
  })

  it('does not hold a report for the integration, and asks it once at a time however many reports are built meanwhile', async () => {
    let views = 0
    let answer: (view: unknown) => void = () => {}
    installPinning({
      callInternal: () => async (...call) => {
        if (call[2] !== 'view') return 'asked'
        views += 1
        return await new Promise((resolve) => { answer = resolve })
      },
      log: () => undefined
    })
    expect(views).toBe(1)
    const before = pinningReading().serviceSet
    refreshPinningReading()
    refreshPinningReading()
    refreshPinningReading()
    expect(views).toBe(1)
    expect(pinningReading().serviceSet).toBe(before)
    answer({ set: true, persistent: true })
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    expect(pinningReading().serviceSet).toBe(true)
    refreshPinningReading()
    expect(views).toBe(2)
  })
})

describe('the door to the router', () => {
  it('asks PINNING_0_1 as the browser, for work no tab caused, and reads the report from what it counted', async () => {
    const calls: unknown[][] = []
    const installed = installPinning({
      callInternal: () => async (...call) => { calls.push(call.slice(0, 5)); return call[2] === 'name' ? 'pins.example' : call[2] === 'view' ? { set: true, host: 'pins.example', persistent: true } : 'released' },
      log: () => undefined
    })
    expect(await installed.service.release(CID, undefined, async () => new Set())).toBe('released')
    expect(calls).toContainEqual(['internal:browser', PINNING_CODE, 'release', [[CID]], { background: true }])
    expect(installed.stats.reading().releases).toMatchObject({ released: 1 })
  })

  it('is no service before the standards have started', async () => {
    const installed = installPinning({ callInternal: () => undefined, log: () => undefined })
    expect(await installed.service.name()).toBeUndefined()
  })
})
