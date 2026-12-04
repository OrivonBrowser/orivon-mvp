import { describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { PROFILE_ID, flagsFor, flavourSwitch, parseLaunch, switchesOf, urlsFromArgv, withoutAddresses } from '../launch-context.js'

const HOME = '/home/person/.config/orivon'
const parse = (...argv: string[]): ReturnType<typeof parseLaunch> => parseLaunch(['/usr/bin/orivon', '--no-sandbox', ...argv], HOME)

describe('parseLaunch', () => {
  it('is the default profile in the browser\'s own directory when nothing is named', () => {
    expect(parse()).toEqual({ ok: true, launch: { kind: 'default', home: HOME, dir: HOME } })
    expect(parse('--orivon-profile=default')).toEqual({ ok: true, launch: { kind: 'default', home: HOME, dir: HOME } })
  })

  it('is another profile in a directory of its own inside it', () => {
    expect(parse('--orivon-profile=a1b2c3d4e5f6')).toEqual({ ok: true, launch: { kind: 'profile', id: 'a1b2c3d4e5f6', home: HOME, dir: join(HOME, 'profiles', 'a1b2c3d4e5f6') } })
  })

  it('is a private session, with the directory it was made if it was made one', () => {
    expect(parse('--orivon-private')).toEqual({ ok: true, launch: { kind: 'private', home: HOME, dir: null } })
    expect(parse('--orivon-private', '--orivon-private-dir=/tmp/orivon-private-Ab3dEf')).toEqual({ ok: true, launch: { kind: 'private', home: HOME, dir: '/tmp/orivon-private-Ab3dEf' } })
    expect(parse('--orivon-private', '--orivon-private-dir=')).toEqual({ ok: true, launch: { kind: 'private', home: HOME, dir: null } })
  })

  it('refuses an id that could not have been made here, so no path is ever built from one', () => {
    for (const bad of ['../evil', '..', 'a/b', 'A1B2C3D4E5F6', 'short', 'x'.repeat(40), '', 'a1b2c3d4e5f6/../..', 'a1b2c3d4e5f\u0000']) {
      const result = parse(`--orivon-profile=${bad}`)
      expect(result.ok, bad).toBe(false)
    }
  })

  it('refuses a launch that asks to be two things', () => {
    expect(parse('--orivon-private', '--orivon-profile=a1b2c3d4e5f6').ok).toBe(false)
    expect(parse('--orivon-profile=a1b2c3d4e5f6', '--orivon-profile=b1b2c3d4e5f6').ok).toBe(false)
  })
})

describe('a private session held to a tunnel', () => {
  it('reads the tunnel from the flag, and only for a private session', () => {
    expect(parse('--orivon-private', '--orivon-private-tunnel=nym')).toEqual({ ok: true, launch: { kind: 'private', home: HOME, dir: null, tunnel: 'nym' } })
    expect(parse('--orivon-private', '--orivon-private-dir=/tmp/orivon-private-Ab3dEf', '--orivon-private-tunnel=nym')).toEqual({ ok: true, launch: { kind: 'private', home: HOME, dir: '/tmp/orivon-private-Ab3dEf', tunnel: 'nym' } })
    expect(parse('--orivon-private-tunnel=nym').ok).toBe(false)
    expect(parse('--orivon-profile=a1b2c3d4e5f6', '--orivon-private-tunnel=nym').ok).toBe(false)
  })

  it('refuses a tunnel it does not know, or two, rather than reading either as none', () => {
    expect(parse('--orivon-private', '--orivon-private-tunnel=tor').ok).toBe(false)
    expect(parse('--orivon-private', '--orivon-private-tunnel=').ok).toBe(false)
    expect(parse('--orivon-private', '--orivon-private-tunnel').ok).toBe(false)
    expect(parse('--orivon-private', '--orivon-private-tunnel', 'nym').ok).toBe(false)
    expect(parse('--orivon-private', '--orivon-private-tunnel=nym', '--orivon-private-tunnel=nym').ok).toBe(false)
  })

  it('is not asked for by a link after the end of the switches', () => {
    expect(parseLaunch(['/opt/Orivon/orivon', '--orivon-private', '--', '--orivon-private-tunnel=nym'], HOME)).toEqual({ ok: true, launch: { kind: 'private', home: HOME, dir: null } })
  })

  it('travels in the flags that start a peer', () => {
    const session = flagsFor({ kind: 'private', dir: '/tmp/orivon-private-Ab3dEf', tunnel: 'nym' })
    expect(parseLaunch(['x', ...session], HOME)).toEqual({ ok: true, launch: { kind: 'private', home: HOME, dir: '/tmp/orivon-private-Ab3dEf', tunnel: 'nym' } })
    expect(flagsFor({ kind: 'private', dir: '/tmp/orivon-private-Ab3dEf' })).not.toContain('--orivon-private-tunnel=nym')
  })
})

describe('the keystore a private session signs from', () => {
  const KEYSTORE = '/home/person/.config/orivon/wallet/keystore.json'
  const parse = (...flags: string[]): ReturnType<typeof parseLaunch> => parseLaunch(['/opt/Orivon/orivon', ...flags], HOME)

  it('is named by the opener as an absolute path of a keystore.json, and read back whole', () => {
    expect(parse('--orivon-private', `--orivon-private-keystore=${KEYSTORE}`)).toEqual({ ok: true, launch: { kind: 'private', home: HOME, dir: null, keystore: KEYSTORE } })
    const flags = flagsFor({ kind: 'private', dir: '/tmp/orivon-private-Ab3dEf', tunnel: 'nym', keystore: KEYSTORE })
    expect(parseLaunch(['x', ...flags], HOME)).toEqual({ ok: true, launch: { kind: 'private', home: HOME, dir: '/tmp/orivon-private-Ab3dEf', tunnel: 'nym', keystore: KEYSTORE } })
    expect(flagsFor({ kind: 'private', dir: '/tmp/orivon-private-Ab3dEf' }).some((flag) => flag.startsWith('--orivon-private-keystore'))).toBe(false)
  })

  it('is refused for a path that is not absolute, not a keystore.json, named twice or named with no value', () => {
    for (const flag of ['--orivon-private-keystore=keystore.json', '--orivon-private-keystore=/home/p/wallet/other.json', '--orivon-private-keystore=', '--orivon-private-keystore=wallet/keystore.json', '--orivon-private-keystore']) {
      expect(parse('--orivon-private', flag).ok, flag).toBe(false)
    }
    expect(parse('--orivon-private', `--orivon-private-keystore=${KEYSTORE}`, `--orivon-private-keystore=${KEYSTORE}`).ok).toBe(false)
  })

  it('is only for a private session, and not asked for by a link after the end of the switches', () => {
    expect(parse(`--orivon-private-keystore=${KEYSTORE}`).ok).toBe(false)
    expect(parse('--orivon-profile=a1b2c3d4e5f6', `--orivon-private-keystore=${KEYSTORE}`).ok).toBe(false)
    expect(parse('--orivon-private', '--', `--orivon-private-keystore=${KEYSTORE}`)).toEqual({ ok: true, launch: { kind: 'private', home: HOME, dir: null } })
  })

  it('is found in a private launch, and nowhere else', () => {
    expect(parse('--orivon-private', `--orivon-private-keystore=${KEYSTORE}`)).toMatchObject({ ok: true, launch: { kind: 'private', keystore: KEYSTORE } })
    expect(parse('--orivon-private')).toEqual({ ok: true, launch: { kind: 'private', home: HOME, dir: null } })
  })
})

describe('the identity a private session opens its integrations\' sealed bytes with', () => {
  const IDENTITY = '/home/person/.config/orivon/identity/seed.json'
  const parse = (...flags: string[]): ReturnType<typeof parseLaunch> => parseLaunch(['/opt/Orivon/orivon', ...flags], HOME)

  it('is named by the opener as the absolute path of an identity/seed.json, and read back whole', () => {
    expect(parse('--orivon-private', `--orivon-private-identity=${IDENTITY}`)).toEqual({ ok: true, launch: { kind: 'private', home: HOME, dir: null, identity: IDENTITY } })
    const flags = flagsFor({ kind: 'private', dir: '/tmp/orivon-private-Ab3dEf', identity: IDENTITY })
    expect(parseLaunch(['x', ...flags], HOME)).toEqual({ ok: true, launch: { kind: 'private', home: HOME, dir: '/tmp/orivon-private-Ab3dEf', identity: IDENTITY } })
    expect(flagsFor({ kind: 'private', dir: '/tmp/orivon-private-Ab3dEf' }).some((flag) => flag.startsWith('--orivon-private-identity'))).toBe(false)
  })

  it('is refused for a path that is not absolute, not an identity/seed.json, named twice or named with no value', () => {
    for (const flag of ['--orivon-private-identity=identity/seed.json', '--orivon-private-identity=/home/p/identity/other.json', '--orivon-private-identity=/home/p/wallet/seed.json', '--orivon-private-identity=/home/p/seed.json', '--orivon-private-identity=', '--orivon-private-identity']) {
      expect(parse('--orivon-private', flag).ok, flag).toBe(false)
    }
    expect(parse('--orivon-private', `--orivon-private-identity=${IDENTITY}`, `--orivon-private-identity=${IDENTITY}`).ok).toBe(false)
  })

  it('is only for a private session, and not asked for by a link after the end of the switches', () => {
    expect(parse(`--orivon-private-identity=${IDENTITY}`).ok).toBe(false)
    expect(parse('--orivon-profile=a1b2c3d4e5f6', `--orivon-private-identity=${IDENTITY}`).ok).toBe(false)
    expect(parse('--orivon-private', '--', `--orivon-private-identity=${IDENTITY}`)).toEqual({ ok: true, launch: { kind: 'private', home: HOME, dir: null } })
  })
})

describe('a launch that has a link after the end of the switches', () => {
  it('is not changed by anything that link carries', () => {
    expect(parseLaunch(['/opt/Orivon/orivon', '--', '--orivon-private'], HOME)).toEqual({ ok: true, launch: { kind: 'default', home: HOME, dir: HOME } })
    expect(parseLaunch(['/opt/Orivon/orivon', '--', '--orivon-profile=../evil'], HOME)).toEqual({ ok: true, launch: { kind: 'default', home: HOME, dir: HOME } })
    expect(parseLaunch(['/opt/Orivon/orivon', '--orivon-private', '--', '--orivon-private-dir=/etc'], HOME)).toEqual({ ok: true, launch: { kind: 'private', home: HOME, dir: null } })
  })
})

describe('switchesOf', () => {
  it('is the command line up to the first `--`, and the whole of it when there is none', () => {
    expect(switchesOf(['a', '--no-sandbox', '--', '--user-data-dir=/x', '--'])).toEqual(['a', '--no-sandbox'])
    expect(switchesOf(['a', '--no-sandbox'])).toEqual(['a', '--no-sandbox'])
  })
})

describe('the shape of a profile id', () => {
  it('is what randomBytes(6).toString("hex") makes, and nothing that names a path', () => {
    expect(PROFILE_ID.test('0123456789ab')).toBe(true)
    expect(PROFILE_ID.test('.hidden00')).toBe(false)
    expect(PROFILE_ID.test('0123456789abc')).toBe(false)
    expect(PROFILE_ID.test('0123456789ag')).toBe(false)
    expect(PROFILE_ID.test('01234567')).toBe(false)
    expect(PROFILE_ID.test('has space1')).toBe(false)
  })
})

describe('flagsFor', () => {
  it('is what parseLaunch reads back', () => {
    const profile = flagsFor({ kind: 'profile', id: 'a1b2c3d4e5f6' })
    expect(parseLaunch(['x', ...profile], HOME)).toMatchObject({ ok: true, launch: { kind: 'profile', id: 'a1b2c3d4e5f6' } })
    const session = flagsFor({ kind: 'private', dir: '/tmp/orivon-private-Ab3dEf' })
    expect(parseLaunch(['x', ...session], HOME)).toEqual({ ok: true, launch: { kind: 'private', home: HOME, dir: '/tmp/orivon-private-Ab3dEf' } })
  })
})

describe('urlsFromArgv', () => {
  it('keeps the web addresses on a command line, whole, and nothing else', () => {
    expect(urlsFromArgv(['/usr/bin/orivon', '--no-sandbox', 'https://example.com/a?b=c', 'HTTP://EXAMPLE.org', 'file:///etc/passwd', 'javascript:alert(1)', 'orivon://settings', 'notes.txt', '--flag=https://x.example']))
      .toEqual(['https://example.com/a?b=c', 'http://example.org/'])
  })

  it('takes no more than the limit, and skips what does not parse', () => {
    const many = Array.from({ length: 20 }, (_, n) => `https://s${String(n)}.example/`)
    expect(urlsFromArgv(many)).toHaveLength(8)
    expect(urlsFromArgv(many, 3)).toHaveLength(3)
    expect(urlsFromArgv(['https://', 'http://[bad'])).toEqual([])
  })
})

describe('withoutAddresses', () => {
  it('drops the addresses and the launcher actions, so a restart opens none of them a second time, and keeps the switches', () => {
    expect(withoutAddresses(['--new-window', '--new-private-window', '--no-sandbox', 'https://a.example/']))
      .toEqual(['--no-sandbox'])
  })

  it('drops a file: URI too', () => {
    expect(withoutAddresses(['file:///tmp/a.html', '--no-sandbox'])).toEqual(['--no-sandbox'])
  })

  it('drops a path operand, which opens as a local file, and everything after the first --', () => {
    expect(withoutAddresses(['--no-sandbox', '/home/a/page.html', 'notes.html', '--', '/home/a/other.html', '--orivon-private']))
      .toEqual(['--no-sandbox'])
    expect(withoutAddresses(['--orivon-profile=a1b2c3d4e5f6', '--', 'C:\\Users\\a\\x.html'])).toEqual(['--orivon-profile=a1b2c3d4e5f6'])
  })

  it('keeps the app path of a run from source, and only the first operand is it', () => {
    expect(withoutAddresses(['.', '--no-sandbox', '/home/a/page.html'], false)).toEqual(['.', '--no-sandbox'])
    expect(withoutAddresses(['--no-sandbox', '/repo', '/home/a/page.html'], false)).toEqual(['--no-sandbox', '/repo'])
  })
})

describe('flavourSwitch', () => {
  it('reads the id before the first --, and nothing after it', () => {
    expect(flavourSwitch(['orivon', '--orivon-flavour=freetube'])).toBe('freetube')
    expect(flavourSwitch(['orivon'])).toBeUndefined()
    expect(flavourSwitch(['orivon', '--', '--orivon-flavour=freetube'])).toBeUndefined()
  })

  it('gives the empty text for an empty value or for two switches, which name no app', () => {
    expect(flavourSwitch(['orivon', '--orivon-flavour='])).toBe('')
    expect(flavourSwitch(['orivon', '--orivon-flavour=a1', '--orivon-flavour=b2'])).toBe('')
  })

  it('does not change which browser the process is', () => {
    expect(parseLaunch(['orivon', '--orivon-flavour=freetube'], HOME)).toEqual({ ok: true, launch: { kind: 'default', home: HOME, dir: HOME } })
  })
})
