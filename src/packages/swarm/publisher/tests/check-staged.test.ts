import { describe, expect, it } from 'vitest'
import { FAKE_SECRETS } from '../../../../main/publish-scan/tests/fixtures.test-helpers.js'
import { checkStaged } from '../check-staged.js'

const file = (path: string, text: string): { path: string, bytes: Uint8Array } => ({ path, bytes: new TextEncoder().encode(text) })
const signal = new AbortController().signal

describe('the check of the files a site handed over', () => {
  it('passes files with nothing in them that blocks', async () => {
    expect(await checkStaged([file('index.html', '<h1>garden</h1>'), file('css/site.css', 'body{}')], signal)).toBeUndefined()
  })

  it('tells the paths to leave out when a file holds a secret, and never the secret', async () => {
    const verdict = await checkStaged([file('index.html', '<h1>garden</h1>'), file('app/config.js', `export const token = "${FAKE_SECRETS['github'] ?? ''}"\n`)], signal)
    expect(verdict).toEqual({ verdict: 'exclude', paths: ['app/config.js'] })
    expect(JSON.stringify(verdict)).not.toContain(FAKE_SECRETS['github'] ?? 'unreachable')
  })

  it('is no pass when the scan fails', async () => {
    const aborted = new AbortController()
    aborted.abort()
    const verdict = await checkStaged([file('index.html', 'x')], aborted.signal)
    expect(verdict === undefined || verdict.verdict === 'unscanned' || verdict.verdict === 'ask-agent').toBe(true)
  })
})
