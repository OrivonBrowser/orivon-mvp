import { describe, expect, it } from 'vitest'
import { isOrvintLink, parseOrvintLink } from '../orvint.js'
import { MAX_LINK_LENGTH } from '../result.js'

const gui = (name: string): { ok: true, value: { kind: 'gui', name: string } } => ({ ok: true, value: { kind: 'gui', name } })

describe('parseOrvintLink: what it accepts', () => {
  it('reads a link into the GUI of a package, by the package name', () => {
    expect(parseOrvintLink('orvint://GUI/orivon.ipfs')).toEqual(gui('orivon.ipfs'))
    expect(parseOrvintLink('orvint://GUI/com.example.prices')).toEqual(gui('com.example.prices'))
    expect(parseOrvintLink('orvint://GUI/org.uniswap.app-v2')).toEqual(gui('org.uniswap.app-v2'))
  })

  it('reads the scheme and the word GUI in any case, as a URL does', () => {
    for (const link of ['orvint://gui/orivon.ipfs', 'orvint://Gui/orivon.ipfs', 'ORVINT://GUI/orivon.ipfs', 'OrVint://gUI/orivon.ipfs']) {
      expect(parseOrvintLink(link), link).toEqual(gui('orivon.ipfs'))
    }
  })

  it('reads one trailing slash, which names the same package', () => {
    expect(parseOrvintLink('orvint://GUI/orivon.ipfs/')).toEqual(gui('orivon.ipfs'))
  })

  it('reads a name of as many labels as a package name may have, and no more', () => {
    const labels = (count: number): string => Array.from({ length: count }, (_, at) => `l${String(at)}`).join('.')
    expect(parseOrvintLink(`orvint://GUI/${labels(8)}`).ok).toBe(true)
    expect(parseOrvintLink(`orvint://GUI/${labels(9)}`).ok).toBe(false)
  })
})

describe('parseOrvintLink: what it refuses', () => {
  it('refuses every other place under orvint: nothing but a package GUI is a door', () => {
    for (const link of ['orvint://settings', 'orvint://settings/', 'orvint://history', 'orvint://integrations/GUI/orivon.ipfs', 'orvint://', 'orvint:', 'orvint://GUI', 'orvint://GUI/', 'orvint://GUIDE/orivon.ipfs', 'orvint://GUI-x/orivon.ipfs', 'orvint://install/orivon.ipfs']) {
      expect(parseOrvintLink(link).ok, link).toBe(false)
    }
  })

  it('refuses a name that is not a package name, however it is spelled', () => {
    for (const name of ['ipfs', 'Orivon.Ipfs', 'ORIVON.IPFS', 'orivon..ipfs', '.orivon.ipfs', 'orivon.ipfs.', '-a.b', 'a-.b', 'a_b.c', 'orivon.ïpfs', 'orivon ipfs', '..', '../x', 'a.b/..', '.']) {
      expect(parseOrvintLink(`orvint://GUI/${name}`).ok, name).toBe(false)
    }
  })

  it('refuses a path that goes up, down or sideways from the name', () => {
    for (const link of ['orvint://GUI/../x', 'orvint://GUI/orivon.ipfs/..', 'orvint://GUI/orivon.ipfs/x', 'orvint://GUI/orivon.ipfs//', 'orvint://GUI//orivon.ipfs', 'orvint://GUI/orivon.ipfs/./', 'orvint://GUI/a.b/c.d', 'orvint:///GUI/orivon.ipfs', 'orvint:////GUI/orivon.ipfs']) {
      expect(parseOrvintLink(link).ok, link).toBe(false)
    }
  })

  it('refuses a query, a fragment and any text a page could pass along with the name', () => {
    for (const link of ['orvint://GUI/a.b?x=1', 'orvint://GUI/a.b?', 'orvint://GUI/a.b#x', 'orvint://GUI/a.b#', 'orvint://GUI/orivon.ipfs/?install=1', 'orvint://GUI/orivon.ipfs;x', 'orvint://GUI/orivon.ipfs,x', 'orvint://GUI/orivon.ipfs&x']) {
      expect(parseOrvintLink(link).ok, link).toBe(false)
    }
  })

  it('refuses percent-encoding rather than decoding it, in the name and in the word GUI', () => {
    for (const link of ['orvint://GUI/%6Frivon.ipfs', 'orvint://GUI/orivon%2Eipfs', 'orvint://GUI/orivon.ipfs%2F', 'orvint://GUI/orivon.ipfs%00', 'orvint://%47UI/orivon.ipfs', 'orvint://GUI%2Forivon.ipfs', 'orvint://GUI/%2e%2e/x']) {
      expect(parseOrvintLink(link).ok, link).toBe(false)
    }
  })

  it('refuses a link written without its two slashes, or with other parts of an address', () => {
    for (const link of ['orvint:GUI/orivon.ipfs', 'orvint:/GUI/orivon.ipfs', 'orvint:\\\\GUI\\orivon.ipfs', 'orvint://GUI\\orivon.ipfs', 'orvint://user@GUI/orivon.ipfs', 'orvint://user:pw@GUI/orivon.ipfs', 'orvint://GUI:80/orivon.ipfs', 'orvint://GUI./orivon.ipfs', 'orvint://@GUI/orivon.ipfs']) {
      expect(parseOrvintLink(link).ok, link).toBe(false)
    }
  })

  it('refuses a link with a space, a control character or a line break anywhere, even at its ends', () => {
    for (const link of [' orvint://GUI/orivon.ipfs', 'orvint://GUI/orivon.ipfs ', 'orvint://GUI/orivon.ipfs\n', '\norvint://GUI/orivon.ipfs', 'orvint://GUI/orivon.ipfs\r\n', 'orvint://GUI/orivon\t.ipfs', 'orvint://GUI/orivon.ipfs\u0000', 'orvint://GUI/orivon.ipfs\u200b', 'orvint://GUI/orivon.ipfs\u202e', 'orvint://G\nUI/orivon.ipfs']) {
      expect(parseOrvintLink(link).ok, JSON.stringify(link)).toBe(false)
    }
  })

  it('refuses a scheme that is not exactly orvint', () => {
    for (const link of ['orvints://GUI/orivon.ipfs', 'orvint-x://GUI/orivon.ipfs', 'xorvint://GUI/orivon.ipfs', 'orivon://GUI/orivon.ipfs', 'orivon://integrations/GUI/orivon.ipfs', 'http://GUI/orivon.ipfs', 'https://orvint//GUI/orivon.ipfs', 'javascript:orvint://GUI/orivon.ipfs', '']) {
      expect(parseOrvintLink(link).ok, link).toBe(false)
    }
  })

  it('refuses a name longer than a package name, and a link longer than any link it reads', () => {
    expect(parseOrvintLink(`orvint://GUI/${'a'.repeat(121)}.b`).ok).toBe(false)
    expect(parseOrvintLink(`orvint://GUI/orivon.${'a'.repeat(MAX_LINK_LENGTH)}`).ok).toBe(false)
  })

  it('says why in words for a log, never for a person', () => {
    const refused = parseOrvintLink('orvint://settings')
    expect(refused.ok).toBe(false)
    if (!refused.ok) expect(refused.reason).toMatch(/GUI/)
    const notName = parseOrvintLink('orvint://GUI/Orivon')
    expect(notName.ok).toBe(false)
    if (!notName.ok) expect(notName.reason).toMatch(/package name/)
  })
})

describe('isOrvintLink', () => {
  it('is true for any link whose scheme is orvint, whatever follows it, so a refusal is the parser\'s to make', () => {
    for (const link of ['orvint://GUI/orivon.ipfs', 'ORVINT://x', 'orvint:GUI/x', 'orvint:', 'Orvint://settings']) expect(isOrvintLink(link), link).toBe(true)
  })

  it('is false for every other scheme, the ones that only start with its letters among them', () => {
    for (const link of ['orivon://settings', 'orvints://GUI/orivon.ipfs', 'orvint-x://a', 'https://orvint/', 'magnet:?xt=urn:btih:x', ' orvint://GUI/orivon.ipfs', '', 'orvint']) expect(isOrvintLink(link), link).toBe(false)
  })
})
