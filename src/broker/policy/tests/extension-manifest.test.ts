import { describe, expect, it } from 'vitest'
import {
  describeHostAccess, describeStrippedPermissions, hostReach, loadableManifest,
  GRANTED_APPS_CLAUSE, LOADED_DNR_KEY, readExtensionManifest, updateRequiresConsent,
  type ExtensionManifestFacts, type StrippedRecord
} from '../extension-manifest.js'
import { describeExtensionInstall, installRowWords } from '../extension-install-description.js'

describe('readExtensionManifest', () => {
  const VALID_MV3 = {
    manifest_version: 3,
    name: 'Fixture',
    version: '1.0.0',
    host_permissions: ['https://*/*'],
    permissions: ['storage', 'scripting'],
    content_scripts: [{ matches: ['https://*/*'], js: ['content.js'] }]
  }

  const cases: ReadonlyArray<{ label: string, raw: unknown, wantOk: boolean, reason?: string }> = [
    { label: 'a well-formed MV3 manifest', raw: VALID_MV3, wantOk: true },
    { label: 'not an object', raw: 'not an object', wantOk: false, reason: 'manifest is not an object' },
    { label: 'an array (not a manifest object)', raw: [1, 2], wantOk: false, reason: 'manifest is not an object' },
    { label: 'null', raw: null, wantOk: false, reason: 'manifest is not an object' },
    {
      label: 'a bad manifest_version',
      raw: { ...VALID_MV3, manifest_version: 4 },
      wantOk: false,
      reason: 'manifest_version must be 2 or 3, got 4'
    },
    {
      label: 'a missing manifest_version',
      raw: { name: 'x', version: '1.0.0' },
      wantOk: false,
      reason: 'manifest_version must be 2 or 3, got undefined'
    },
    {
      label: 'a missing name',
      raw: { manifest_version: 3, version: '1.0.0' },
      wantOk: false,
      reason: 'missing or non-string name'
    },
    {
      label: 'a missing version',
      raw: { manifest_version: 3, name: 'x' },
      wantOk: false,
      reason: 'missing or non-string version'
    },
    {
      label: 'a version that is a path traversal attempt',
      raw: { manifest_version: 3, name: 'x', version: '../x' },
      wantOk: false,
      reason: 'version must be 1-4 dot-separated integers, each 0-65535, no leading zeros: got "../x"'
    },
    {
      label: 'a version smuggling a traversal segment past the first dot',
      raw: { manifest_version: 3, name: 'x', version: '1.0/../../x' },
      wantOk: false,
      reason: 'version must be 1-4 dot-separated integers, each 0-65535, no leading zeros: got "1.0/../../x"'
    },
    {
      label: 'a version with five dot-separated parts',
      raw: { manifest_version: 3, name: 'x', version: '1.0.0.0.0' },
      wantOk: false,
      reason: 'version must be 1-4 dot-separated integers, each 0-65535, no leading zeros: got "1.0.0.0.0"'
    },
    {
      label: 'a version part over 65535',
      raw: { manifest_version: 3, name: 'x', version: '65536' },
      wantOk: false,
      reason: 'version must be 1-4 dot-separated integers, each 0-65535, no leading zeros: got "65536"'
    },
    {
      label: 'a version part with a leading zero',
      raw: { manifest_version: 3, name: 'x', version: '01' },
      wantOk: false,
      reason: 'version must be 1-4 dot-separated integers, each 0-65535, no leading zeros: got "01"'
    },
    {
      label: 'a well-formed three-part version',
      raw: { manifest_version: 3, name: 'x', version: '1.2.3' },
      wantOk: true
    },
    {
      label: 'a bare zero version',
      raw: { manifest_version: 3, name: 'x', version: '0' },
      wantOk: true
    },
    {
      label: 'an orivon key with a permission that is not a code, rejected not ignored',
      raw: { ...VALID_MV3, orivon: { permissions: ['self'] } },
      wantOk: false,
      reason: 'Orivon permissions other than codes are not supported'
    },
    {
      label: 'an orivon key with codes and another permission beside them',
      raw: { ...VALID_MV3, orivon: { codes: ['ETH_NET_0_1_READONLY'], self: true } },
      wantOk: false,
      reason: 'Orivon permissions other than codes are not supported'
    },
    {
      label: 'an orivon key that is not an object',
      raw: { ...VALID_MV3, orivon: ['ETH_NET_0_1_READONLY'] },
      wantOk: false,
      reason: 'Orivon permissions other than codes are not supported'
    },
    {
      label: 'an orivon key with no codes list',
      raw: { ...VALID_MV3, orivon: {} },
      wantOk: false,
      reason: 'Orivon permissions other than codes are not supported'
    },
    {
      label: 'an orivon.codes entry that is not a string',
      raw: { ...VALID_MV3, orivon: { codes: ['ETH_NET_0_1_READONLY', 7] } },
      wantOk: false,
      reason: 'orivon.codes must be a list of strings'
    },
    {
      label: 'an orivon.codes entry that is not a standard code',
      raw: { ...VALID_MV3, orivon: { codes: ['not a code'] } },
      wantOk: false,
      reason: 'orivon.codes names "not a code", which is not an official standard code'
    },
    {
      label: 'an orivon.codes entry defined by a third party',
      raw: { ...VALID_MV3, orivon: { codes: ['TRADE_0_1@bisq.eth'] } },
      wantOk: false,
      reason: 'orivon.codes names "TRADE_0_1@bisq.eth", which is not an official standard code'
    },
    {
      label: 'seventeen orivon.codes entries',
      raw: { ...VALID_MV3, orivon: { codes: Array.from({ length: 17 }, (_, i) => `CODE${String.fromCharCode(65 + i)}_0_1`) } },
      wantOk: false,
      reason: 'orivon.codes asks for 17 codes, more than the 16 an extension may ask for'
    },
    {
      label: 'sixteen orivon.codes entries',
      raw: { ...VALID_MV3, orivon: { codes: Array.from({ length: 16 }, (_, i) => `CODE${String.fromCharCode(65 + i)}_0_1`) } },
      wantOk: true
    },
    {
      label: 'an orivon key that asks for no codes',
      raw: { ...VALID_MV3, orivon: { codes: [] } },
      wantOk: true
    },
    {
      label: '__MSG_ names, kept as-is',
      raw: { ...VALID_MV3, name: '__MSG_extName__' },
      wantOk: true
    },
    {
      label: 'a sandbox.pages list right at the 200-entry cap',
      raw: { ...VALID_MV3, sandbox: { pages: Array.from({ length: 200 }, (_, i) => `p${String(i)}.html`) } },
      wantOk: true
    },
    {
      // isSandboxPageUrl (vendor/electron-chrome-extensions/src/browser/
      // router.ts, UPSTREAM.md patch 41) never caps or truncates the pages
      // it matches against -- refusing an oversized manifest here, rather
      // than silently truncating which of its declared pages that matcher
      // recognises, is what keeps a page past some cut from ever being
      // declared-but-unrecognised (a silent sandbox bypass).
      label: 'a sandbox.pages list one entry past the 200-entry cap',
      raw: { ...VALID_MV3, sandbox: { pages: Array.from({ length: 201 }, (_, i) => `p${String(i)}.html`) } },
      wantOk: false,
      reason: 'sandbox.pages has 201 entries, more than the 200 this build matches'
    }
  ]

  it.each(cases)('$label', ({ raw, wantOk, reason }) => {
    const result = readExtensionManifest(raw)
    expect(result.ok).toBe(wantOk)
    if (!wantOk) {
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.reason).toBe(reason)
    }
  })

  it('collects hostPatterns from host_permissions, MV2 pattern entries in permissions, and content_scripts matches, sorted and unique', () => {
    const raw = {
      manifest_version: 2,
      name: 'MV2 fixture',
      version: '1.0.0',
      // MV2 mixes host-pattern-shaped entries directly into `permissions`
      // alongside ordinary API permission names.
      permissions: ['storage', '*://*.example.com/*', 'tabs'],
      content_scripts: [
        { matches: ['https://a.example/*'] },
        { matches: ['https://a.example/*', 'https://b.example/*'] }
      ]
    }
    const result = readExtensionManifest(raw)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.facts.hostPatterns).toEqual(
      ['*://*.example.com/*', 'https://a.example/*', 'https://b.example/*'].sort()
    )
    expect(result.facts.apiPermissions).toEqual(['storage', 'tabs'])
  })

  it('collects hostPermissions from host_permissions and MV2 pattern entries in permissions only, never content_scripts matches', () => {
    const raw = {
      manifest_version: 2,
      name: 'MV2 fixture',
      version: '1.0.0',
      host_permissions: ['https://a.example/*'],
      permissions: ['storage', '*://*.example.com/*', 'tabs'],
      content_scripts: [
        { matches: ['https://a.example/*'] },
        { matches: ['<all_urls>'] }
      ]
    }
    const result = readExtensionManifest(raw)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.facts.hostPermissions).toEqual(['*://*.example.com/*', 'https://a.example/*'])
    expect(result.facts.hostPatterns).toEqual(['*://*.example.com/*', '<all_urls>', 'https://a.example/*'])
  })

  it('excludes optional_host_permissions from both hostPermissions and hostPatterns', () => {
    const raw = {
      manifest_version: 3,
      name: 'optional host fixture',
      version: '1.0.0',
      optional_host_permissions: ['https://a.example/*']
    }
    const result = readExtensionManifest(raw)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.facts.hostPermissions).toEqual([])
    expect(result.facts.hostPatterns).toEqual([])
  })

  it('reports mainWorldScripts only from content_scripts entries declaring world MAIN', () => {
    const raw = {
      manifest_version: 3,
      name: 'MAIN world fixture',
      version: '1.0.0',
      content_scripts: [
        { matches: ['<all_urls>'], js: ['isolated.js'] },
        { matches: ['<all_urls>'], js: ['main.js'], world: 'MAIN' }
      ]
    }
    const result = readExtensionManifest(raw)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.facts.mainWorldScripts).toEqual(['main.js'])
  })

  it('reports hasKey, updateUrl and usesScripting', () => {
    const raw = { ...VALID_MV3, key: 'base64key==', update_url: 'https://example.com/update.xml' }
    const result = readExtensionManifest(raw)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.facts.hasKey).toBe(true)
      expect(result.facts.updateUrl).toBe('https://example.com/update.xml')
      expect(result.facts.usesScripting).toBe(true)
    }
  })

  it('reports the codes orivon.codes asks for, sorted and without repeats, and none without the key', () => {
    const asked = readExtensionManifest({ ...VALID_MV3, orivon: { codes: ['WEB3_SCORE_0_1', 'ETH_NET_0_1_READONLY', 'WEB3_SCORE_0_1'] } })
    expect(asked.ok && asked.facts).toMatchObject({ orivonKey: true, requestedCodes: ['ETH_NET_0_1_READONLY', 'WEB3_SCORE_0_1'] })
    const none = readExtensionManifest(VALID_MV3)
    expect(none.ok && none.facts).toMatchObject({ orivonKey: false, requestedCodes: [] })
  })

  it('reads the key off the manifest object itself, never through its prototype', () => {
    const raw = JSON.parse('{"manifest_version":3,"name":"x","version":"1.0.0","__proto__":{"orivon":{"codes":["ETH_NET_0_1_READONLY"]}}}') as unknown
    const result = readExtensionManifest(raw)
    expect(result.ok && result.facts.requestedCodes).toEqual([])
  })
})

describe('readExtensionManifest against real extensions\' permission shapes', () => {
  // Only the permission-related keys, copied from the four unpacked
  // extensions measured for docs/planning/extensions-exploration.md
  // (uBOL Lite 2026.926.2202, Dark Reader 4.9.133, Bitwarden 2026.9.2,
  // MetaMask 13.50.0.0) -- everything else in each real manifest.json is
  // irrelevant to this file.
  const REAL_MANIFESTS: ReadonlyArray<{ label: string, raw: unknown, hostPatterns: readonly string[], mainWorldScripts: readonly string[] }> = [
    {
      label: 'uBOL Lite',
      raw: {
        manifest_version: 3,
        name: '__MSG_extName__',
        version: '2026.926.2202',
        host_permissions: ['<all_urls>'],
        permissions: ['activeTab', 'alarms', 'declarativeNetRequest', 'offscreen', 'scripting', 'storage', 'unlimitedStorage', 'userScripts'],
        declarative_net_request: { rule_resources: [{ id: 'ublock-filters', enabled: true, path: '/rulesets/main/ublock-filters.json' }] }
      },
      hostPatterns: ['<all_urls>'],
      mainWorldScripts: []
    },
    {
      label: 'Dark Reader',
      raw: {
        manifest_version: 3,
        name: 'Dark Reader',
        version: '4.9.133',
        host_permissions: ['*://*/*'],
        permissions: ['alarms', 'fontSettings', 'scripting', 'storage'],
        optional_permissions: ['contextMenus'],
        content_scripts: [
          { matches: ['<all_urls>'], js: ['inject/proxy.js'], world: 'MAIN' },
          { matches: ['<all_urls>'], js: ['inject/fallback.js', 'inject/index.js'], world: 'ISOLATED' }
        ]
      },
      hostPatterns: ['*://*/*', '<all_urls>'],
      mainWorldScripts: ['inject/proxy.js']
    },
    {
      label: 'Bitwarden',
      raw: {
        manifest_version: 3,
        name: '__MSG_extName__',
        version: '2026.9.2',
        host_permissions: ['https://*/*', 'http://*/*'],
        permissions: ['activeTab', 'alarms', 'clipboardRead', 'clipboardWrite', 'contextMenus', 'idle', 'offscreen', 'scripting', 'sidePanel', 'storage', 'tabs', 'unlimitedStorage', 'webNavigation', 'webRequest', 'webRequestAuthProvider', 'notifications'],
        optional_permissions: ['nativeMessaging', 'privacy'],
        content_scripts: [{ matches: ['*://*/*', 'file:///*'], js: ['content/content-message-handler.js'] }]
      },
      hostPatterns: ['*://*/*', 'file:///*', 'http://*/*', 'https://*/*'],
      mainWorldScripts: []
    },
    {
      label: 'MetaMask',
      raw: {
        manifest_version: 3,
        name: '__MSG_appName__',
        version: '13.50.0.0',
        host_permissions: ['http://localhost:8545/', 'file://*/*', 'http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'],
        permissions: ['activeTab', 'alarms', 'clipboardWrite', 'notifications', 'scripting', 'storage', 'unlimitedStorage', 'webRequest', 'offscreen', 'identity', 'sidePanel', 'cookies'],
        optional_permissions: ['clipboardRead'],
        content_scripts: [
          { matches: ['file://*/*', 'http://*/*', 'https://*/*'], js: ['scripts/contentscript.js'] },
          { matches: ['file://*/*', 'http://*/*', 'https://*/*'], js: ['scripts/inpage.js'], world: 'MAIN' }
        ]
      },
      hostPatterns: ['file://*/*', 'http://*/*', 'http://localhost:8545/', 'https://*/*', 'ws://*/*', 'wss://*/*'],
      mainWorldScripts: ['scripts/inpage.js']
    }
  ]

  it.each(REAL_MANIFESTS)('$label parses to facts, with the measured hostPatterns and mainWorldScripts', ({ raw, hostPatterns, mainWorldScripts }) => {
    const result = readExtensionManifest(raw)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.facts.hostPatterns).toEqual([...hostPatterns].sort())
    expect(result.facts.mainWorldScripts).toEqual(mainWorldScripts)
  })

  it('strips webRequest*, declarativeNetRequest* and nativeMessaging from every real manifest that declares them', () => {
    for (const { raw } of REAL_MANIFESTS) {
      const parsed = readExtensionManifest(raw)
      expect(parsed.ok).toBe(true)
      if (!parsed.ok) continue
      const { manifest, stripped } = loadableManifest(raw as Record<string, unknown>)
      const permissions = [...(manifest.permissions as string[] ?? []), ...(manifest.optional_permissions as string[] ?? [])]
      expect(permissions.some((p) => p === 'nativeMessaging' || p.startsWith('webRequest') || p.startsWith('declarativeNetRequest'))).toBe(false)
      expect(manifest.declarative_net_request).toBeUndefined()
      if ((raw as Record<string, unknown>).declarative_net_request !== undefined) {
        expect(stripped.declarativeNetRequest).toEqual((raw as Record<string, unknown>).declarative_net_request)
      }
    }
  })
})

describe('loadableManifest', () => {
  it('strips nativeMessaging and every webRequest*/declarativeNetRequest* permission from both lists, and moves declarative_net_request out', () => {
    const raw = {
      manifest_version: 3,
      name: 'x',
      version: '1.0.0',
      permissions: ['storage', 'webRequest', 'declarativeNetRequestWithHostAccess', 'nativeMessaging'],
      optional_permissions: ['webRequestBlocking', 'clipboardRead'],
      declarative_net_request: { rule_resources: [] }
    }
    const { manifest, stripped } = loadableManifest(raw)
    expect(manifest.permissions).toEqual(['storage'])
    expect(manifest.optional_permissions).toEqual(['clipboardRead'])
    expect(manifest.declarative_net_request).toBeUndefined()
    expect(stripped.permissions).toEqual(['webRequest', 'declarativeNetRequestWithHostAccess', 'nativeMessaging'])
    expect(stripped.optionalPermissions).toEqual(['webRequestBlocking'])
    expect(stripped.declarativeNetRequest).toEqual({ rule_resources: [] })
  })

  it('keeps the removed declarative_net_request under its own key, and never one an extension supplied', () => {
    const withRules = loadableManifest({ manifest_version: 3, name: 'x', version: '1.0.0', declarative_net_request: { rule_resources: [{ id: 'a' }] } })
    expect(withRules.manifest[LOADED_DNR_KEY]).toEqual({ rule_resources: [{ id: 'a' }] })
    const spoofed = loadableManifest({ manifest_version: 3, name: 'x', version: '1.0.0', [LOADED_DNR_KEY]: { rule_resources: [{ id: 'spoof' }] } })
    expect(Object.hasOwn(spoofed.manifest, LOADED_DNR_KEY)).toBe(false)
  })

  it('leaves a manifest with none of the stripped permissions unchanged, recording nothing removed', () => {
    const raw = { manifest_version: 3, name: 'x', version: '1.0.0', permissions: ['storage'] }
    const { manifest, stripped } = loadableManifest(raw)
    expect(manifest.permissions).toEqual(['storage'])
    expect(stripped.permissions).toEqual([])
    expect(stripped.optionalPermissions).toEqual([])
    expect(stripped.declarativeNetRequest).toBeUndefined()
  })

  it('does not add permissions/optional_permissions keys that were absent on the way in', () => {
    const raw = { manifest_version: 3, name: 'x', version: '1.0.0' }
    const { manifest } = loadableManifest(raw)
    expect(Object.hasOwn(manifest, 'permissions')).toBe(false)
    expect(Object.hasOwn(manifest, 'optional_permissions')).toBe(false)
  })
})

function factsOf (raw: unknown): ExtensionManifestFacts {
  const result = readExtensionManifest(raw)
  if (!result.ok) throw new Error(`expected valid manifest: ${result.reason}`)
  return result.facts
}

describe('describeExtensionInstall', () => {
  const hostsOf = (...hosts: string[]): ExtensionManifestFacts => factsOf({ manifest_version: 3, name: 'x', version: '1.0.0', host_permissions: hosts.map((host) => `https://${host}/*`) })

  it('carries the codes it was handed as rows after the permissions, with their risk', () => {
    const facts = factsOf({ manifest_version: 3, name: 'Reader', version: '1.0.0', permissions: ['tabs'], orivon: { codes: ['ETH_NET_0_1_READONLY'] } })
    const uses = [{ code: 'ETH_NET_0_1_READONLY', words: 'Ethereum network (read)', detail: 'Read balances\nAnswered by Helios (verified)', risk: 2 }]
    const { rows } = describeExtensionInstall(facts, 'unpacked', { uses })
    expect(rows?.permissions).toEqual(['Read your browsing history'])
    expect(rows?.uses).toEqual(uses)
    expect(describeExtensionInstall(facts, 'unpacked').rows?.uses).toEqual([])
  })

  it('says Chrome\'s own all-sites line and adds the Web3 line for <all_urls>', () => {
    const facts = factsOf({ manifest_version: 3, name: 'AllSites', version: '1.0.0', host_permissions: ['<all_urls>'] })
    const description = describeExtensionInstall(facts, 'unpacked')
    expect(description.rows).toMatchObject({ reach: 'all-sites', host: 'Read and change all your data on all websites' })
    expect(description.detail).toContain('It also runs on sites opened from a Web3 name or network, and on Web3sites you have given permissions to, except those that run in a session of their own. Orivon keeps its code from using the permissions you have given those sites.')
    expect(description.warning).toBe(true)
  })

  it.each([
    [['https://*/*']],
    [['http://*/*']],
    [['https://*/*', 'http://*/*']],
    [['http://*/*', 'https://*/*', 'https://example.com/*']],
    [['https://*/foo*']],
    [['*://*.com/*', '*://*.org/*', '*://*.net/*', '*://*.eth/*']],
    [['https://*.co.uk/*']],
    [['https://example.com/*', '*://*.eth/*']]
  ])('words and flags %j as all websites, like <all_urls>', (hostPermissions) => {
    const facts = factsOf({ manifest_version: 3, name: 'Split', version: '1.0.0', host_permissions: hostPermissions })
    const description = describeExtensionInstall(facts, 'file')
    expect(description.warning).toBe(true)
    expect(description.rows).toMatchObject({ reach: 'all-sites', host: 'Read and change all your data on all websites' })
    expect(describeHostAccess(facts)).toBe('Read and change all your data on all websites')
  })

  it('counts the sites it lists and names the first five, then "and N more", when access is not all-sites', () => {
    const description = describeExtensionInstall(hostsOf('a.example', 'b.example', 'c.example', 'd.example', 'e.example', 'f.example', 'g.example'), 'unpacked')
    expect(description.rows).toMatchObject({ reach: 'listed-sites', host: 'Read and change your data on 7 sites: a.example, b.example, c.example, d.example, e.example, and 2 more' })
    expect(description.warning).toBe(false)
  })

  it('words a short list as the person typed it, and one site as a site', () => {
    expect(describeHostAccess(hostsOf('a.com', 'b.com', 'c.org'))).toBe('Read and change your data on 3 sites: a.com, b.com, c.org')
    expect(describeHostAccess(hostsOf('a.com'))).toBe('Read and change your data on 1 site: a.com')
  })

  it('counts a site once however many patterns name it', () => {
    const facts = factsOf({ manifest_version: 3, name: 'x', version: '1.0.0', host_permissions: ['https://a.com/*', 'http://a.com/*'], content_scripts: [{ matches: ['https://a.com/x/*'], js: ['c.js'] }] })
    expect(describeHostAccess(facts)).toBe('Read and change your data on 1 site: a.com')
  })

  it('adds no host-access or Web3 line for an extension with no host access', () => {
    const facts = factsOf({ manifest_version: 3, name: 'NoHosts', version: '1.0.0' })
    const description = describeExtensionInstall(facts, 'unpacked')
    expect(description.rows).toMatchObject({ reach: 'none', permissions: [], uses: [] })
    expect(description.rows?.host).toBeUndefined()
    expect(description.detail).toBe('')
    expect(description.warning).toBe(false)
  })

  it('shows one "Read your browsing history" line even when both tabs and webNavigation are declared', () => {
    const facts = factsOf({ manifest_version: 3, name: 'x', version: '1.0.0', permissions: ['tabs', 'webNavigation'] })
    expect(describeExtensionInstall(facts, 'unpacked').rows?.permissions).toEqual(['Read your browsing history'])
  })

  it('names the permissions it words straight off the facts', () => {
    const facts = factsOf({ manifest_version: 3, name: 'x', version: '1.0.0', permissions: ['downloads', 'debugger'] })
    expect(describeExtensionInstall(facts, 'unpacked').rows?.permissions).toEqual(['Manage your downloads', 'Access the page debugger backend'])
  })

  it.each([
    ['unpacked', 'Load \u201cx\u201d?'],
    ['file', 'Install \u201cx\u201d?'],
    ['store', 'Add \u201cx\u201d to Orivon?'],
    ['site', 'Add \u201cx\u201d from a site?']
  ] as const)('titles a %s install as %s', (source, title) => {
    const facts = factsOf({ manifest_version: 3, name: 'x', version: '1.0.0' })
    expect(describeExtensionInstall(facts, source).title).toBe(title)
  })

  it('shows the name it was given in place of a message reference the extension\'s own pages resolve', () => {
    const facts = factsOf({ manifest_version: 3, name: '__MSG_extName__', version: '1.0.0' })
    const description = describeExtensionInstall(facts, 'store', { name: 'uBlock Origin Lite' })
    expect(description.title).toBe('Add \u201cuBlock Origin Lite\u201d to Orivon?')
    expect(description.message).toBe('uBlock Origin Lite')
  })

  it('says the copy is not judged unless a judgement bound to a carrier came with it', () => {
    const facts = factsOf({ manifest_version: 3, name: 'x', version: '1.0.0' })
    expect(describeExtensionInstall(facts, 'store').rows?.score).toBe('Web3 Score: not judged')
    expect(describeExtensionInstall(facts, 'store', { score: { level: 3, by: 'Attila', carrier: 'bisq.eth' } }).rows?.score).toBe('Web3 Score: L3 (Attila), for the copy bisq.eth carries')
  })

  describe('a copy a Web3site carries', () => {
    const facts = factsOf({ manifest_version: 3, name: 'x', version: '1.0.0' })

    it('is titled from the site that carries it, so it never reads as a Chrome Web Store add', () => {
      const description = describeExtensionInstall(facts, 'site', { carrier: 'bisq.eth' })
      expect(description.title).toBe('Add \u201cx\u201d from bisq.eth?')
      expect(description.title).not.toContain('to Orivon')
    })

    it('says who carries it and that the store did not, judged or not', () => {
      expect(describeExtensionInstall(facts, 'site', { carrier: 'bisq.eth' }).rows.carried).toBe('Carried by: bisq.eth, not from the Chrome Web Store')
      expect(describeExtensionInstall(facts, 'site', { carrier: 'bisq.eth', score: { level: 3, by: 'Attila', carrier: 'bisq.eth' } }).rows.carried).toBe('Carried by: bisq.eth, not from the Chrome Web Store')
    })

    it('words the score of an unjudged copy as the copy that site carries', () => {
      expect(describeExtensionInstall(facts, 'site', { carrier: 'bisq.eth' }).rows.score).toBe('Web3 Score: not judged, for the copy bisq.eth carries')
    })

    it('names a site even when the carrier was not given', () => {
      const description = describeExtensionInstall(facts, 'site')
      expect(description.rows.carried).toBe('Carried by: a site, not from the Chrome Web Store')
      expect(description.rows.score).toBe('Web3 Score: not judged')
    })

    it('adds nothing of the kind to any other source', () => {
      for (const source of ['unpacked', 'file', 'store'] as const) {
        expect(describeExtensionInstall(facts, source, { carrier: 'bisq.eth' }).rows.carried).toBeUndefined()
        expect(describeExtensionInstall(facts, source, { carrier: 'bisq.eth' }).rows.score).toBe('Web3 Score: not judged')
      }
    })
  })

  it('builds its Web3 line from the same clause describeHostAccess-adjacent callers reuse', () => {
    const facts = factsOf({ manifest_version: 3, name: 'x', version: '1.0.0', host_permissions: ['<all_urls>'] })
    expect(describeExtensionInstall(facts, 'unpacked').detail).toContain(`and on ${GRANTED_APPS_CLAUSE}.`)
  })
})

describe('installRowWords', () => {
  it('lists the host line, the permissions and the uses, in the order the question draws them', () => {
    const facts = factsOf({ manifest_version: 3, name: 'x', version: '1.0.0', host_permissions: ['https://a.example/*'], permissions: ['cookies'] })
    const { rows } = describeExtensionInstall(facts, 'file', { uses: [{ code: 'X_0_1', words: 'Thing (read)', detail: '', risk: 1 }] })
    expect(installRowWords(rows)).toEqual(['Read and change your data on 1 site: a.example', 'Read and change your cookies', 'Thing (read)'])
  })
})

describe('describeHostAccess', () => {
  it('is undefined with no host access', () => {
    expect(describeHostAccess(factsOf({ manifest_version: 3, name: 'x', version: '1.0.0' }))).toBeUndefined()
  })

  it('is the host row of describeExtensionInstall, word for word', () => {
    for (const hosts of [['<all_urls>'], ['https://example.com/*']]) {
      const facts = factsOf({ manifest_version: 3, name: 'x', version: '1.0.0', host_permissions: hosts })
      expect(describeExtensionInstall(facts, 'unpacked').rows?.host).toBe(describeHostAccess(facts))
    }
  })
})

describe('hostReach', () => {
  it('is none without host access, every site for a pattern that covers any host, and the listed sites otherwise', () => {
    expect(hostReach(factsOf({ manifest_version: 3, name: 'x', version: '1.0.0' }))).toBe('none')
    expect(hostReach(factsOf({ manifest_version: 3, name: 'x', version: '1.0.0', host_permissions: ['*://*/*'] }))).toBe('all-sites')
    expect(hostReach(factsOf({ manifest_version: 3, name: 'x', version: '1.0.0', host_permissions: ['https://a.example/*'] }))).toBe('listed-sites')
    expect(hostReach(factsOf({ manifest_version: 3, name: 'x', version: '1.0.0', content_scripts: [{ matches: ['<all_urls>'], js: ['c.js'] }] }))).toBe('all-sites')
    expect(hostReach(factsOf({ manifest_version: 3, name: 'x', version: '1.0.0', content_scripts: [{ matches: ['*://*.com/*'], js: ['c.js'] }] }))).toBe('all-sites')
    expect(hostReach(factsOf({ manifest_version: 3, name: 'x', version: '1.0.0', host_permissions: ['*://*.example.com/*'] }))).toBe('listed-sites')
  })
})

describe('describeStrippedPermissions', () => {
  const EMPTY: StrippedRecord = { permissions: [], optionalPermissions: [], declarativeNetRequest: undefined }

  it('is empty when nothing was stripped', () => {
    expect(describeStrippedPermissions(EMPTY)).toEqual([])
  })

  it('names webRequest, from either list', () => {
    expect(describeStrippedPermissions({ ...EMPTY, permissions: ['webRequest'] })).toEqual(['Watching and changing network requests (webRequest)'])
    expect(describeStrippedPermissions({ ...EMPTY, optionalPermissions: ['webRequestBlocking'] }))
      .toEqual(['Watching and changing network requests (webRequest)'])
  })

  it('does not list declarativeNetRequest, which Orivon runs', () => {
    expect(describeStrippedPermissions({ ...EMPTY, permissions: ['declarativeNetRequest'] })).toEqual([])
    expect(describeStrippedPermissions({ ...EMPTY, optionalPermissions: ['declarativeNetRequestWithHostAccess'] })).toEqual([])
    expect(describeStrippedPermissions({ ...EMPTY, declarativeNetRequest: { rule_resources: [] } })).toEqual([])
  })

  it('names native messaging for a stripped nativeMessaging permission', () => {
    expect(describeStrippedPermissions({ ...EMPTY, permissions: ['nativeMessaging'] }))
      .toEqual(['Talking to programs on your computer: not available in Orivon'])
  })

  it('names both, in order, when both were stripped', () => {
    expect(describeStrippedPermissions({ ...EMPTY, permissions: ['webRequest', 'nativeMessaging'] })).toEqual([
      'Watching and changing network requests (webRequest)',
      'Talking to programs on your computer: not available in Orivon'
    ])
  })
})

describe('updateRequiresConsent', () => {
  it('is false when the update declares nothing new', () => {
    const previous = factsOf({ manifest_version: 3, name: 'x', version: '1.0.0', host_permissions: ['https://a.example/*'], permissions: ['storage'] })
    const next = factsOf({ manifest_version: 3, name: 'x', version: '1.0.1', host_permissions: ['https://a.example/*'], permissions: ['storage'] })
    expect(updateRequiresConsent(previous, next)).toBe(false)
  })

  it('is true when hostPatterns widens beyond an exact subset', () => {
    const previous = factsOf({ manifest_version: 3, name: 'x', version: '1.0.0', host_permissions: ['https://a.example/*'] })
    const next = factsOf({ manifest_version: 3, name: 'x', version: '1.0.1', host_permissions: ['https://a.example/*', 'https://b.example/*'] })
    expect(updateRequiresConsent(previous, next)).toBe(true)
  })

  it('is false when hostPatterns only narrows', () => {
    const previous = factsOf({ manifest_version: 3, name: 'x', version: '1.0.0', host_permissions: ['https://a.example/*', 'https://b.example/*'] })
    const next = factsOf({ manifest_version: 3, name: 'x', version: '1.0.1', host_permissions: ['https://a.example/*'] })
    expect(updateRequiresConsent(previous, next)).toBe(false)
  })

  it('is true when a new API permission with a warning line is added', () => {
    const previous = factsOf({ manifest_version: 3, name: 'x', version: '1.0.0', permissions: ['storage'] })
    const next = factsOf({ manifest_version: 3, name: 'x', version: '1.0.1', permissions: ['storage', 'tabs'] })
    expect(updateRequiresConsent(previous, next)).toBe(true)
  })

  it('is false when a new API permission carries no warning line', () => {
    const previous = factsOf({ manifest_version: 3, name: 'x', version: '1.0.0', permissions: ['storage'] })
    const next = factsOf({ manifest_version: 3, name: 'x', version: '1.0.1', permissions: ['storage', 'alarms'] })
    expect(updateRequiresConsent(previous, next)).toBe(false)
  })

  it('is true when the update asks for a code the installed version did not, false when it asks for fewer', () => {
    const base = { manifest_version: 3, name: 'x', version: '1.0.0' }
    const one = factsOf({ ...base, orivon: { codes: ['ETH_NET_0_1_READONLY'] } })
    const two = factsOf({ ...base, version: '1.0.1', orivon: { codes: ['ETH_NET_0_1_READONLY', 'WEB3_SCORE_0_1'] } })
    expect(updateRequiresConsent(one, two)).toBe(true)
    expect(updateRequiresConsent(two, one)).toBe(false)
    expect(updateRequiresConsent(factsOf(base), one)).toBe(true)
  })

  it('is false when a warning permission is only added to optional_permissions, not permissions', () => {
    const previous = factsOf({ manifest_version: 3, name: 'x', version: '1.0.0', permissions: ['storage'] })
    const next = factsOf({ manifest_version: 3, name: 'x', version: '1.0.1', permissions: ['storage'], optional_permissions: ['tabs'] })
    expect(updateRequiresConsent(previous, next)).toBe(false)
  })
})
