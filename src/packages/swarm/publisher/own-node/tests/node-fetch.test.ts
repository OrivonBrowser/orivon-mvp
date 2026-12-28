import { describe, expect, it } from 'vitest'
import { NodeRefused, createNodeFetch } from '../node-fetch.js'

const ORIGIN = 'http://127.0.0.1:1633'
const TOKEN = 'tok-abcdef123456'

describe('the one fetch that asks the node the person named', () => {
  it('sends the token as the header of a request to the node, and replaces any header a caller set', async () => {
    const headers: Array<string | null> = []
    const fetch = createNodeFetch({ origin: ORIGIN, deadlineMs: 1000, token: async () => TOKEN, send: async (_url, init) => { headers.push(new Headers(init?.headers).get('authorization')); return new Response('ok') } })
    await fetch(`${ORIGIN}/health`, { headers: { authorization: 'Bearer other' } })
    expect(headers).toEqual([`Bearer ${TOKEN}`])
  })

  it('makes no request for another address, so the token goes nowhere else', async () => {
    let sent = 0
    const fetch = createNodeFetch({ origin: ORIGIN, deadlineMs: 1000, token: async () => TOKEN, send: async () => { sent++; return new Response('ok') } })
    await expect(fetch('http://127.0.0.1:9999/health')).rejects.toBeInstanceOf(NodeRefused)
    await expect(fetch('http://localhost:1633/health')).rejects.toBeInstanceOf(NodeRefused)
    expect(sent).toBe(0)
  })

  it('follows no redirect and takes no answer from a cache', async () => {
    let asked: RequestInit | undefined
    const fetch = createNodeFetch({ origin: ORIGIN, deadlineMs: 1000, token: async () => undefined, send: async (_url, init) => { asked = init; return new Response('ok') } })
    await fetch(`${ORIGIN}/health`)
    expect(asked).toMatchObject({ redirect: 'manual', cache: 'no-store' })
    expect(new Headers(asked?.headers).has('authorization')).toBe(false)
  })

  it('takes the token out of the words of a failure', async () => {
    const fetch = createNodeFetch({ origin: ORIGIN, deadlineMs: 1000, token: async () => TOKEN, send: async () => { throw new Error(`refused for ${TOKEN}`) } })
    const failure = await fetch(`${ORIGIN}/health`).catch((error: unknown) => error as Error)
    expect((failure as Error).message).not.toContain(TOKEN)
  })

  it('ends an answer larger than the bound', async () => {
    const fetch = createNodeFetch({ origin: ORIGIN, deadlineMs: 1000, token: async () => undefined, maxAnswerBytes: 8, send: async () => new Response(new Uint8Array(64)) })
    const response = await fetch(`${ORIGIN}/chunks/x`)
    await expect(response.arrayBuffer()).rejects.toThrow()
  })
})
