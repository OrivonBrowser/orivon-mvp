// The row of a package's page in the file of installed rows: it is read back as the page, and a page key on a declaration that is not a dashboard of that id is not a row.
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { installedEntryOf, storedInstalled } from '../entry-codec.js'
import { ORIGIN, installed, seeded } from './support.js'

const PAGE: Integration = { type: 'dashboard', id: 'records', name: 'Records', entry: 'records.html' }

describe('the stored row of a package\'s page', () => {
  it('is read back under its page key, on', () => {
    const [row] = seeded(installed(PAGE, 'page:records'))
    const read = installedEntryOf(JSON.parse(JSON.stringify(storedInstalled(row as never))))
    expect(read).toMatchObject({ id: `${ORIGIN}#records`, type: 'dashboard', key: 'page:records', state: 'on', origin: ORIGIN })
  })

  it('is no row under another declaration\'s id or on a declaration that is not a dashboard, and an idle one is no page row', () => {
    const [row] = seeded(installed(PAGE, 'page:records'))
    const stored = JSON.parse(JSON.stringify(storedInstalled(row as never))) as Record<string, unknown>
    expect(installedEntryOf({ ...stored, key: 'page:home' })).toBeNull()
    expect(installedEntryOf({ ...stored, state: 'idle' })).toBeNull()
    const [crypto] = seeded(installed({ type: 'crypto', id: 'records', name: 'R', codes: ['XMR_0_1'] }, 'XMR_0_1'))
    const storedCrypto = JSON.parse(JSON.stringify(storedInstalled(crypto as never))) as Record<string, unknown>
    expect(installedEntryOf({ ...storedCrypto, key: 'page:records' })).toBeNull()
  })
})
