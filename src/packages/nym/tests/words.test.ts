// What the person is told of who shares a tunnel. Every website put on Nym signs in as one identity (`RouteHub.identityOf`), so they share one tunnel and one exit address: only an installed
// app, an integration and the whole browser have their own. No text may promise a website more.
import { describe, expect, it } from 'vitest'
import { NYM_SUMMARY } from '../declaration.js'
import { INTRO, OPEN_HELP } from '../gui/words.js'

describe('what the package says of who shares a tunnel', () => {
  it.each([['the install summary', NYM_SUMMARY], ['the page', INTRO], ['the count of open tunnels', OPEN_HELP]])('says that websites share one, and promises none its own: %s', (_where, text) => {
    expect(text).toMatch(/websites you put on (it|Nym) share one/)
    expect(text).not.toMatch(/each site|every site|one for each site/i)
  })
})
