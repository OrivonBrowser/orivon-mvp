import { describe, expect, it } from 'vitest'
import { heldTo } from '../held-fetch.js'

const answer = async (): Promise<Response> => new Response('{}')

describe('the fetch for one service', () => {
  it('sends an https address by the page\'s fetch and an http address over the lent connection, and follows no redirect', async () => {
    const seen: Array<{ by: string, url: string, redirect: unknown }> = []
    const held = heldTo('https://pins.example/psa', {
      https: async (url, init) => { seen.push({ by: 'https', url, redirect: init?.redirect }); return await answer() },
      http: async (url, init) => { seen.push({ by: 'http', url, redirect: init?.redirect }); return await answer() }
    })
    await held('https://pins.example/psa/pins')
    const local = heldTo('http://127.0.0.1:9094', { https: async () => await answer(), http: async (url, init) => { seen.push({ by: 'http', url, redirect: init?.redirect }); return await answer() } })
    await local('http://127.0.0.1:9094/pins')
    expect(seen).toEqual([{ by: 'https', url: 'https://pins.example/psa/pins', redirect: 'error' }, { by: 'http', url: 'http://127.0.0.1:9094/pins', redirect: 'error' }])
  })

  it('refuses any other origin, so a token is sent to the address it was checked against and no other', async () => {
    let sent = 0
    const held = heldTo('https://pins.example/psa', { https: async () => { sent += 1; return await answer() }, http: undefined })
    for (const other of ['https://elsewhere.example/pins', 'http://pins.example/pins', 'https://pins.example:8443/pins']) await expect(held(other), other).rejects.toThrow(/only made to the address/)
    expect(sent).toBe(0)
  })

  it('refuses an http address when the page was given no way to open a connection', async () => {
    await expect(heldTo('http://127.0.0.1:9094', { https: async () => await answer(), http: undefined })('http://127.0.0.1:9094/pins')).rejects.toThrow(/no connection/)
  })
})
