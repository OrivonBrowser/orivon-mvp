import { describe, expect, it, vi } from 'vitest'
import { keepPanelOnExtension } from '../side-panel-navigation.js'

const PREFIX = 'chrome-extension://aaaa/'

function run (target: string, isMainFrame: boolean): { readonly prevented: boolean, readonly opened: readonly string[] } {
  const preventDefault = vi.fn()
  const opened: string[] = []
  keepPanelOnExtension(PREFIX, (address) => { opened.push(address) })({ preventDefault, isMainFrame }, target)
  return { prevented: preventDefault.mock.calls.length > 0, opened }
}

describe('keepPanelOnExtension', () => {
  it('opens a page the panel itself leaves for as a tab', () => {
    expect(run('https://example.com/', true)).toEqual({ prevented: true, opened: ['https://example.com/'] })
  })

  it('leaves the extension\'s own pages alone', () => {
    expect(run(`${PREFIX}panel.html`, true)).toEqual({ prevented: false, opened: [] })
  })

  it('leaves a redirect of a frame inside the panel in its frame', () => {
    expect(run('https://example.com/', false)).toEqual({ prevented: false, opened: [] })
  })
})
