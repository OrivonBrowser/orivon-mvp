import { describe, expect, it, vi } from 'vitest'

// A store version has up to four parts, and an update that moves only the last one is an update.
vi.mock('electron', () => ({ app: {}, net: {} }))

const { compareVersions } = await import('../../../../vendor/electron-chrome-web-store/src/browser/utils.js')

describe('compareVersions', () => {
  it.each([
    ['8.11.4.27', '8.11.4.31', -1], ['8.11.4.31', '8.11.4.27', 1], ['8.11.4', '8.11.4.1', -1], ['8.11.4', '8.11.4.0', 0], ['1.10', '1.9.9.9', 1]
  ])('orders %s and %s', (a, b, order) => {
    expect(compareVersions(a, b)).toBe(order)
  })
})
