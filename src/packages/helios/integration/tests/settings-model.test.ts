import { describe, expect, it } from 'vitest'
import { CARRIED_WORDS, NOT_CARRIED_WORDS, TUNNEL_WORDS, WAITING_WORDS, carryLines, submitted } from '../settings-model.js'
import { HELD_WORDS } from '../held.js'
import { ORIVON_SERVERS } from '../servers.js'
import { HELIOS_ABOUT_PAGE } from '../pages.js'
import { HELIOS_GUI_SCRIPT_PATH } from '../declaration.js'

describe('what the package\'s page says of the carry', () => {
  it('says nothing when nothing was carried and nothing waits', () => {
    expect(carryLines(undefined, ORIVON_SERVERS)).toEqual([])
  })

  it('says the servers were carried, and names each one that was not by its masked address, with the reason', () => {
    expect(carryLines({ state: 'carried', skipped: [] }, ORIVON_SERVERS)).toEqual([CARRIED_WORDS])
    const lines = carryLines({ state: 'carried', skipped: ['http://192.168.1.20:8545/••••'] }, ORIVON_SERVERS)
    expect(lines).toEqual([CARRIED_WORDS, `${NOT_CARRIED_WORDS} (http://192.168.1.20:8545/••••)`])
    expect(NOT_CARRIED_WORDS).toBe('A server on your home network was not carried over: Helios reaches servers on the internet and on this computer only.')
  })

  it('says that Helios waits while a field of the person\'s has no address to ask', () => {
    expect(carryLines({ state: 'carried', skipped: [] }, { ...ORIVON_SERVERS, choice: 'custom', pending: ['beacon'] })).toEqual([CARRIED_WORDS, WAITING_WORDS, TUNNEL_WORDS])
  })
})

describe('what the package\'s page says of a site that runs on its own tunnel', () => {
  const own = { ...ORIVON_SERVERS, choice: 'custom' as const }

  it('says, while the person has servers of their own, that such a site reads Ethereum and Gnosis Chain through Orivon\'s servers, through its tunnel', () => {
    for (const settings of [{ ...own, rpcs: 'https://a.example.com' }, { ...own, beacon: 'https://b.example.com' }, { ...own, rpcs: ' \n https://a.example.com\n', beacon: 'https://b.example.com' }, { ...own, pending: ['execution' as const] }]) {
      expect(carryLines(undefined, settings)).toContain(TUNNEL_WORDS)
    }
    expect(TUNNEL_WORDS).toBe("Your servers are not used for a site that runs on its own tunnel: it reads Ethereum and Gnosis Chain through Orivon's servers, through that tunnel.")
  })

  it('says it for servers of their own on Gnosis Chain alone, once', () => {
    expect(carryLines(undefined, ORIVON_SERVERS, { ...own, rpcs: 'https://a.example.com' })).toEqual([TUNNEL_WORDS])
    expect(carryLines(undefined, { ...own, rpcs: 'https://a.example.com' }, { ...own, rpcs: 'https://b.example.com' })).toEqual([TUNNEL_WORDS])
    expect(carryLines(undefined, ORIVON_SERVERS, { ...own, rpcs: ' ', beacon: '' })).toEqual([])
  })

  it('says nothing of it while the servers asked are Orivon\'s, or a choice of the person\'s fills no field', () => {
    expect(carryLines(undefined, ORIVON_SERVERS)).toEqual([])
    expect(carryLines(undefined, { ...ORIVON_SERVERS, rpcs: 'https://a.example.com' })).toEqual([])
    expect(carryLines(undefined, own)).toEqual([])
    expect(carryLines(undefined, { ...own, rpcs: '  \n ', beacon: ' ' })).toEqual([])
  })

  it('is said beside what the carry said, last', () => {
    expect(carryLines({ state: 'carried', skipped: [] }, { ...own, rpcs: 'https://a.example.com' })).toEqual([CARRIED_WORDS, TUNNEL_WORDS])
  })
})

describe('what the page says of a choice the browser holds', () => {
  it('says so first, once, whichever chains are held, and nothing while none is', () => {
    expect(carryLines(undefined, ORIVON_SERVERS, ORIVON_SERVERS, new Set(['gnosis']))).toEqual([HELD_WORDS])
    expect(carryLines({ state: 'carried', skipped: [] }, ORIVON_SERVERS, ORIVON_SERVERS, new Set(['ethereum', 'gnosis']))).toEqual([HELD_WORDS, CARRIED_WORDS])
    expect(carryLines(undefined, ORIVON_SERVERS, ORIVON_SERVERS, new Set())).toEqual([])
  })

  it('saves nothing for a held chain, whatever the form says, not even Orivon\'s servers', () => {
    expect(submitted({ choice: 'custom', rpcs: 'https://a.example.com', beacon: '' }, true)).toEqual({ ok: false, problem: HELD_WORDS })
    expect(submitted({ choice: 'orivon', rpcs: '', beacon: '' }, true)).toEqual({ ok: false, problem: HELD_WORDS })
    expect(submitted({ choice: 'custom', rpcs: 'https://a.example.com', beacon: '' }, false)).toMatchObject({ ok: true })
  })
})

describe('what saving the form does', () => {
  it('saves Orivon\'s servers without looking at the fields, and clears what waited', () => {
    expect(submitted({ choice: 'orivon', rpcs: 'nonsense', beacon: '' })).toEqual({ ok: true, settings: { choice: 'orivon', rpcs: 'nonsense', beacon: '', pending: [] } })
  })

  it('saves the person\'s servers trimmed, with nothing left waiting', () => {
    expect(submitted({ choice: 'custom', rpcs: ' https://a.example.com \n', beacon: ' https://b.example.com ' })).toEqual({ ok: true, settings: { choice: 'custom', rpcs: 'https://a.example.com', beacon: 'https://b.example.com', pending: [] } })
  })

  it('refuses a list that cannot be asked, with the check\'s own sentence', () => {
    const result = submitted({ choice: 'custom', rpcs: 'http://192.168.1.20:8545', beacon: '' })
    expect(result).toMatchObject({ ok: false })
    expect((result as { problem: string }).problem).toMatch(/home network/)
  })
})

describe('the package\'s page', () => {
  it('holds the form, the carry\'s place and the one script, and the choices in the words of the settings', () => {
    for (const piece of ['id="carry"', 'id="ethereum-servers"', 'id="ethereum-rpcs"', 'id="ethereum-beacon"', 'name="ethereum-choice" value="custom"', 'id="gnosis-servers"', 'id="gnosis-rpcs"', 'id="gnosis-beacon"', 'name="gnosis-choice" value="custom"', 'Orivon\'s Gnosis Chain servers', "Orivon's servers", 'Your own servers', 'Up to four addresses', 'Optional. Helios starts from a recent checkpoint']) expect(HELIOS_ABOUT_PAGE).toContain(piece)
    expect(HELIOS_ABOUT_PAGE).toContain(`<script src="${HELIOS_GUI_SCRIPT_PATH}"></script>`)
    expect(HELIOS_ABOUT_PAGE).not.toMatch(/<script>/)
  })
})
