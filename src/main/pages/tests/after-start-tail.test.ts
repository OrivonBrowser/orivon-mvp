import { afterEach, describe, expect, it, vi } from 'vitest'
import type { InternalCaller, InternalDomain } from '../internal-ipc.js'

afterEach(() => { vi.resetModules() })

const caller = {} as InternalCaller

async function load () {
  vi.resetModules()
  const [{ afterStartTail }, webReady] = await Promise.all([import('../after-start-tail.js'), import('../../startup/web-ready.js')])
  return { afterStartTail, ...webReady }
}

const settled = async (promise: Promise<unknown>): Promise<boolean> => await Promise.race([promise.then(() => true), new Promise<boolean>((resolve) => { setTimeout(() => { resolve(false) }, 10) })])

describe('a domain that answers once the start has restored the installed apps', () => {
  it('answers nothing before the tail has ended, then answers each call as it would have, in the order asked', async () => {
    const { afterStartTail, openWebContent } = await load()
    const seen: unknown[] = []
    const domain: InternalDomain = { pages: ['settings'], handle: (command) => { seen.push(command); return `answer to ${String(command)}` } }
    const waiting = afterStartTail(domain)

    const first = Promise.resolve(waiting.handle('one', caller))
    const second = Promise.resolve(waiting.handle('two', caller))
    expect(await settled(first)).toBe(false)
    expect(seen).toEqual([])

    openWebContent()
    expect(await first).toBe('answer to one')
    expect(await second).toBe('answer to two')
    expect(seen).toEqual(['one', 'two'])
  })

  it('answers once the tail has ended while web pages still wait for something else', async () => {
    const { afterStartTail, holdWebContent, isWebContentReady, openWebContent } = await load()
    holdWebContent('the packages', new Promise(() => {}), 60_000)
    const answer = Promise.resolve(afterStartTail({ pages: ['settings'], handle: () => 'drawn' }).handle(undefined, caller))
    expect(await settled(answer)).toBe(false)

    openWebContent()
    expect(await answer).toBe('drawn')
    expect(isWebContentReady()).toBe(false)
  })

  it('keeps the pages that may use the domain, and answers at once once the gate has opened', async () => {
    const { afterStartTail, openWebContent } = await load()
    openWebContent()
    const waiting = afterStartTail({ pages: ['settings'], handle: () => 'now' })

    expect(waiting.pages).toEqual(['settings'])
    expect(await settled(Promise.resolve(waiting.handle(undefined, caller)))).toBe(true)
  })
})
