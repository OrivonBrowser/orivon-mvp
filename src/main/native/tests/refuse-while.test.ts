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
})
