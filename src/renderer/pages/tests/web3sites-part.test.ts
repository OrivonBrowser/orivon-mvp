import { describe, expect, it, vi } from 'vitest'
import { Web3sitesPart } from '../settings/web3sites/web3sites-part.js'
import type { OrivonInternal } from '../shared/bridge.js'

describe('Web3sitesPart.setRoute when main refuses', () => {
  it('remembers the refusal for the row until the next press, and a failed request counts as one', async () => {
    const request = vi.fn(async (_domain: string, command: { type: string }) => command.type === 'list' ? { apps: [], identity: 'keychain' } : { ok: false })
    const apps = new Web3sitesPart({ request } as unknown as OrivonInternal, () => {})

    await apps.setRoute('https://app.example', 'nym')
    expect(apps.routeRefused.has('https://app.example')).toBe(true)

    request.mockImplementation(async (_domain: string, command: { type: string }) => command.type === 'list' ? { apps: [], identity: 'keychain' } : { ok: true })
    await apps.setRoute('https://app.example', 'nym')
    expect(apps.routeRefused.has('https://app.example')).toBe(false)

    request.mockImplementation(async (_domain: string, command: { type: string }) => { if (command.type === 'list') return { apps: [], identity: 'keychain' }; throw new Error('closed') })
    await apps.setRoute('https://app.example', null)
    expect(apps.routeRefused.has('https://app.example')).toBe(true)
  })
})

describe('Web3sitesPart.setRoute', () => {
  it('asks main to switch the route and reads the list again', async () => {
    const request = vi.fn(async (_domain: string, command: { type: string }) => command.type === 'list' ? { apps: [], identity: 'keychain' } : { ok: true })
    const apps = new Web3sitesPart({ request } as unknown as OrivonInternal, () => {})

    await apps.setRoute('https://app.example', 'nym')

    expect(request.mock.calls.map(([domain, command]) => [domain, (command as { type: string }).type])).toEqual([['apps', 'setRoute'], ['apps', 'list']])
    expect(request).toHaveBeenCalledWith('apps', { type: 'setRoute', origin: 'https://app.example', kind: 'nym' })
  })
})

describe('Web3sitesPart.setCapability', () => {
  const ROW = { capability: 'https.connect', on: true, canTurnOn: true, warning: false, message: 'Connect to a.example', patterns: ['a.example:443'] }

  it('sends the switch with the patterns its row offered, and reads the list again', async () => {
    const request = vi.fn(async (_domain: string, command: { type: string }) => command.type === 'list' ? { apps: [], identity: 'keychain' } : { ok: true })
    const apps = new Web3sitesPart({ request } as unknown as OrivonInternal, () => {})

    await apps.setCapability('https://app.example', ROW, false)
    expect(request).toHaveBeenCalledWith('apps', { type: 'setCapability', origin: 'https://app.example', capability: 'https.connect', on: false, patterns: ['a.example:443'] })
    expect(request).toHaveBeenLastCalledWith('apps', { type: 'list' })
    expect(apps.capabilityRefused.size).toBe(0)
  })

  it('remembers a turn-on that main refused, or that failed, until the next press', async () => {
    const request = vi.fn(async (_domain: string, command: { type: string }): Promise<unknown> => command.type === 'list' ? { apps: [], identity: 'keychain' } : { ok: false, reason: 'stale' })
    const apps = new Web3sitesPart({ request } as unknown as OrivonInternal, () => {})

    await apps.setCapability('https://app.example', ROW, true)
    expect(apps.capabilityRefused.get('https://app.example|https.connect')).toBe(true)

    request.mockImplementation(async (_domain: string, command: { type: string }) => command.type === 'list' ? { apps: [], identity: 'keychain' } : { ok: true })
    await apps.setCapability('https://app.example', ROW, true)
    expect(apps.capabilityRefused.size).toBe(0)
  })

  it('holds the switch while its request is in flight, and sends a second press of it nowhere', async () => {
    let release: () => void = () => {}
    const request = vi.fn(async (_domain: string, command: { type: string }): Promise<unknown> => {
      if (command.type === 'list') return { apps: [], identity: 'keychain' }
      await new Promise<void>((resolve) => { release = resolve })
      return { ok: true }
    })
    const changed = vi.fn()
    const apps = new Web3sitesPart({ request } as unknown as OrivonInternal, changed)
    const key = 'https://app.example|https.connect'

    const first = apps.setCapability('https://app.example', ROW, false)
    expect(apps.capabilityBusy.has(key)).toBe(true)
    expect(changed).toHaveBeenCalled()
    await apps.setCapability('https://app.example', ROW, true)
    expect(request.mock.calls.filter(([, command]) => (command as { type: string }).type === 'setCapability')).toHaveLength(1)

    release()
    await first
    expect(apps.capabilityBusy.has(key)).toBe(false)
  })

  it('frees the switch when its request failed', async () => {
    const request = vi.fn(async (_domain: string, command: { type: string }): Promise<unknown> => {
      if (command.type === 'list') return { apps: [], identity: 'keychain' }
      throw new Error('gone')
    })
    const apps = new Web3sitesPart({ request } as unknown as OrivonInternal, () => {})
    await apps.setCapability('https://app.example', ROW, false)
    expect(apps.capabilityBusy.size).toBe(0)
  })

  it('remembers which way the switch was moved, so the row can say what could not be done', async () => {
    const request = vi.fn(async (_domain: string, command: { type: string }): Promise<unknown> => command.type === 'list' ? { apps: [], identity: 'keychain' } : { ok: false })
    const apps = new Web3sitesPart({ request } as unknown as OrivonInternal, () => {})

    await apps.setCapability('https://app.example', ROW, false)
    expect(apps.capabilityRefused.get('https://app.example|https.connect')).toBe(false)
  })
})

const row = (origin: string): Record<string, unknown> => ({ origin, appName: 'A', display: origin, icon: null, keptOffline: null, capabilityRows: [], pickedPathRows: [], deviceRows: [], linkSchemes: [], siteRows: [], storage: { filesBytes: 0, codeBytes: 0 }, route: { state: 'off', via: null, blocked: {} } })

describe('Web3sitesPart.load', () => {
  it('says the list is unknown when main does not answer the first request, and clears that on the next answer', async () => {
    let answer = false
    const bridge = { request: async () => { if (!answer) throw new Error('no answer'); return { apps: [], identity: 'keychain' } } } as unknown as OrivonInternal
    const apps = new Web3sitesPart(bridge, () => {})

    await apps.load()
    await vi.waitFor(() => { expect(apps.failed).toBe(true) })
    expect(apps.sites).toEqual([])

    answer = true
    await apps.fetch()
    expect(apps.failed).toBe(false)
  })
})

describe('Web3sitesPart.handle', () => {
  it('reloads the list on apps.changed', async () => {
    vi.useFakeTimers()
    let calls = 0
    const bridge = { request: async () => { calls += 1; return { apps: [], identity: 'not-started' } } } as unknown as OrivonInternal
    const apps = new Web3sitesPart(bridge, () => {})

    expect(apps.handle('apps.changed')).toBe(true)
    await vi.advanceTimersByTimeAsync(1000)

    expect(calls).toBe(1)
    vi.useRealTimers()
  })

  it('coalesces a burst of apps.changed into one reload', async () => {
    vi.useFakeTimers()
    let calls = 0
    const bridge = { request: async () => { calls += 1; return { apps: [], identity: 'not-started' } } } as unknown as OrivonInternal
    const apps = new Web3sitesPart(bridge, () => {})

    apps.handle('apps.changed')
    apps.handle('apps.changed')
    apps.handle('apps.changed')
    await vi.advanceTimersByTimeAsync(1000)

    expect(calls).toBe(1)
    vi.useRealTimers()
  })

  it('ignores any other topic', () => {
    const bridge = { request: async () => { throw new Error('must not be called') } } as unknown as OrivonInternal
    expect(new Web3sitesPart(bridge, () => {}).handle('settings.changed')).toBe(false)
  })
})

describe('Web3sitesPart.load', () => {
  it('returns at once and fills the list when main answers', async () => {
    let answer: (reply: unknown) => void = () => {}
    const bridge = { request: () => new Promise((resolve) => { answer = resolve }) } as unknown as OrivonInternal
    const notify = vi.fn()
    const apps = new Web3sitesPart(bridge, notify)

    await apps.load()
    expect(apps.sites).toBeNull()
    answer({ apps: [row('https://a.example')], identity: 'keychain' })
    await vi.waitFor(() => { expect(apps.sites).toHaveLength(1) })
    expect(apps.identity).toBe('keychain')
    expect(notify).toHaveBeenCalled()
  })

  it('shows an empty list when main cannot answer, not grey rows for ever', async () => {
    const bridge = { request: async () => { throw new Error('closed') } } as unknown as OrivonInternal
    const apps = new Web3sitesPart(bridge, () => {})
    await apps.load()
    await vi.waitFor(() => { expect(apps.sites).toEqual([]) })
  })

  it('reads again after a request that came while one was under way, so the list is never older than the last change', async () => {
    const replies = [{ apps: [row('https://a.example')], identity: 'keychain' }, { apps: [row('https://a.example'), row('https://b.example')], identity: 'keychain' }]
    let calls = 0
    const bridge = { request: async () => replies[calls++] } as unknown as OrivonInternal
    const apps = new Web3sitesPart(bridge, () => {})

    await Promise.all([apps.fetch(), apps.fetch()])

    expect(calls).toBe(2)
    expect(apps.sites).toHaveLength(2)
  })
})

describe('Web3sitesPart.toggle', () => {
  it('opens and closes a row and redraws the page each time', () => {
    const notify = vi.fn()
    const apps = new Web3sitesPart({ request: async () => undefined } as unknown as OrivonInternal, notify)
    apps.toggle('https://a.example')
    expect(apps.open.has('https://a.example')).toBe(true)
    apps.toggle('https://a.example')
    expect(apps.open.has('https://a.example')).toBe(false)
    expect(notify).toHaveBeenCalledTimes(2)
  })

  it('keeps the open rows open across a reload, and forgets one whose site is gone', async () => {
    const replies = [{ apps: [row('https://a.example'), row('https://b.example')], identity: 'keychain' }, { apps: [row('https://a.example')], identity: 'keychain' }]
    let calls = 0
    const apps = new Web3sitesPart({ request: async (domain: string) => domain === 'apps' ? replies[calls++] : undefined } as unknown as OrivonInternal, () => {})
    await apps.fetch()
    apps.toggle('https://a.example')
    apps.toggle('https://b.example')

    await apps.fetch()

    expect([...apps.open]).toEqual(['https://a.example'])
  })
})

describe('Web3sitesPart.forgetLink', () => {
  it('asks main to take back a kind of link, then fetches the list again', async () => {
    const sent: unknown[] = []
    const bridge = { request: async (_domain: string, command: unknown) => { sent.push(command); return { apps: [], identity: 'not-started' } } } as unknown as OrivonInternal
    await new Web3sitesPart(bridge, () => {}).forgetLink('https://torrent.example', 'magnet')
    expect(sent).toEqual([{ type: 'forgetLink', origin: 'https://torrent.example', scheme: 'magnet' }, { type: 'list' }])
  })
})

describe('Web3sitesPart.forgetAnswer', () => {
  it('asks main to forget what the person answered the site, then fetches the list again', async () => {
    const sent: unknown[] = []
    const bridge = { request: async (_domain: string, command: unknown) => { sent.push(command); return { apps: [], identity: 'not-started' } } } as unknown as OrivonInternal
    await new Web3sitesPart(bridge, () => {}).forgetAnswer('https://torrent.example', 'notifications')
    expect(sent).toEqual([{ type: 'forgetAnswer', origin: 'https://torrent.example', kind: 'notifications' }, { type: 'list' }])
  })
})

describe('Web3sitesPart.forgetLink when main refuses', () => {
  const answering = (reply: unknown) => vi.fn(async (_domain: string, command: { type: string }): Promise<unknown> => command.type === 'list' ? { apps: [], identity: 'keychain' } : reply)

  it('keeps the words main gave for the kind of link until the next press', async () => {
    const request = answering({ ok: false, reason: 'list-unreadable', detail: 'Orivon cannot use your choices for the built-in integrations.' })
    const part = new Web3sitesPart({ request } as unknown as OrivonInternal, () => {})
    await part.forgetLink('https://torrent.example', 'magnet')
    expect(part.linkRefused.get('https://torrent.example|magnet')).toBe('Orivon cannot use your choices for the built-in integrations.')
    request.mockImplementation(async (_domain: string, command: { type: string }) => command.type === 'list' ? { apps: [], identity: 'keychain' } : { ok: true })
    await part.forgetLink('https://torrent.example', 'magnet')
    expect(part.linkRefused.size).toBe(0)
  })

  it('says a plain refusal, or a request that failed, in words of its own', async () => {
    const part = new Web3sitesPart({ request: answering({ ok: false }) } as unknown as OrivonInternal, () => {})
    await part.forgetLink('https://torrent.example', 'magnet')
    expect(part.linkRefused.get('https://torrent.example|magnet')).toBe('Orivon could not take that back. Try again.')
    const closed = new Web3sitesPart({ request: vi.fn(async (_domain: string, command: { type: string }) => { if (command.type === 'list') return { apps: [], identity: 'keychain' }; throw new Error('closed') }) } as unknown as OrivonInternal, () => {})
    await closed.forgetLink('https://torrent.example', 'magnet')
    expect(closed.linkRefused.get('https://torrent.example|magnet')).toBe('Orivon could not take that back. Try again.')
  })
})

describe('Web3sitesPart.openLinkSchemes', () => {
  it('shows the Link schemes list of Integrations in the Settings page itself, and asks main for nothing', () => {
    const request = vi.fn(async () => undefined)
    const show = vi.fn()
    new Web3sitesPart({ request } as unknown as OrivonInternal, () => {}, show).openLinkSchemes()
    expect(show.mock.calls).toEqual([['integrations', '/type/link-scheme']])
    expect(request).not.toHaveBeenCalled()
  })
})
