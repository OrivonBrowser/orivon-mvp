import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { barePinned } from '../bare-pinned.js'

const pin = JSON.parse(readFileSync(new URL('../../../resources/bare-runtime/bare-runtime.json', import.meta.url), 'utf8')) as
  { version: string, targets: Array<{ platform: string, arch: string }> }

describe('barePinned', () => {
  it('is the pin\'s version and systems, and nothing else of the pin', () => {
    expect(barePinned).toEqual({ version: pin.version, targets: pin.targets.map((target) => `${target.platform}-${target.arch}`) })
    expect(JSON.stringify(barePinned).length).toBeLessThan(200)
  })

  it('is what the preload build defines', () => {
    expect(readFileSync(new URL('../../../electron.vite.config.ts', import.meta.url), 'utf8')).toContain('__ORIVON_BARE_PINNED__: JSON.stringify(barePinned)')
  })
})
