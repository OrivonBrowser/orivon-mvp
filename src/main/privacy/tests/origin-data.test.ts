import { describe, expect, it, vi } from 'vitest'
import { clearOriginData, DATA_WITHOUT_COOKIES } from '../origin-data.js'

interface Stored { name: string, domain: string, path?: string }

function sessionWith (stored: Stored[]): { session: Parameters<typeof clearOriginData>[0], clearData: ReturnType<typeof vi.fn>, left: () => string[] } {
  let jar = [...stored]
  const clearData = vi.fn(async () => {})
  const cookies = {
    get: async (filter: { name?: string }) => jar.filter((cookie) => filter.name === undefined || cookie.name === filter.name),
    remove: async (url: string, name: string) => { jar = jar.filter((cookie) => !(cookie.name === name && new URL(url).hostname === cookie.domain.replace(/^\./, ''))) },
    set: async () => {},
    flushStore: async () => {}
  }
  return { session: { clearData, cookies } as unknown as Parameters<typeof clearOriginData>[0], clearData, left: () => jar.map((cookie) => cookie.domain) }
}

describe('clearing one origin', () => {
  it('removes that host\'s cookies and no sibling\'s or parent\'s', async () => {
    const { session, left, clearData } = sessionWith([
      { name: 'a', domain: 'docs.example.com' },
      { name: 'b', domain: '.docs.example.com' },
      { name: 'c', domain: 'mail.example.com' },
      { name: 'd', domain: '.example.com' }
    ])
    await clearOriginData(session, 'https://docs.example.com')
    expect(left()).toEqual(['mail.example.com', '.example.com'])
    expect(clearData).toHaveBeenCalledWith({ origins: ['https://docs.example.com'], dataTypes: [...DATA_WITHOUT_COOKIES] })
  })

  it('never asks `clearData` for cookies, which it would remove for the whole domain', () => {
    expect(DATA_WITHOUT_COOKIES).not.toContain('cookies')
  })

  it('fails when the cookies cannot be read', async () => {
    const session = { clearData: async () => {}, cookies: { get: async () => { throw new Error('jar') } } } as unknown as Parameters<typeof clearOriginData>[0]
    await expect(clearOriginData(session, 'https://docs.example.com')).rejects.toThrow('jar')
  })
})
