import { describe, expect, it } from 'vitest'
import { EgressRefused } from '../../../../protocols/gateways/allowlisted-fetch.js'
import { createCcipRequest } from '../ccip.js'

const SENDER = `0x${'ab'.repeat(20)}` as const

function gateway (answer: () => Response): { asked: string[], ask: (url: string) => Promise<string> } {
  const asked: string[] = []
  const request = createCcipRequest(async (url) => { asked.push(String(url)); return answer() })
  return { asked, ask: async (url) => await request({ sender: SENDER, data: '0x01', urls: [url] }, new AbortController().signal) }
}

describe('where an offchain lookup goes', () => {
  it('asks a gateway on the internet', async () => {
    const { asked, ask } = gateway(() => new Response('0x1234'))
    expect(await ask('https://gateway.example/{sender}/{data}')).toBe('0x1234')
    expect(asked).toHaveLength(1)
  })

  it.each(['https://localhost/{data}', 'https://printer.local/{data}', 'https://intranet/{data}', 'https://192.168.1.1/{data}', 'https://[::1]/{data}'])('asks nothing of %s', async (url) => {
    const { asked, ask } = gateway(() => new Response('0x'))
    await expect(ask(url)).rejects.toBeInstanceOf(EgressRefused)
    expect(asked).toEqual([])
  })

  it('follows no redirect, and says that the gateway redirected', async () => {
    const opaque = new Response(null)
    Object.defineProperty(opaque, 'type', { value: 'opaqueredirect' })
    for (const answer of [() => opaque, () => new Response(null, { status: 301, headers: { location: '/next' } })]) {
      const { asked, ask } = gateway(answer)
      await expect(ask('https://gateway.example/{data}')).rejects.toThrow('gateway.example redirected')
      expect(asked).toHaveLength(1)
    }
  })
})
