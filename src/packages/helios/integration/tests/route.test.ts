import { describe, expect, it } from 'vitest'
import { routePaceOf } from '../route.js'

const answering = (status: number, values: Record<string, string>) => async () => ({ status, json: async () => ({ values }) })

describe('the pace of the route this page runs on', () => {
  it('is a tunnel\'s for a page told it is on one, and the direct connection\'s for every other', async () => {
    expect((await routePaceOf(answering(200, { 'orivon-route': 'nym' }))).id).toBe('tunnel')
    for (const ask of [answering(200, {}), answering(404, {}), async () => { throw new Error('refused') }]) expect((await routePaceOf(ask)).id).toBe('direct')
  })
})
