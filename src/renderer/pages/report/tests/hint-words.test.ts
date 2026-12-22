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

  it('names what the report still holds of a light client\'s servers, in closed words and with no address', () => {
    expect(DIAGNOSTICS_HINT).toMatch(/for a light client's servers whether it was started on Orivon's servers or on ones you named/)
    expect(DIAGNOSTICS_HINT).toMatch(/how many execution servers and whether a beacon server are yours/)
    expect(DIAGNOSTICS_HINT).toMatch(/how many attempts at an execution server ended, how many of them failed and in a fixed word how the last failure went/)
    expect(DIAGNOSTICS_HINT).toMatch(/never an address, a key or what a server said/)
  })

  it('does not say the browser counts the servers of each light client: the package that runs them states that, and the settings carry none', () => {
    expect(DIAGNOSTICS_HINT).not.toMatch(/light clients are set to ask/)
  })

  it('names what the report holds of the carry of the earlier light client switch, of the hosts that are owed a retirement and of the installed apps\' pins, as counts and words with nothing that names one', () => {
    expect(DIAGNOSTICS_HINT).toMatch(/whether an earlier version's switch of the light clients was carried into the package's rows \(one of four fixed words\)/)
    expect(DIAGNOSTICS_HINT).toMatch(/how many hosts that integrations run in have still to be told to let go of what they kept for a site you deleted/)
    expect(DIAGNOSTICS_HINT).toMatch(/how many installed apps' pins follow the latest version their address's source found and how many are fixed to the content's own hash \(counts, never which integration, site or app\)/)
  })

  it('names why .eth names do or do not open and which DNS answers, with no name and no server', () => {
    expect(DIAGNOSTICS_HINT).toMatch(/why \.eth names do or do not open and the same of Gnosis Chain's light client \(states, codes and counts, never which names\)/)
    expect(DIAGNOSTICS_HINT).toMatch(/which DNS answers lookups now \(a fixed word\)/)
  })

  it('still says what else the section holds', () => {
    for (const part of ['Versions', 'the extensions installed', 'how often the network service restarted', 'model calls by kind of connection and model', 'the problems Orivon noticed in this session']) expect(DIAGNOSTICS_HINT).toContain(part)
  })
})
