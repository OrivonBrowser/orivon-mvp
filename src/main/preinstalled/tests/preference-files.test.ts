import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MAX_PREFERENCE_FILES, PACKAGE_PREFERENCES_DIR, copyPackagePreferences } from '../../launch/package-preferences.js'
import type { PacketListing } from '../../shipped-bundle/packet.js'
import { NODE_SETTINGS_FILE } from '../../../packages/ipfs/node-settings-file.js'
import { preferenceFilesOf } from '../preference-files.js'

const listing = (name: string, preferenceFiles?: readonly string[]): PacketListing => ({
  name,
  address: `${name}.example`,
  ids: [],
  publisher: { kind: 'owner', owner: '0x0000000000000000000000000000000000000001' },
  ...(preferenceFiles === undefined ? {} : { preferenceFiles })
})

describe('the preference files the listings name', () => {
  it('are the names the listings give, each once, in the order of the list, read from the listings and not from any package', () => {
    expect(preferenceFilesOf([listing('a', ['one.json', 'two.json']), listing('b'), listing('c', ['two.json', 'three.json'])])).toEqual(['one.json', 'two.json', 'three.json'])
    expect(preferenceFilesOf([listing('a'), listing('b')])).toEqual([])
  })

  it('hold, for the build\'s own list, the file the IPFS package keeps the node\'s settings in, and every name is one a private session can carry', () => {
    const names = preferenceFilesOf()
    expect(names).toContain(NODE_SETTINGS_FILE)
    expect(names.length).toBeLessThanOrEqual(MAX_PREFERENCE_FILES)
    const dir = mkdtempSync(join(tmpdir(), 'orivon-preference-files-'))
    try {
      mkdirSync(join(dir, 'from', PACKAGE_PREFERENCES_DIR), { recursive: true })
      expect(() => { copyPackagePreferences(join(dir, 'from'), join(dir, 'into'), names) }).not.toThrow()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
