import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'
import { claimIpfsAndSwarm, releaseSchemes } from '../../../protocols/tests/package-schemes.test-helpers.js'
import { atStartup, readLaunchRequest, requestFromArgv } from '../launch-request.js'

// A `.eth` name opens only while a name resolver of `.eth` is on the integration path, and an `ipfs://` address only while the IPFS package's claim is in the address table.
beforeEach(() => { routeDomains('eth'); claimIpfsAndSwarm() })
afterEach(() => { routeNothing(); releaseSchemes() })

const SOURCE = ['/usr/lib/electron', '/home/p/orivon']
const PACKAGED = ['/opt/Orivon/orivon']

const NOTHING_THERE = { cwd: '/work', platform: 'linux' as const, kindOf: () => undefined }

describe('requestFromArgv', () => {
  it('is a window when a source run names no operand, and when a packaged run names none', () => {
    expect(requestFromArgv([...SOURCE, '--no-sandbox', '--user-data-dir=/x'], false)).toEqual({ kind: 'window', urls: [] })
    expect(requestFromArgv([...PACKAGED, '--orivon-profile=0123456789ab'], true)).toEqual({ kind: 'window', urls: [] })
  })

  it('reads the app path of a source run as the program, never as an operand', () => {
    expect(requestFromArgv(['/usr/lib/electron', '--no-sandbox', '.', 'https://a.example/'], false)).toEqual({ kind: 'open', urls: ['https://a.example/'] })
    expect(requestFromArgv([...PACKAGED, 'https://a.example/'], true)).toEqual({ kind: 'open', urls: ['https://a.example/'] })
  })

  it('is an open with no address for an operand that is not a web address, so it only focuses', () => {
    expect(requestFromArgv([...SOURCE, './a.html'], false, NOTHING_THERE)).toEqual({ kind: 'open', urls: [] })
    expect(requestFromArgv([...PACKAGED, 'mailto:x@y.example'], true, NOTHING_THERE)).toEqual({ kind: 'open', urls: [] })
    expect(requestFromArgv([...PACKAGED, 'file://server/share/a.html'], true, NOTHING_THERE)).toEqual({ kind: 'open', urls: [] })
  })

  it('opens a file: URI and an existing path, resolved against the directory of the start', () => {
    const disk = { cwd: '/work', platform: 'linux' as const, kindOf: (path: string) => path === '/work/notes/a.html' ? 'file' as const : undefined }
    expect(requestFromArgv([...PACKAGED, 'notes/a.html', 'file:///tmp/b.html', 'missing.html'], true, disk))
      .toEqual({ kind: 'open', urls: ['file:///work/notes/a.html', 'file:///tmp/b.html'] })
    expect(requestFromArgv([...SOURCE, 'notes/a.html'], false, disk)).toEqual({ kind: 'open', urls: ['file:///work/notes/a.html'] })
  })

  it('opens the address an orivon:open link names, and only that: a link naming anything else only focuses', () => {
    expect(requestFromArgv([...PACKAGED, '--', 'orivon:open?u=vitalik.eth/a'], true)).toEqual({ kind: 'open', urls: ['https://vitalik.eth/a'] })
    expect(requestFromArgv([...SOURCE, 'orivon://open?u=ipfs://bafy/x'], false)).toEqual({ kind: 'open', urls: ['https://ipfs.orivon/bafy/x'] })
    for (const link of ['orivon:open?u=https://example.com', 'orivon:open?u=file:///etc/passwd', 'orivon:open', 'orivon:settings', 'orivon:open?u=vitalik.eth/..']) {
      expect(requestFromArgv([...PACKAGED, '--', link], true, NOTHING_THERE), link).toEqual({ kind: 'open', urls: [] })
    }
  })

  it('opens the address of a link of a scheme an integration serves, as the computer hands it over once Orivon is its app for the scheme, and only while it is served', () => {
    expect(requestFromArgv([...PACKAGED, 'ipfs://bafy/x'], true)).toEqual({ kind: 'open', urls: ['https://ipfs.orivon/bafy/x'] })
    expect(requestFromArgv([...SOURCE, 'ipns://docs.ipfs.tech'], false)).toEqual({ kind: 'open', urls: ['https://ipns.orivon/docs.ipfs.tech/'] })
    for (const link of ['ftp://example.com/a', 'ipfs://bafy/../x', 'ipfs://']) expect(requestFromArgv([...PACKAGED, link], true, NOTHING_THERE), link).toEqual({ kind: 'open', urls: [] })
    releaseSchemes()
    expect(requestFromArgv([...PACKAGED, 'ipfs://bafy/x'], true, NOTHING_THERE)).toEqual({ kind: 'open', urls: [] })
  })

  it('never lets a link carrying a switch be read as one', () => {
    expect(requestFromArgv([...PACKAGED, '--', 'orivon:open?u=vitalik.eth&--no-sandbox'], true).kind).toBe('open')
    expect(requestFromArgv([...PACKAGED, '--', '--new-private-window'], true, NOTHING_THERE)).toEqual({ kind: 'open', urls: [] })
  })

  it('never reads the app path of a source run as a file', () => {
    const disk = { cwd: '/work', platform: 'linux' as const, kindOf: () => 'directory' as const }
    expect(requestFromArgv(['/usr/lib/electron', '.'], false, disk)).toEqual({ kind: 'window', urls: [] })
  })

  it('is a window with its addresses for --new-window', () => {
    expect(requestFromArgv([...PACKAGED, '--new-window', 'https://a.example/'], true)).toEqual({ kind: 'window', urls: ['https://a.example/'] })
    expect(requestFromArgv([...PACKAGED, '--new-window'], true)).toEqual({ kind: 'window', urls: [] })
  })

  it('is a private window for --new-private-window, which wins over --new-window', () => {
    expect(requestFromArgv([...PACKAGED, '--new-private-window'], true)).toEqual({ kind: 'private', urls: [] })
    expect(requestFromArgv([...PACKAGED, '--new-window', '--new-private-window', 'https://a.example/'], true)).toEqual({ kind: 'private', urls: ['https://a.example/'] })
  })

  it('reads what follows -- as operands, however they start', () => {
    expect(requestFromArgv([...PACKAGED, '--', 'https://a.example/'], true)).toEqual({ kind: 'open', urls: ['https://a.example/'] })
    expect(requestFromArgv([...PACKAGED, '--', '--new-window'], true)).toEqual({ kind: 'open', urls: [] })
  })

  it('keeps at most eight addresses', () => {
    const many = Array.from({ length: 12 }, (_, index) => `https://h${String(index)}.example/`)
    expect(requestFromArgv([...PACKAGED, ...many], true).urls).toHaveLength(8)
  })
})

describe('atStartup', () => {
  it('turns a new window with no address into a bring-forward, since the first window is that window', () => {
    expect(atStartup({ kind: 'window', urls: [] })).toEqual({ kind: 'open', urls: [] })
  })

  it('leaves what has an address or is a private session as it is', () => {
    expect(atStartup({ kind: 'window', urls: ['https://a.example/'] })).toEqual({ kind: 'window', urls: ['https://a.example/'] })
    expect(atStartup({ kind: 'open', urls: ['https://a.example/'] })).toEqual({ kind: 'open', urls: ['https://a.example/'] })
    expect(atStartup({ kind: 'private', urls: [] })).toEqual({ kind: 'private', urls: [] })
  })
})

describe('readLaunchRequest', () => {
  const argv = [...PACKAGED, 'https://from-argv.example/']

  it('is what the second start sent, when it is well formed', () => {
    expect(readLaunchRequest({ orivonLaunch: 1, kind: 'window', urls: ['https://a.example/'] }, argv)).toEqual({ kind: 'window', urls: ['https://a.example/'] })
    expect(readLaunchRequest({ orivonLaunch: 1, kind: 'private', urls: [] }, argv)).toEqual({ kind: 'private', urls: [] })
  })

  it('keeps a local file the second start sent, and falls back on a list with a malformed one', () => {
    expect(readLaunchRequest({ orivonLaunch: 1, kind: 'open', urls: ['file:///tmp/a.html', 'https://a.example/'] }, argv))
      .toEqual({ kind: 'open', urls: ['file:///tmp/a.html', 'https://a.example/'] })
    expect(readLaunchRequest({ orivonLaunch: 1, kind: 'open', urls: ['file://server/share/a.html'] }, argv)).toEqual({ kind: 'open', urls: ['https://from-argv.example/'] })
  })

  it('reads the orivon: links of the second start\'s command line itself, which the second start had no resolver to read, and opens an address both read once', () => {
    const withLinks = [...argv, 'orivon:open?u=vitalik.eth/page', 'orivon:open?u=https://evil.example']
    expect(readLaunchRequest({ orivonLaunch: 1, kind: 'open', urls: [] }, withLinks)).toEqual({ kind: 'open', urls: ['https://vitalik.eth/page'] })
    expect(readLaunchRequest({ orivonLaunch: 1, kind: 'open', urls: ['https://from-argv.example/'] }, withLinks)).toEqual({ kind: 'open', urls: ['https://from-argv.example/', 'https://vitalik.eth/page'] })
    expect(readLaunchRequest({ orivonLaunch: 1, kind: 'open', urls: ['https://vitalik.eth/page'] }, withLinks)).toEqual({ kind: 'open', urls: ['https://vitalik.eth/page'] })
    // A link no resolver here serves is refused as it is at the second start: the request still brings the window forward.
    routeNothing()
    expect(readLaunchRequest({ orivonLaunch: 1, kind: 'open', urls: [] }, withLinks)).toEqual({ kind: 'open', urls: [] })
  })

  it('reads the served-scheme links of the second start\'s command line itself, as it reads its orivon: links', () => {
    const withLink = [...argv, 'ipfs://bafy/x']
    expect(readLaunchRequest({ orivonLaunch: 1, kind: 'open', urls: [] }, withLink)).toEqual({ kind: 'open', urls: ['https://ipfs.orivon/bafy/x'] })
    expect(readLaunchRequest({ orivonLaunch: 1, kind: 'open', urls: ['https://ipfs.orivon/bafy/x'] }, withLink)).toEqual({ kind: 'open', urls: ['https://ipfs.orivon/bafy/x'] })
    expect(readLaunchRequest(undefined, withLink)).toEqual({ kind: 'open', urls: ['https://from-argv.example/', 'https://ipfs.orivon/bafy/x'] })
    releaseSchemes()
    expect(readLaunchRequest({ orivonLaunch: 1, kind: 'open', urls: [] }, withLink)).toEqual({ kind: 'open', urls: [] })
  })

  it('falls back to opening the addresses on the command line for anything else', () => {
    const fallback = { kind: 'open', urls: ['https://from-argv.example/'] }
    expect(readLaunchRequest(undefined, argv)).toEqual(fallback)
    expect(readLaunchRequest(null, argv)).toEqual(fallback)
    expect(readLaunchRequest(undefined, [...argv, 'orivon:open?u=vitalik.eth', 'orivon:open?u=https://evil.example'])).toEqual({ kind: 'open', urls: [...fallback.urls, 'https://vitalik.eth/'] })
    expect(readLaunchRequest('window', argv)).toEqual(fallback)
    expect(readLaunchRequest({ orivonLaunch: 2, kind: 'window', urls: [] }, argv)).toEqual(fallback)
    expect(readLaunchRequest({ orivonLaunch: 1, kind: 'quit', urls: [] }, argv)).toEqual(fallback)
    expect(readLaunchRequest({ orivonLaunch: 1, kind: 'window', urls: 'https://a.example/' }, argv)).toEqual(fallback)
    expect(readLaunchRequest({ orivonLaunch: 1, kind: 'window', urls: ['javascript:alert(1)'] }, argv)).toEqual(fallback)
    expect(readLaunchRequest({ orivonLaunch: 1, kind: 'window', urls: [7] }, argv)).toEqual(fallback)
    const nine = Array.from({ length: 9 }, (_, index) => `https://h${String(index)}.example/`)
    expect(readLaunchRequest({ orivonLaunch: 1, kind: 'window', urls: nine }, argv)).toEqual(fallback)
  })
})
