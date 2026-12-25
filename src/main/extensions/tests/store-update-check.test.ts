import { afterEach, describe, expect, it, vi } from 'vitest'

// An update check that could not be made is reported as failed, never as "nothing newer".
vi.mock('electron', () => ({ app: {}, powerMonitor: {}, session: {} }))

const answers = vi.fn()
vi.mock('../../../../vendor/electron-chrome-web-store/src/browser/utils.js', () => ({
  fetch: async () => answers(),
  getChromeVersion: () => '140.0.0.0',
  compareVersions: (a: string, b: string) => a === b ? 0 : -1
}))
vi.mock('../../../../vendor/electron-chrome-web-store/src/browser/installer.js', () => ({ downloadExtensionFromURL: vi.fn() }))

const { updateExtensions } = await import('../../../../vendor/electron-chrome-web-store/src/browser/updater.js')

const ID = 'a'.repeat(32)
const extension = { id: ID, version: '1.0', manifest: { key: 'k', update_url: 'https://clients2.google.com/service/update2/crx' } }
const session = { extensions: { getAllExtensions: () => [extension] } } as never

async function errorOf (status: number, text: string): Promise<string | undefined> {
  answers.mockReturnValue({ ok: status === 200, status, text: async () => text })
  const results: Array<{ error: string | undefined }> = []
  await updateExtensions(session, vi.fn() as never, (result) => { results.push(result) })
  expect(results).toHaveLength(1)
  return results[0]?.error
}

const answer = (app: object): string => `)]}'\n${JSON.stringify({ response: { app: [{ appid: ID, status: 'ok', ...app }] } })}`

afterEach(() => { answers.mockReset() })

describe('an update check', () => {
  it('reports nothing wrong when the server says there is nothing newer', async () => {
    expect(await errorOf(200, answer({ updatecheck: { status: 'noupdate' } }))).toBeUndefined()
  })

  it('reports a refusal, an answer it does not know and an answer with no list', async () => {
    expect(await errorOf(503, '')).toContain('503')
    expect(await errorOf(200, '<html>')).toBeDefined()
    expect(await errorOf(200, ")]}'\n{}")).toBeDefined()
  })

  it('reports an error the server gives for one extension', async () => {
    expect(await errorOf(200, answer({ updatecheck: { status: 'error-internal' } }))).toContain('error-internal')
    expect(await errorOf(200, answer({ status: 'error-unknownApplication' }))).toContain('error-unknownApplication')
  })
})
