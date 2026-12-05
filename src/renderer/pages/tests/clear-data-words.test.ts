import { describe, expect, it } from 'vitest'
import { CACHED_FILES_HELP } from '../settings/clear-data.js'

// What the Cached files option tells the person it does: clearing the node's store takes the files of a site published from this computer with it, and leaves
// the addresses made for published sites, which live apart from the store.

describe('the words of the Cached files option of Clear data', () => {
  it('says a site that was published goes offline until it is published again', () => {
    expect(CACHED_FILES_HELP).toContain('a site you published goes offline until you publish it again')
  })

  it('says the addresses made for published sites are not removed', () => {
    expect(CACHED_FILES_HELP).toContain('The addresses you made for published sites are not removed.')
  })

  it('says what an integration kept for sites is dropped when it next runs, which is so for one that is off', () => {
    expect(CACHED_FILES_HELP).toContain('What an integration kept for the sites you visited is dropped by the integration itself, when it next runs if it is off.')
  })

  it('keeps what it said before: kept pages and images, the network each .eth or .og name was found on, and all time', () => {
    expect(CACHED_FILES_HELP).toContain('Pages and images kept to load sites faster')
    expect(CACHED_FILES_HELP).toContain('which network each .eth or .og name was last found on')
    expect(CACHED_FILES_HELP.endsWith('Always for all time.')).toBe(true)
  })

  it('is the words the option shows', async () => {
    const { readFileSync } = await import('node:fs')
    const source = readFileSync(new URL('../settings/clear-data.ts', import.meta.url), 'utf8')
    expect(source).toContain("option('Cached files', CACHED_FILES_HELP,")
  })
})
