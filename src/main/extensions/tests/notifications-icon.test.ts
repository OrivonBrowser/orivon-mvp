import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'

// The icon of a notification: an extension's own file however it is written, and no notification is lost over
// an address the browser does not read.
const made: Array<{ icon?: string }> = []
vi.mock('electron', () => ({
  app: { name: 'Orivon' },
  Notification: class {
    show = vi.fn()
    close = vi.fn()
    on = vi.fn()
    once = vi.fn()
    constructor (options: { icon?: string }) { made.push(options) }
  }
}))

const { NotificationsAPI } = await import('../../../../vendor/electron-chrome-extensions/src/browser/api/notifications.js')

const EXT = 'a'.repeat(32)
const root = mkdtempSync(join(tmpdir(), 'orivon-notification-'))
mkdirSync(join(root, 'icons'))
writeFileSync(join(root, 'icons', 'a b.png'), 'x')
afterAll(() => { rmSync(root, { recursive: true, force: true }) })

async function create (iconUrl: string): Promise<void> {
  const handlers = new Map<string, (...args: any[]) => unknown>()
  const router = { apiHandler: () => (name: string, fn: (...args: any[]) => unknown) => { handlers.set(name, fn) }, sendEvent: vi.fn() }
  new NotificationsAPI({ router, session: { extensions: { on: vi.fn() } } } as never)
  await handlers.get('notifications.create')!({ extension: { id: EXT, path: root } }, { type: 'basic', iconUrl, title: 't', message: 'm' })
}

describe('a notification\'s iconUrl', () => {
  it.each([`chrome-extension://${EXT}/icons/a%20b.png`, 'icons/a b.png', '/icons/a b.png'])('shows the extension\'s own file named %s', async (iconUrl) => {
    made.length = 0
    await create(iconUrl)
    expect(made[0]?.icon).toBe(join(root, 'icons', 'a b.png'))
  })

  it.each(['https://example.com/i.png', 'blob:chrome-extension://aaaa/1'])('shows without an icon for %s', async (iconUrl) => {
    made.length = 0
    await create(iconUrl)
    expect(made).toHaveLength(1)
    expect(made[0]?.icon).toBeUndefined()
  })

  it.each([`chrome-extension://${'b'.repeat(32)}/icons/a%20b.png`, `chrome-extension://${EXT}/missing.png`, 'missing.png'])('refuses %s', async (iconUrl) => {
    made.length = 0
    await expect(create(iconUrl)).rejects.toThrow('Invalid iconUrl')
    expect(made).toHaveLength(0)
  })
})
