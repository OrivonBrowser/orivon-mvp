import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { callPageFunction } from '../dev-page-call.js'

/** A page whose `window` holds `functions`, as `executeJavaScript` would run a script in it. */
const pageWith = (functions: Record<string, (argument: unknown) => unknown>): Parameters<typeof callPageFunction>[0] => ({
  executeJavaScript: async (script: string) => await (runInNewContext(script, { window: functions }) as Promise<never>)
})

describe('callPageFunction', () => {
  it('returns what a function of the page returned, whether it is async or not', async () => {
    const page = pageWith({ twice: (argument) => Number(argument) * 2, later: async (argument) => await Promise.resolve({ got: argument }) })
    expect(await callPageFunction(page, 'twice', 21)).toBe(42)
    expect(await callPageFunction(page, 'later', 'x')).toEqual({ got: 'x' })
  })

  it('hands the page null when no argument is given, and returns nothing for a function that returns nothing', async () => {
    const page = pageWith({ echo: (argument) => argument, nothing: () => undefined })
    expect(await callPageFunction(page, 'echo', undefined)).toBeNull()
    expect(await callPageFunction(page, 'nothing', undefined)).toBeUndefined()
  })

  it('throws an error that names what the page threw, a thrown error and a rejection alike', async () => {
    class Quota extends Error { override name = 'QuotaExceededError' }
    const page = pageWith({
      sync: () => { throw new Quota('the store is full') },
      rejected: async () => { throw new Quota('the cache is full') }
    })
    await expect(callPageFunction(page, 'sync', null)).rejects.toThrow('sync threw QuotaExceededError: the store is full')
    await expect(callPageFunction(page, 'rejected', null)).rejects.toThrow('rejected threw QuotaExceededError: the cache is full')
  })

  it('throws for a function the page does not have, naming it', async () => {
    await expect(callPageFunction(pageWith({}), 'missing', null)).rejects.toThrow(/^missing threw TypeError: /)
  })
})
