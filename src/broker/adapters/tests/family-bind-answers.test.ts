// A bind for this computer only, where the system lets 127.0.0.1 be bound beside a program on every interface: a port
// something answers on is taken.

import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { describe, expect, it } from 'vitest'
import { bindFamilies } from '../family-bind.js'
import { loopbackAnswers } from '../loopback-answers.js'

const never = new AbortController().signal
const open = async (address: string, port: number): Promise<{ address: string, port: number }> => ({ address, port })
const close = async (): Promise<void> => {}

/** Something answers on `held` at 127.0.0.1. */
function answering (held: number): { asked: string[], answers: (address: string, port: number) => Promise<boolean> } {
  const asked: string[] = []
  return { asked, answers: async (address, port) => { asked.push(address); return address === '127.0.0.1' && port === held } }
}

describe('a local bind outside Linux', () => {
  for (const platform of ['darwin', 'win32'] as const) {
    for (const family of ['ipv4', 'ipv6', 'both'] as const) {
      it(`${platform}, '${family}': refuses a port something answers on, and takes a free one`, async () => {
        const { answers } = answering(5000)
        const asked = { ranges: [{ lo: 5000, hi: 5000 }], family, scope: 'local', signal: never, platform, open, close, answers } as const
        await expect(bindFamilies(asked)).rejects.toMatchObject({ code: 'limit', platformCode: 'EADDRINUSE' })
        expect((await bindFamilies({ ...asked, ranges: [{ lo: 5001, hi: 5001 }] })).port).toBe(5001)
      })
    }
  }

  it('asks nothing about a port this origin itself holds on IPv4', async () => {
    const { answers, asked } = answering(5000)
    await bindFamilies({ ranges: [{ lo: 5000, hi: 5000 }], family: 'ipv6', scope: 'local', signal: never, platform: 'darwin', open, close, answers, ownsIpv4: () => 'local' })
    expect(asked).not.toContain('127.0.0.1')
  })

  it('asks nothing on Linux, which refuses the bind itself, nor for a network listener', async () => {
    const { answers, asked } = answering(5000)
    const bind = { ranges: [{ lo: 5000, hi: 5000 }], family: 'both', signal: never, open, close, answers } as const
    await bindFamilies({ ...bind, scope: 'local', platform: 'linux' })
    await bindFamilies({ ...bind, scope: 'network', platform: 'darwin' })
    expect(asked).toEqual([])
  })
})

describe('loopbackAnswers', () => {
  it('says whether a program on every interface serves the port on this computer', async () => {
    const server = createServer()
    await new Promise<void>((resolve) => { server.listen(0, '0.0.0.0', resolve) })
    const { port } = server.address() as AddressInfo
    expect(await loopbackAnswers('127.0.0.1', port)).toBe(true)
    await new Promise((resolve) => { server.close(resolve) })
    expect(await loopbackAnswers('127.0.0.1', port)).toBe(false)
  })
})
