import { describe, expect, it } from 'vitest'
import { coverFor, displayName, MAX_LISTED_FILES, sheetProblem, sheetView } from '../setup-text.js'

describe('displayName', () => {
  it('shortens a long name and drops control characters, since the name is the app\'s own text', () => {
    expect(displayName('Wallet\u0007\n App')).toBe('Wallet App')
    expect(displayName('x'.repeat(200))).toHaveLength(80)
    expect(displayName('x'.repeat(200)).endsWith('...')).toBe(true)
    expect(displayName('   ')).toBe('this site')
  })
})

describe('coverFor', () => {
  it('says nothing is moving once a sheet explains what happened', () => {
    expect(coverFor({ kind: 'blocked', name: 'Ledger' })).toMatchObject({ title: 'Ledger was stopped', busy: false })
    expect(coverFor({ kind: 'download-failed', name: 'Ledger' })).toMatchObject({ title: 'Ledger was not opened', busy: false })
  })
})

describe('coverFor a site being opened', () => {
  it('says the site is opening, with no detail line, and keeps the bar moving', () => {
    expect(coverFor({ kind: 'opening', name: 'Notes' })).toEqual({ title: 'Opening Notes', detail: '', busy: true })
  })

  it('names a site with no name as this site', () => {
    expect(coverFor({ kind: 'opening', name: '' }).title).toBe('Opening this site')
  })
})

describe('coverFor an update', () => {
  it('names the app and both versions, and keeps moving', () => {
    expect(coverFor({ kind: 'updating', name: 'Notes', fromVersion: '1.0.0', toVersion: '1.1.0' })).toEqual({ title: 'Updating Notes', detail: 'Version 1.0.0 to 1.1.0. The site reloads when the new version is ready.', busy: true })
  })

  it('names only the new version when the one in use is not readable', () => {
    expect(coverFor({ kind: 'updating', name: 'Notes', fromVersion: undefined, toVersion: '1.1.0' }).detail).toBe('Version 1.1.0. The site reloads when the new version is ready.')
  })

  it('calls the same version number a new build', () => {
    expect(coverFor({ kind: 'updating', name: 'Notes', fromVersion: '1.1.0', toVersion: '1.1.0' }).detail).toBe('A new build of version 1.1.0. The site reloads when the new version is ready.')
  })

  it('never calls two versions that only look alike once cut a new build', () => {
    const long = '1'.repeat(60)
    expect(coverFor({ kind: 'updating', name: 'Notes', fromVersion: `${long}.1`, toVersion: `${long}.2` }).detail).toMatch(/^Version /)
  })

  it('cuts a name and versions the manifest made too long, and drops control characters', () => {
    const text = coverFor({ kind: 'updating', name: 'N'.repeat(500), fromVersion: '1\u0000.0', toVersion: 'v'.repeat(500) })
    expect(text.title.length).toBeLessThanOrEqual(160)
    expect(text.detail.length).toBeLessThanOrEqual(300)
    expect(text.detail).toContain('Version 1.0 to ')
  })
})

describe('sheetView', () => {
  const blocked = { kind: 'blocked' as const, name: 'Ledger', differing: ['/app.js', '/index.html'], differingCount: 2, rootMatches: true }

  it('is a security warning for files that differ, naming them, with no way to try again', () => {
    const view = sheetView(blocked, 'ipfs://abc/', 'token-1')
    expect(view).toMatchObject({ token: 'token-1', kind: 'blocked', canRetry: false, files: ['/app.js', '/index.html'], address: 'ipfs://abc/' })
    expect(view.title).toMatch(/security warning/i)
    expect(view.body).toMatch(/Ledger/)
    expect(view.body).toMatch(/stopped/)
    expect(view.body).toMatch(/permission it held has been removed/)
    expect(coverFor({ kind: 'blocked', name: 'Ledger' })).toMatchObject({ title: 'Ledger was stopped', busy: false })
  })

  it('counts the files it does not list', () => {
    const many = { ...blocked, differing: Array.from({ length: 20 }, (_, i) => `/f${String(i)}.js`), differingCount: 31 }
    const view = sheetView(many, 'ipfs://abc/', 't')
    expect(view.files).toHaveLength(MAX_LISTED_FILES)
    expect(view.more).toBe(`and ${String(31 - MAX_LISTED_FILES)} more`)
  })

  it('names an invalid bundle by its reason, and lists no files', () => {
    const view = sheetView({ kind: 'blocked', name: 'Ledger', differing: [], differingCount: 0, rootMatches: true, invalid: 'asset fetch failed: HTTP 404 (/app.js)' }, 'a', 't')
    expect(view).toMatchObject({ files: [], canRetry: false, note: 'asset fetch failed: HTTP 404 (/app.js)' })
    expect(view.title).toMatch(/could not be verified/)
  })

  it('says the declared tree contradicts itself only when no file differs', () => {
    expect(sheetView({ ...blocked, rootMatches: false }, 'a', 't').body).not.toMatch(/contradict/i)
    const view = sheetView({ ...blocked, differing: [], differingCount: 0, rootMatches: false }, 'a', 't')
    expect(view.files).toEqual([])
    expect(view.body).toMatch(/contradict/i)
  })

  it('is a retry sheet for a download that failed, and says the permissions are kept', () => {
    const view = sheetView({ kind: 'download-failed', name: 'Ledger', reason: 'gateway answered 502' }, 'ipfs://abc/', 't')
    expect(view).toMatchObject({ kind: 'download-failed', canRetry: true, title: "Couldn't check Ledger" })
    expect(view.body).toMatch(/answer is kept/)
  })

  it('cuts the failure reason and the address to fit', () => {
    const view = sheetView({ kind: 'download-failed', name: 'L', reason: 'r'.repeat(900) }, 'a'.repeat(900), 't')
    expect(view.note.length).toBeLessThanOrEqual(160)
    expect(sheetView({ kind: 'download-failed', name: 'L', reason: 'asset app.js fetch failed: HTTP 502 (https://abc.ipfs.orivon/app.js)' }, 'a', 't').note).toBe('asset app.js fetch failed: HTTP 502')
    expect(view.address.length).toBeLessThanOrEqual(200)
  })
})

describe('sheetProblem', () => {
  const blocked = { kind: 'blocked' as const, name: 'Ledger', differing: ['/app.js', '/index.html'], differingCount: 2, rootMatches: true }
  const site = 'https://ledger.example'

  it('notes files that differ, by the sheet\'s title, with the origin and the files in the log detail only', () => {
    const problem = sheetProblem(blocked, site)
    expect(problem).toMatchObject({ area: 'app-setup', code: 'files-differ', detail: 'https://ledger.example 2 differing: /app.js, /index.html' })
    expect(problem.summary).toMatch(/^Security warning: this site's files do not match: this site was stopped\. Its files are not the ones/)
  })

  it('tells a tree that contradicts its own files from files that differ, and files that could not be verified from both', () => {
    expect(sheetProblem({ ...blocked, differing: [], differingCount: 0, rootMatches: false }, site)).toMatchObject({ code: 'tree-contradicts', summary: expect.stringContaining('contradicts its own files') as string })
    const invalid = sheetProblem({ ...blocked, differing: [], differingCount: 0, invalid: 'asset fetch failed: HTTP 404 (/app.js)' }, site)
    expect(invalid).toMatchObject({ area: 'app-setup', summary: 'Security warning: this site\'s files could not be verified', code: 'files-unverified' })
    expect(invalid.detail).toBe('https://ledger.example asset fetch failed: HTTP 404 (/app.js)')
  })

  it('notes a download that failed without the app\'s name, which the title carries', () => {
    const problem = sheetProblem({ kind: 'download-failed', name: 'Ledger', reason: 'gateway answered 502' }, site)
    expect(problem).toMatchObject({ area: 'app-setup', code: 'download-failed', detail: 'https://ledger.example gateway answered 502' })
    expect(problem.summary).toMatch(/^Couldn't check this site: /)
  })

  it('keeps the address a failure asked out of the log detail, which names the site alone', () => {
    const failed = sheetProblem({ kind: 'download-failed', name: 'Ledger', reason: 'gateway answered 502 (https://gw.example/ipfs/bafy/app.js?t=1)' }, site)
    expect(failed.detail).toBe('https://ledger.example gateway answered 502')
    const invalid = sheetProblem({ ...blocked, differing: [], differingCount: 0, invalid: 'asset fetch failed: HTTP 404 (https://gw.example/ipfs/bafy/app.js)' }, site)
    expect(invalid.detail).toBe('https://ledger.example asset fetch failed: HTTP 404')
  })

  it('names no app and no address in the summary, whatever the app calls itself', () => {
    for (const sheet of [blocked, { ...blocked, differing: [], differingCount: 0, invalid: 'x' }, { kind: 'download-failed' as const, name: 'Ledger', reason: 'r' }]) {
      const { summary } = sheetProblem({ ...sheet, name: 'Ledger https://ledger.example' }, site)
      expect(summary, summary).not.toMatch(/Ledger|ledger|https?:/)
    }
  })
})
