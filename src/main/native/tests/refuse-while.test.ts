import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { refusedHere } from '../refuse-while.js'

const deps = { platform: 'win32' as const, env: {}, home: 'C:\\Users\\p', present: () => false }

describe('refuseWhile', () => {
  it('asks the registry on Windows only, and refuses when a key is there', async () => {
    const asked: string[] = []
    const hasKey = async (key: string): Promise<boolean> => { asked.push(key); return true }
    expect(await refusedHere(['HKLM\\SOFTWARE\\Policies\\X'], { ...deps, hasKey })).toBe(true)
    expect(await refusedHere(['HKLM\\SOFTWARE\\Policies\\X'], { ...deps, platform: 'linux', hasKey })).toBe(false)
    expect(asked).toEqual(['HKLM\\SOFTWARE\\Policies\\X'])
  })

  it('reads ~/ as the home folder', async () => {
    const asked: string[] = []
    await refusedHere(['~/.claude/managed'], { platform: 'linux', env: {}, home: '/home/p', present: (path) => { asked.push(path); return false } })
    expect(asked).toEqual(['/home/p/.claude/managed'])
  })

  it('refuses for a folder only when it holds something, and for a file or a link whatever it holds', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-refuse-'))
    try {
      const folder = join(dir, 'managed.d')
      mkdirSync(folder)
      const here = { platform: process.platform, env: {}, home: dir }
      expect(await refusedHere([folder], here)).toBe(false)
      writeFileSync(join(folder, 'one.json'), '')
      expect(await refusedHere([folder], here)).toBe(true)
      writeFileSync(join(dir, 'file'), '')
      expect(await refusedHere([join(dir, 'file')], here)).toBe(true)
      mkdirSync(join(dir, 'empty'))
      symlinkSync(join(dir, 'empty'), join(dir, 'link'))
      expect(await refusedHere([join(dir, 'link')], here)).toBe(process.platform !== 'win32')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('reads {user} as the account\'s name, and refuses when there is no name that stays in its folder', async () => {
    const asked: string[] = []
    const here = { platform: 'darwin' as const, env: {}, home: '/Users/p', present: (path: string) => { asked.push(path); return false } }
    expect(await refusedHere(['/Library/Managed Preferences/{user}/x.plist'], { ...here, user: 'p$&' })).toBe(false)
    expect(asked).toEqual(['/Library/Managed Preferences/p$&/x.plist'])
    for (const user of ['', '..', 'a/b']) expect(await refusedHere(['/x/{user}/y'], { ...here, user }), user).toBe(true)
  })
})
