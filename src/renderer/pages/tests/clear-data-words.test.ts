import { describe, expect, it } from 'vitest'
import { cachedFilesHelp, clearWords, historyHelp } from '../settings/clear-data.js'

// What the Cached files option tells the person it does: clearing the node's store takes the files of a site published from this computer with it, and leaves
// the addresses made for published sites, which live apart from the store. The domains it names are the ones the profile's name resolvers resolve.

const DOMAINS = ['.alpha', '.beta']

describe('the words of the Cached files option of Clear data', () => {
  it('says a site that was published goes offline until it is published again', () => {
    expect(cachedFilesHelp(DOMAINS)).toContain('a site you published goes offline until you publish it again')
  })

  it('says the addresses made for published sites are not removed', () => {
    expect(cachedFilesHelp(DOMAINS)).toContain('The addresses you made for published sites are not removed.')
  })

  it('says what an integration kept for sites is dropped when it next runs, which is so for one that is off', () => {
    expect(cachedFilesHelp(DOMAINS)).toContain('What an integration kept for the sites you visited is dropped by the integration itself, when it next runs if it is off.')
  })

  it('keeps what it said before: kept pages and images, the network each name was found on, and all time', () => {
    const help = cachedFilesHelp(DOMAINS)
    expect(help).toContain('Pages and images kept to load sites faster')
    expect(help).toContain('which network each .alpha or .beta name was last found on')
    expect(help.endsWith('Always for all time.')).toBe(true)
  })

  it('is the words the option shows', async () => {
    const { readFileSync } = await import('node:fs')
    const source = readFileSync(new URL('../settings/clear-data.ts', import.meta.url), 'utf8')
    expect(source).toContain("option('Cached files', cachedFilesHelp(domains),")
  })
})

describe('the domains Clear data names', () => {
  it('are the ones the profile\'s name resolvers resolve, joined with "or", in the history option, the cached files option and a failed forget', () => {
    expect(historyHelp(DOMAINS)).toBe('Clearing all time also forgets which network each .alpha or .beta name was last found on. It also forgets, for each site, where you chose to load it from, the integrations you let it run for itself and which new versions of them you turned down.')
    expect(historyHelp(['.alpha'])).toBe('Clearing all time also forgets which network each .alpha name was last found on. It also forgets, for each site, where you chose to load it from, the integrations you let it run for itself and which new versions of them you turned down.')
    expect(historyHelp(['.alpha', '.beta', '.gamma'])).toBe('Clearing all time also forgets which network each .alpha, .beta or .gamma name was last found on. It also forgets, for each site, where you chose to load it from, the integrations you let it run for itself and which new versions of them you turned down.')
    expect(clearWords({ kind: 'failed', names: ['nameSchemes'] }, DOMAINS)).toBe('Could not clear which network each .alpha or .beta name was found on.')
  })

  it('are left out, with no domain named, while the profile holds no name resolver', () => {
    expect(historyHelp([])).toBe('Clearing all time also forgets which network each name was last found on. It also forgets, for each site, where you chose to load it from, the integrations you let it run for itself and which new versions of them you turned down.')
    expect(cachedFilesHelp([])).toContain('which network each name was last found on')
    expect(clearWords({ kind: 'failed', names: ['nameSchemes'] })).toBe('Could not clear which network each name was found on.')
  })
})
