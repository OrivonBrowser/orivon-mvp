import { describe, expect, it } from 'vitest'
import { createProxyAsker, unlessProxied } from '../proxy-asker.js'
import type { FromHost } from '../protocol.js'

const answering = (direct: boolean): { asker: ReturnType<typeof createProxyAsker>, asked: string[] } => {
  const asked: string[] = []
  const asker = createProxyAsker((message: FromHost) => {
    if (message.type !== 'proxy-lookup') return
    asked.push(message.origin)
    queueMicrotask(() => { asker.receive({ type: 'proxy-answer', id: message.id, origin: message.origin, direct }) })
  })
  return { asker, asked }
}

const dials = async (direct: boolean, url: string): Promise<{ sent: string[], asked: string[] }> => {
  const sent: string[] = []
  const { asker, asked } = answering(direct)
  const fetch = unlessProxied(async (target) => { sent.push(`pinned ${target}`); return new Response('') }, async (target, init) => { sent.push(`named ${target} ${String(init?.redirect)} ${String(init?.credentials)}`); return new Response('') }, asker.direct)
  await fetch(url, {}, ['93.184.216.34'])
  return { sent, asked }
}

describe('a dial at a checked address', () => {
  it('is made only while main says no proxy applies to that server', async () => {
    expect(await dials(true, 'https://files.example/a?b')).toEqual({ sent: ['pinned https://files.example/a?b'], asked: ['https://files.example'] })
    expect((await dials(false, 'https://files.example/a')).sent).toEqual(['named https://files.example/a manual omit'])
  })

  it('never sends a plain-HTTP server by name, and sends one at its own address', async () => {
    await expect(dials(false, 'http://files.example/a')).rejects.toThrow('a proxy is in the way')
    expect((await dials(false, 'http://93.184.216.34/a')).sent).toEqual(['named http://93.184.216.34/a manual omit'])
  })

  it('takes a proxy to apply when main does not answer in time, or answers for another server', async () => {
    const silent = createProxyAsker(() => {}, 5)
    expect(await silent.direct('https://files.example/')).toBe(false)
    const crossed = createProxyAsker((message) => { if (message.type === 'proxy-lookup') queueMicrotask(() => { crossed.receive({ type: 'proxy-answer', id: message.id, origin: 'https://other.example', direct: true }) }) }, 5)
    expect(await crossed.direct('https://files.example/')).toBe(false)
  })
})
