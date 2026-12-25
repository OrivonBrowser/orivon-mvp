// What a direct request verifies its server against, when the process's own default is not enough.

import { createSecureContext } from 'node:tls'
import { describe, expect, it, vi } from 'vitest'
import { createDirectFetch } from '../direct-fetch.js'

const sent = vi.hoisted(() => [] as Array<Record<string, unknown>>)
vi.mock('node:https', async (original) => ({
  ...await original<typeof import('node:https')>(),
  request: (options: Record<string, unknown>) => { sent.push(options); throw new Error('not sent') }
}))

describe('a direct request', () => {
  it('is verified against the context it was given', async () => {
    const context = createSecureContext()
    const fetch = createDirectFetch({ secureContext: async () => context })
    await expect(fetch('https://server.test/x', undefined, ['93.184.216.34'])).rejects.toThrow('not sent')
    expect(sent.at(-1)?.['secureContext']).toBe(context)
  })

  it('keeps the process\'s own trust when the system adds nothing', async () => {
    const fetch = createDirectFetch({ secureContext: async () => undefined })
    await expect(fetch('https://server.test/x', undefined, ['93.184.216.34'])).rejects.toThrow('not sent')
    expect(sent.at(-1)).not.toHaveProperty('secureContext')
  })
})
