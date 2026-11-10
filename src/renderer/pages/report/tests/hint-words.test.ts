import { describe, expect, it } from 'vitest'
import { DIAGNOSTICS_HINT } from '../hint-words.js'

describe('the words next to the Technical details box', () => {
  it('names the websites that integrations and the AI agent read, by website and count, and says what is not sent of them', () => {
    expect(DIAGNOSTICS_HINT).toMatch(/which websites integrations and the AI agent read in this run, each by its website name and how many times/)
    expect(DIAGNOSTICS_HINT).toMatch(/never the page, an address past the website, or what it held/)
  })

  it('does not promise that no address is in the section, since a website is an address', () => {
    expect(DIAGNOSTICS_HINT).not.toMatch(/No page addresses/)
    expect(DIAGNOSTICS_HINT.endsWith('No addresses of pages you visited and nothing you typed.')).toBe(true)
  })

  it('still says what else the section holds', () => {
    for (const part of ['Versions', 'the extensions installed', 'how often the network service restarted', 'model calls by kind of connection and model', 'the problems Orivon noticed in this session']) expect(DIAGNOSTICS_HINT).toContain(part)
  })
})
