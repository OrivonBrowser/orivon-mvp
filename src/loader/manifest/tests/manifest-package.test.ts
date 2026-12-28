import { describe, expect, it } from 'vitest'
import { INTEGRATION_LIMITS, PACKAGE_LIMITS } from '../../../contracts/index.js'
import { parseManifest, type ManifestResult } from '../manifest.js'

// `Manifest.package` (src/contracts/manifest.ts): how the package an origin offers is described.
// Every member is shown to a person beside the origin, so each is held to what the browser can draw.

function minimal (overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    orivonApiVersion: 0,
    id: 'com.example.prices',
    name: 'Price desk',
    version: '1.0.0',
    entry: 'index.html',
    capabilities: {},
    ...overrides
  }
}

const withPackage = (info: unknown): Record<string, unknown> => minimal({ package: info })

function reason (result: ManifestResult): string {
  if (result.ok) throw new Error('expected a rejection, got ok:true')
  return result.reason
}

describe('package', () => {
  it('accepts every member and reads them back as written', () => {
    const info = {
      summary: 'Prices of the coins a site asks for',
      description: 'Reads prices from public feeds.\nNothing is sent anywhere else.',
      picture: 'assets/banner.png',
      gui: 'gui/index.html',
      homepage: 'https://example.com/prices'
    }
    const result = parseManifest(withPackage(info))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.manifest.package).toEqual(info)
    expect(result.ignoredFields).toEqual([])
  })

  it.each(['summary', 'description', 'picture', 'gui', 'homepage'] as const)('accepts %s alone', (key) => {
    const value = { summary: 'One line', description: 'Some words', picture: 'banner.webp', gui: 'gui.html', homepage: 'https://example.com' }[key]
    const result = parseManifest(withPackage({ [key]: value }))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.manifest.package).toEqual({ [key]: value })
  })

  it('accepts absence and carries no key for it', () => {
    const result = parseManifest(minimal())
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(Object.hasOwn(result.manifest, 'package')).toBe(false)
  })

  it('accepts the longest summary and description', () => {
    const result = parseManifest(withPackage({ summary: 's'.repeat(PACKAGE_LIMITS.summaryLength), description: 'd'.repeat(PACKAGE_LIMITS.descriptionLength) }))
    expect(result.ok).toBe(true)
  })

  it('skips a key this build does not know, and keeps the rest', () => {
    const result = parseManifest(withPackage({ summary: 'One line', author: 'Somebody' }))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.manifest.package).toEqual({ summary: 'One line' })
  })

  it('reads a block of keys it does not know as no block', () => {
    const result = parseManifest(withPackage({ author: 'Somebody' }))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(Object.hasOwn(result.manifest, 'package')).toBe(false)
  })

  it.each([
    ['a string', 'Price desk'],
    ['an array', ['summary']],
    ['null', null],
    ['a number', 7]
  ])('refuses %s in place of the block', (_what, info) => {
    expect(reason(parseManifest(withPackage(info)))).toMatch(/^package must be an object, got /)
  })

  it('refuses an empty block, which is another spelling of leaving it out', () => {
    expect(reason(parseManifest(withPackage({})))).toBe('package must not be empty when present -- omit the field instead')
  })

  describe('summary', () => {
    it.each([
      ['not a string', 7, /^package\.summary must be a string, got 7$/],
      ['empty', '', /^package\.summary must be 1-120 characters, got 0$/],
      ['too long', 's'.repeat(PACKAGE_LIMITS.summaryLength + 1), /^package\.summary must be 1-120 characters, got 121$/],
      ['more than one line', 'First line\nSecond line', /^package\.summary contains an unsafe character/],
      ['carrying a bidi override', 'prices ‮erocs', /^package\.summary contains an unsafe character/],
      ['carrying a zero-width character', 'pri​ces', /^package\.summary contains an unsafe character/],
      ['only blanks', '   ', /^package\.summary must contain a non-whitespace character$/]
    ])('refuses a summary that is %s', (_what, summary, message) => {
      expect(reason(parseManifest(withPackage({ summary })))).toMatch(message)
    })
  })

  describe('description', () => {
    it('allows line breaks, and nothing else of the control characters', () => {
      expect(parseManifest(withPackage({ description: 'One.\n\nTwo.' })).ok).toBe(true)
      for (const description of ['One.\r\nTwo.', 'One.\tTwo.', 'One.\u0000Two.', 'One.‮Two.', 'One. Two.']) {
        expect(reason(parseManifest(withPackage({ description })))).toMatch(/^package\.description contains an unsafe character/)
      }
    })

    it.each([
      ['not a string', { text: 'x' }, /^package\.description must be a string, got an object$/],
      ['empty', '', /^package\.description must be 1-4000 characters, got 0$/],
      ['too long', 'd'.repeat(PACKAGE_LIMITS.descriptionLength + 1), /^package\.description must be 1-4000 characters, got 4001$/],
      ['only line breaks', '\n\n', /^package\.description must contain a non-whitespace character$/]
    ])('refuses a description that is %s', (_what, description, message) => {
      expect(reason(parseManifest(withPackage({ description })))).toMatch(message)
    })
  })

  describe.each(['picture', 'gui'] as const)('%s', (key) => {
    it.each([
      ['not a string', 7, new RegExp(`^package\\.${key} must be a string, got 7$`)],
      ['empty', '', new RegExp(`^package\\.${key} must be 1-1024 characters, got 0$`)],
      ['an absolute address', 'https://example.com/x.png', new RegExp(`^package\\.${key} must not be an absolute URL`)],
      ['rooted', '/x.png', new RegExp(`^package\\.${key} must be a path relative to the app root`)],
      ['a way out of the bundle', '../x.png', new RegExp(`^package\\.${key} is not a safe relative path`)],
      ['an encoded way out of the bundle', '..%2Fx.png', new RegExp(`^package\\.${key} is not a safe relative path`)],
      ['a Windows device name', 'con.png', new RegExp(`^package\\.${key} is not a safe relative path`)]
    ])('refuses a path that is %s', (_what, value, message) => {
      expect(reason(parseManifest(withPackage({ [key]: value })))).toMatch(message)
    })
  })

  describe('guiHost', () => {
    const node = { type: 'network-node', id: 'node', name: 'Node', hosting: 'page', entry: 'node.html', codes: ['BTC_NET_0_1'] }
    const home = { type: 'dashboard', id: 'home', name: 'Home', entry: 'home.html' }
    const component = { type: 'network-node', id: 'wasm', name: 'Wasm', hosting: 'component', module: 'node.wasm', hash: 'a'.repeat(64), export: 'orivon:integration/provider', codes: ['BTC_NET_0_1'] }
    const agent = { type: 'ai-agent', id: 'helper', name: 'Helper', hosting: 'page', entry: 'agent.html', panel: 'panel.html', uses: [{ code: 'LLM_0_1', why: 'Answers with the model you chose.' }] }
    const later = { type: 'a-type-a-later-orivon-adds', id: 'later', name: 'Later', entry: 'later.html' }
    const manifestWith = (info: unknown, integrations: unknown[] = [node, home, component, agent]): Record<string, unknown> => minimal({ integrations, package: info })

    it('reads the id of a page integration of the manifest, beside the page it draws', () => {
      const result = parseManifest(manifestWith({ gui: 'gui.html', guiHost: 'node' }))
      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(result.manifest.package).toEqual({ gui: 'gui.html', guiHost: 'node' })
    })

    it('is absent when the block names none, which keeps the rule that the first host that starts draws the page', () => {
      const result = parseManifest(manifestWith({ gui: 'gui.html' }))
      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(Object.hasOwn(result.manifest.package ?? {}, 'guiHost')).toBe(false)
    })

    it.each([
      ['an integration the manifest does not hold', { gui: 'gui.html', guiHost: 'other' }, /^package\.guiHost names no integration of this manifest: "other"$/],
      ['a dashboard, whose page is a tab of its own', { gui: 'gui.html', guiHost: 'home' }, /^package\.guiHost must name an integration that runs a page of its own and is not a dashboard/],
      ['a component, which runs no page', { gui: 'gui.html', guiHost: 'wasm' }, /^package\.guiHost must name an integration that runs a page of its own and is not a dashboard/],
      ['an AI agent, whose every call the person is asked about', { gui: 'gui.html', guiHost: 'helper' }, /^package\.guiHost must not name an AI agent: .*"helper"$/],
      ['given beside a page that is a dashboard of the manifest', { gui: 'home.html', guiHost: 'node' }, /^package\.guiHost cannot be given beside a package\.gui that is a dashboard of the manifest/],
      ['a name with no page to draw', { guiHost: 'node' }, /^package\.guiHost names the declaration that draws package\.gui, which is absent$/],
      ['not a string', { gui: 'gui.html', guiHost: 7 }, /^package\.guiHost must be a string, got 7$/],
      ['not the shape of an id', { gui: 'gui.html', guiHost: 'Node 1' }, /^package\.guiHost must be lower-case letters, digits and hyphens/]
    ])('refuses a name that is %s', (_what, info, message) => {
      expect(reason(parseManifest(manifestWith(info)))).toMatch(message)
    })

    it('refuses a name when the manifest declares no integration at all', () => {
      expect(reason(parseManifest(withPackage({ gui: 'gui.html', guiHost: 'node' })))).toMatch(/^package\.guiHost names no integration of this manifest/)
    })

    it('is dropped alone, with a note, when the name is one this build skipped, and the rest of the block stays', () => {
      const result = parseManifest(manifestWith({ summary: 'One line', gui: 'gui.html', guiHost: 'later' }, [node, later]))
      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(result.manifest.package).toEqual({ summary: 'One line', gui: 'gui.html' })
      expect(result.ignoredIntegrations).toContain('package.guiHost names an integration this build skipped: "later": ignored')
    })

    it('is dropped alone when the name is of an entry past the cap of the integrations field, whose whole field is skipped', () => {
      const crowd = Array.from({ length: INTEGRATION_LIMITS.declarations + 1 }, (_, index) => ({ ...node, id: index === 0 ? 'node' : `node-${String(index)}` }))
      const result = parseManifest(manifestWith({ gui: 'gui.html', guiHost: 'node' }, crowd))
      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(result.manifest.package).toEqual({ gui: 'gui.html' })
      expect(result.ignoredIntegrations).toContain('package.guiHost names an integration this build skipped: "node": ignored')
    })

    it('still refuses a fresh manifest whose guiHost names an id it does not declare beside entries it skipped', () => {
      expect(reason(parseManifest(manifestWith({ gui: 'gui.html', guiHost: 'other' }, [node, later])))).toMatch(/^package\.guiHost names no integration of this manifest: "other"$/)
    })

    it('leaves only the member out of a manifest an earlier build pinned, whatever it names, and says so', () => {
      const cases: Array<[unknown, RegExp]> = [
        [{ summary: 'One line', gui: 'gui.html', guiHost: 'other' }, /^package\.guiHost names no integration of this manifest: "other": ignored$/],
        [{ summary: 'One line', gui: 'gui.html', guiHost: 'helper' }, /^package\.guiHost must not name an AI agent/],
        [{ summary: 'One line', gui: 'gui.html', guiHost: 'home' }, /^package\.guiHost must name an integration that runs a page of its own/],
        [{ summary: 'One line', guiHost: 'node' }, /^package\.guiHost names the declaration that draws package\.gui, which is absent: ignored$/]
      ]
      for (const [info, note] of cases) {
        const result = parseManifest(manifestWith(info), { pinned: true })
        expect(result.ok).toBe(true)
        if (!result.ok) return
        expect(result.manifest.package).toEqual(Object.fromEntries(Object.entries(info as Record<string, string>).filter(([key]) => key !== 'guiHost')))
        expect(result.ignoredIntegrations).toHaveLength(1)
        expect(result.ignoredIntegrations[0]).toMatch(note)
      }
    })

    it('keeps the member of a manifest an earlier build pinned when it names a declaration that can draw', () => {
      const result = parseManifest(manifestWith({ gui: 'gui.html', guiHost: 'node' }), { pinned: true })
      expect(result.ok && result.manifest.package).toEqual({ gui: 'gui.html', guiHost: 'node' })
    })
  })

  describe('homepage', () => {
    it.each([
      ['not a string', 7, /^package\.homepage must be a string, got 7$/],
      ['http', 'http://example.com', /^package\.homepage must be an https: URL/],
      ['javascript', 'javascript:alert(1)', /^package\.homepage must be an https: URL/],
      ['a relative path', '/home', /^package\.homepage is not an absolute URL/],
      ['carrying a password', 'https://me:secret@example.com', /^package\.homepage must not carry a user name or password/],
      ['holding a space', 'https://example.com/a b', /^package\.homepage must not contain whitespace/],
      ['empty', '', /^package\.homepage must be 1 to 2048 characters/]
    ])('refuses an address that is %s', (_what, homepage, message) => {
      expect(reason(parseManifest(withPackage({ homepage })))).toMatch(message)
    })
  })

  describe('in a manifest an earlier build pinned', () => {
    it('refuses what a fresh read refuses, and a pinned read leaves the block out and says so', () => {
      const bad = withPackage({ summary: 7, gui: 'gui.html' })
      expect(parseManifest(bad).ok).toBe(false)
      const result = parseManifest(bad, { pinned: true })
      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(Object.hasOwn(result.manifest, 'package')).toBe(false)
      expect(result.ignoredIntegrations).toEqual(['package: package.summary must be a string, got 7: ignored'])
    })

    it('keeps a block that reads', () => {
      const result = parseManifest(withPackage({ summary: 'One line' }), { pinned: true })
      expect(result.ok && result.manifest.package).toEqual({ summary: 'One line' })
    })
  })
})
