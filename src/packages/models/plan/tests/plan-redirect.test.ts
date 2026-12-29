import { describe, expect, it } from 'vitest'
import { ANSWER_PAGE, ListenFailed, createRedirectTab } from '../plan-redirect.js'
import { isCallback } from '../plan-sign-in.js'
import { NAVIGATION, fakeNet, requestFor } from './plan-support.js'

const BACK = 'http://127.0.0.1:1455/auth/callback?code=abc&state=mine'
const mine = (address: string): boolean => isCallback(address) && new URL(address).searchParams.get('state') === 'mine'
const turn = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 5)) }

function open (options: Parameters<typeof fakeNet>[0] = {}, signal = new AbortController().signal) {
  const fake = fakeNet(options)
  const pages: string[] = []
  const address = createRedirectTab({ net: fake.net, openPage: (url) => { pages.push(url) } }).open('https://auth.openai.com/authorize', mine, signal)
  return { fake, pages, address }
}

describe('the listener the sign-in page comes back to', () => {
  it('listens on this computer at the redirect\'s port before the page is shown, answers the redirect with one plain page, and closes', async () => {
    const { fake, pages, address } = open()
    await turn()
    expect(fake.listens).toEqual([{ port: 1455, scope: 'local' }])
    expect(pages).toEqual(['https://auth.openai.com/authorize'])
    const answer = await fake.send(requestFor(BACK))
    expect(answer.startsWith('HTTP/1.1 200 OK\r\n')).toBe(true)
    expect(answer.endsWith(`\r\n\r\n${ANSWER_PAGE}`)).toBe(true)
    expect(await address).toBe(BACK)
    expect(fake.listening).toBe(false)
    await expect(fake.send(requestFor(BACK))).rejects.toThrow('refused')
  })

  it.each<[string, string]>([
    ['another state', requestFor('http://127.0.0.1:1455/auth/callback?code=abc&state=other')],
    ['another path', requestFor('http://127.0.0.1:1455/favicon.ico')],
    ['a frame', requestFor(BACK, { ...NAVIGATION, 'sec-fetch-dest': 'iframe' })],
    ['a script\'s request', requestFor(BACK, { ...NAVIGATION, 'sec-fetch-dest': 'empty' })],
    ['another host name', requestFor(BACK, { ...NAVIGATION, host: 'evil.test:1455' })],
    ['a POST', requestFor(BACK, NAVIGATION, 'POST')]
  ])('tells %s that there is nothing there, and goes on waiting', async (_name, request) => {
    const { fake, address } = open()
    await turn()
    expect((await fake.send(request)).startsWith('HTTP/1.1 404 ')).toBe(true)
    expect(fake.listening).toBe(true)
    await fake.send(requestFor(BACK))
    expect(await address).toBe(BACK)
  })

  it('reads a request that arrives in pieces, and drops one that never ends', async () => {
    const { fake, address } = open()
    await turn()
    expect((await fake.send('x'.repeat(70_000))).startsWith('HTTP/1.1 404 ')).toBe(true)
    const whole = requestFor(BACK)
    await fake.send(whole.slice(0, 10), whole.slice(10))
    expect(await address).toBe(BACK)
  })

  it('ends with no address when the sign-in is given up, and closes', async () => {
    const given = new AbortController()
    const { fake, address } = open({}, given.signal)
    await turn()
    given.abort()
    expect(await address).toBeUndefined()
    expect(fake.listening).toBe(false)
  })

  it('shows no page when the port cannot be had, and says whether another program holds it', async () => {
    for (const [fails, taken] of [[{ code: 'limit', platformCode: 'EADDRINUSE' }, true], [{ code: 'denied' }, false]] as const) {
      const { pages, address } = open({ fails })
      const error = await address.then(() => undefined, (reason: unknown) => reason)
      expect(error).toBeInstanceOf(ListenFailed)
      expect((error as ListenFailed).taken).toBe(taken)
      expect(pages).toEqual([])
    }
  })
})
