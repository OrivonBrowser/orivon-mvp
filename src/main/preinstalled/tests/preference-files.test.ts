import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { MAX_PREFERENCE_BYTES, MAX_PREFERENCE_FILES, PACKAGE_PREFERENCES_DIR, copyPackagePreferences } from '../../launch/package-preferences.js'
import type { PacketListing } from '../../shipped-bundle/packet.js'
import { NODE_SETTINGS_FILE } from '../../../packages/ipfs/node-settings-file.js'
import { carryPreferencesOrExit, preferenceFilesOf } from '../preference-files.js'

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
    expect(new Set(names.map((name) => name.toLowerCase())).size, 'no two names are equal ignoring case: the copy cannot tell them apart on a disk that does not').toBe(names.length)
    const dir = mkdtempSync(join(tmpdir(), 'orivon-preference-files-'))
    try {
      mkdirSync(join(dir, 'from', PACKAGE_PREFERENCES_DIR), { recursive: true })
      expect(() => { copyPackagePreferences(join(dir, 'from'), join(dir, 'into'), names) }).not.toThrow()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('carrying the preference files into a private session this process made for itself', () => {
  const sessionOf = (): { root: string, from: string, into: string } => {
    const root = mkdtempSync(join(tmpdir(), 'orivon-carry-preferences-'))
    mkdirSync(join(root, 'from', PACKAGE_PREFERENCES_DIR), { recursive: true })
    mkdirSync(join(root, 'into'))
    return { root, from: join(root, 'from'), into: join(root, 'into') }
  }

  it('copies the files the listings name, and leaves the process running', async () => {
    const { root, from, into } = sessionOf()
    try {
      writeFileSync(join(from, PACKAGE_PREFERENCES_DIR, 'listed.json'), '{"values":{}}')
      const exit = vi.fn()
      await carryPreferencesOrExit(from, into, exit, [listing('a', ['listed.json'])])
      expect(readFileSync(join(into, PACKAGE_PREFERENCES_DIR, 'listed.json'), 'utf8')).toBe('{"values":{}}')
      expect(exit).not.toHaveBeenCalled()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('ends the process, naming the bound and none of the file\'s text, when a listed file cannot be carried, and copies nothing of it', async () => {
    const { root, from, into } = sessionOf()
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      writeFileSync(join(from, PACKAGE_PREFERENCES_DIR, 'listed.json'), `SECRET-TEXT${'x'.repeat(MAX_PREFERENCE_BYTES)}`)
      const exit = vi.fn()
      await expect(carryPreferencesOrExit(from, into, exit, [listing('a', ['listed.json'])])).rejects.toThrow(new RegExp(String(MAX_PREFERENCE_BYTES)))
      expect(exit).toHaveBeenCalledWith(1)
      expect(String(said.mock.calls[0]?.[0])).toContain(String(MAX_PREFERENCE_BYTES))
      expect(String(said.mock.calls[0]?.[0])).not.toContain('SECRET-TEXT')
      expect(existsSync(join(into, PACKAGE_PREFERENCES_DIR, 'listed.json'))).toBe(false)
    } finally {
      said.mockRestore()
      rmSync(root, { recursive: true, force: true })
    }
  })
})
