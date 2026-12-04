// What a link of a scheme may look like is the scheme's link-scheme file (`src/standards/link-schemes/`), read by one matcher that names no scheme. So the code that decides
// whether a page may hand a link on (the gate), routes it (scheme routing), keeps what the person chose for it and draws the choice may name no scheme that has a file:
// this reads every file of those folders and fails on a line that does, except the lines of the exceptions below, each held to the line it covers so the list only shrinks.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LINK_SCHEMES } from '../../standards/link-schemes/index.js'
import { ROOT, sourcesUnder } from './privilege-scan.js'

// test:changed reads src/main/sessions/ src/main/scheme-routing/ src/main/integrations/ src/renderer/pages/integrations/ src/standards/link-schemes/

const FOLDERS = ['src/main/sessions', 'src/main/scheme-routing', 'src/main/integrations', 'src/renderer/pages/integrations']

const escaped = (text: string): string => text.replace(/[.+*?^${}()|[\]\\]/g, '\\$&')
const SCHEMES = LINK_SCHEMES.map((file) => escaped(file.scheme)).join('|')
/** A scheme as a link writes it (`name:`), as a person calls its links (`name links`) or as an address holds it (`scheme=name`). */
const WRITTEN = new RegExp(`(?<![\\w-])(?:${SCHEMES}):|(?<![\\w-])(?:${SCHEMES}) links?\\b|\\bscheme=(?:${SCHEMES})\\b`, 'i')
/** A scheme's name in quotes, where the line speaks of schemes: a name in quotes elsewhere (the name of an image, a wallet) is not a scheme. */
const QUOTED = new RegExp(`['"\`](?:${SCHEMES})['"\`]`, 'i')

/** Whether `line` names a scheme that has a file. */
function namesAScheme (line: string): boolean {
  return WRITTEN.test(line) || (/scheme/i.test(line) && QUOTED.test(line))
}

/** A line of a file that may name a scheme: the file, a piece of the line that picks it out among the file's lines, and why. */
interface Exception {
  readonly path: string
  readonly line: string
  readonly why: string
}

/** The one built-in service among the schemes, the payment sheet: its row and its handler name the scheme until it is an integration's row. */
const PAYMENT_SHEET = 'the payment sheet is a built-in row of its scheme and a handler of its own'
/** The Link schemes page's rows and words: they name each scheme until they are read from the files' `about` and from the list of the files (provisional). */
const PAGE_WORDS = 'the Link schemes page still words and lists each scheme itself'

const EXCEPTIONS: readonly Exception[] = [
  { path: 'src/main/scheme-routing/builtin-handlers.ts', line: '`bitcoin:` links: the payment sheet', why: PAYMENT_SHEET },
  { path: 'src/main/integrations/builtins/link-schemes.ts', line: 'The row of `bitcoin:` links that opens the payment sheet', why: PAYMENT_SHEET },
  { path: 'src/main/integrations/builtins/link-schemes.ts', line: 'bitcoin: [{ builtIn: true, id: PAYMENT_SHEET_ID', why: PAYMENT_SHEET },
  { path: 'src/main/integrations/link-scheme-rows.ts', line: 'the payment sheet for `bitcoin:`', why: PAYMENT_SHEET },
  { path: 'src/renderer/pages/integrations/link-schemes-model.ts', line: 'the payment sheet of `bitcoin:`', why: PAYMENT_SHEET },
  { path: 'src/main/integrations/builtins/link-schemes.ts', line: 'The schemes every start gives rows', why: PAGE_WORDS },
  { path: 'src/main/integrations/builtins/link-schemes.ts', line: 'export const ROUTED_SCHEMES', why: PAGE_WORDS },
  { path: 'src/renderer/pages/integrations/link-schemes-model.ts', line: 'said with the scheme as the page writes it (`magnet:`)', why: PAGE_WORDS },
  { path: 'src/renderer/pages/integrations/link-schemes-model.ts', line: "  magnet: 'Links that start", why: PAGE_WORDS },
  { path: 'src/renderer/pages/integrations/link-schemes-model.ts', line: "  bitcoin: 'Links that ask", why: PAGE_WORDS },
  { path: 'src/renderer/pages/integrations/link-schemes-model.ts', line: "  nostr: 'Links to a Nostr", why: PAGE_WORDS },
  { path: 'src/renderer/pages/integrations/link-schemes-model.ts', line: "  mailto: 'Links that start an email.'", why: PAGE_WORDS },
  { path: 'src/renderer/pages/integrations/link-schemes-model.ts', line: 'The scheme as a person writes it: `magnet:`', why: PAGE_WORDS },
  { path: 'src/renderer/pages/integrations/registry.ts', line: 'Links such as mailto: and magnet: open', why: PAGE_WORDS },
  { path: 'src/main/scheme-routing/scheme-choices.ts', line: 'always open magnet links in this app', why: PAGE_WORDS },
  { path: 'src/renderer/pages/integrations/views/link-schemes.ts', line: '/type/link-scheme?scheme=magnet', why: PAGE_WORDS }
]

const covered = (path: string, line: string): boolean => EXCEPTIONS.some((one) => one.path === path && line.includes(one.line))

describe('no core code names a scheme that has a link-scheme file', () => {
  const files = FOLDERS.flatMap(sourcesUnder)

  it('reads the gate, scheme routing, the registry of integrations and the Link schemes page, and finds no line naming a scheme but the exceptions', () => {
    expect(files.length).toBeGreaterThan(150)
    expect(files).toEqual(expect.arrayContaining([
      'src/main/sessions/external-links.ts', 'src/main/scheme-routing/scheme-routing.ts', 'src/main/integrations/link-scheme-rows.ts', 'src/renderer/pages/integrations/link-schemes-model.ts'
    ]))
    const offending = files.flatMap((path) => readFileSync(join(ROOT, path), 'utf8').split('\n').filter((line) => namesAScheme(line) && !covered(path, line)).map((line) => `${path}: ${line.trim()}`))
    expect(offending).toEqual([])
  })

  it('keeps no exception for a line that is gone, and gives each a file that is read', () => {
    for (const one of EXCEPTIONS) {
      expect(files, one.path).toContain(one.path)
      const lines = readFileSync(join(ROOT, one.path), 'utf8').split('\n').filter((line) => line.includes(one.line) && namesAScheme(line))
      expect(lines.length, `${one.path}: ${one.line}`).toBeGreaterThan(0)
    }
  })

  it('finds a line that writes a scheme as a link does, calls its links by it, puts it in an address or names it in quotes among schemes', () => {
    expect(namesAScheme('// a link such as magnet:?xt=urn:btih:abc')).toBe(true)
    expect(namesAScheme('const word = { nostr: 1 }')).toBe(true)
    expect(namesAScheme('// the page asks about mailto links first')).toBe(true)
    expect(namesAScheme('const to = `/type/link-scheme?scheme=bitcoin`')).toBe(true)
    expect(namesAScheme("if (scheme === 'magnet') return false")).toBe(true)
    expect(namesAScheme("const ROUTED_SCHEMES = ['mailto']")).toBe(true)
  })

  it('leaves a wallet, a chain, an image and a package that share the name of a scheme', () => {
    expect(namesAScheme("BTC: 'Bitcoin wallet',")).toBe(false)
    expect(namesAScheme("'builtin:orivon-bitcoin': 'bitcoin',")).toBe(false)
    expect(namesAScheme("'bitcoin-onchain': 'Bitcoin on-chain',")).toBe(false)
    expect(namesAScheme("import { createNostrCrypto } from '../../wallet/nostr/nostr-crypto.js'")).toBe(false)
    expect(namesAScheme("'builtin:no-source-magnet': 'bittorrent'")).toBe(false)
  })
})
