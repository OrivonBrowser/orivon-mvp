import { describe, expect, it } from 'vitest'
import type { RevocationSubject } from '../../../integrations/revocations.js'
import { carrierOf, revocationOfExtension, turnOffRevokedExtensions } from '../revoked-extensions.js'
import type { InstalledExtension } from '../registry.js'

const HASH = 'ab'.repeat(32)
const ORIGIN = 'https://site.example'

const extension = (id: string, source: InstalledExtension['source'], enabled = true): InstalledExtension => ({
  id,
  name: id,
  version: '1.0.0',
  enabled,
  installedAt: 1,
  updatedAt: 1,
  source,
  updater: { kind: 'none', reason: 'test' },
  path: `/userData/extensions/${id}/1.0.0`,
  stripped: { permissions: [], optionalPermissions: [], declarativeNetRequest: undefined }
})

const carried = (id: string, hash = HASH, enabled = true): InstalledExtension => extension(id, { kind: 'site', origin: ORIGIN, declarationId: 'blocker', crxPath: 'blocker.crx', hash }, enabled)
const FILE = extension('file-one', { kind: 'file', fileName: 'one.zip' })

/** A list that names the file `HASH` and nothing else, and the subjects it was asked about. */
function listing (): { readonly reasonFor: (subject: RevocationSubject) => string | undefined, readonly asked: RevocationSubject[] } {
  const asked: RevocationSubject[] = []
  return { asked, reasonFor: (subject) => { asked.push(subject); return subject.hashes.includes(HASH) ? 'It reads every page.' : undefined } }
}

describe('what the revocation list can name of an installed extension', () => {
  it('is the site and the file of a copy a site carries, and nothing of any other', () => {
    expect(carrierOf(carried('a').source)).toEqual({ origin: ORIGIN, hash: HASH })
    expect(carrierOf(FILE.source)).toBeUndefined()
    expect(carrierOf({ kind: 'store', storeId: 'x' })).toBeUndefined()
    expect(carrierOf({ kind: 'unpacked', from: '/x' })).toBeUndefined()
  })

  it('answers the reason for a copy the list names by its file or by its site, and undefined for the rest', () => {
    const { reasonFor, asked } = listing()
    expect(revocationOfExtension(reasonFor, carried('a'))).toBe('It reads every page.')
    expect(revocationOfExtension(reasonFor, carried('b', 'cd'.repeat(32)))).toBeUndefined()
    expect(revocationOfExtension(reasonFor, FILE)).toBeUndefined()
    expect(asked).toEqual([{ origin: ORIGIN, hashes: [HASH], codes: [] }, { origin: ORIGIN, hashes: ['cd'.repeat(32)], codes: [] }])
    const bySite = (subject: RevocationSubject): string | undefined => subject.origin === ORIGIN ? 'A fake site.' : undefined
    expect(revocationOfExtension(bySite, carried('c', 'cd'.repeat(32)))).toBe('A fake site.')
  })
})

describe('turning off the extensions the list names', () => {
  function run (installed: readonly InstalledExtension[], fail: readonly string[] = []) {
    const off: string[] = []
    const logged: string[] = []
    const done = turnOffRevokedExtensions({
      list: () => installed,
      reasonFor: listing().reasonFor,
      turnOff: async (id) => { if (fail.includes(id)) throw new Error('disk gone'); off.push(id) },
      log: (line) => { logged.push(line) }
    })
    return { off, logged, done }
  }

  it('switches off each enabled copy the list names, and leaves the rest running', async () => {
    const { off, done } = run([carried('named'), carried('other', 'cd'.repeat(32)), FILE])
    expect(await done).toEqual(['named'])
    expect(off).toEqual(['named'])
  })

  it('leaves alone a copy that is off already, so it is not switched twice', async () => {
    const { off, done } = run([carried('named', HASH, false)])
    expect(await done).toEqual([])
    expect(off).toEqual([])
  })

  it('says in the log which extension was turned off and why', async () => {
    const { logged, done } = run([carried('named')])
    await done
    expect(logged).toEqual(['[extensions] named was turned off by Orivon: It reads every page.'])
  })

  it('goes on with the others when one cannot be switched off, and never throws', async () => {
    const { off, logged, done } = run([carried('first'), carried('second')], ['first'])
    expect(await done).toEqual(['second'])
    expect(off).toEqual(['second'])
    expect(logged.some((line) => line.includes('first') && line.includes('disk gone'))).toBe(true)
  })
})
