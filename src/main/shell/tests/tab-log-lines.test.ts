import { describe, expect, it } from 'vitest'
import { loadFailureLine, originOnly, responsiveLine, unresponsiveLine } from '../tab-log-lines.js'

describe('originOnly', () => {
  it('keeps the scheme, host and port, and nothing after them', () => {
    expect(originOnly('https://example.org/inbox/42?token=s3cret#access_token=also')).toBe('https://example.org')
    expect(originOnly('http://localhost:5173/a/b')).toBe('http://localhost:5173')
    expect(originOnly('https://user:pass@example.org:8443/x')).toBe('https://example.org:8443')
  })

  it('reduces an address with no standard origin to its scheme, and its host when it has one', () => {
    expect(originOnly('orivon://settings/privacy?x=1')).toBe('orivon://settings')
    expect(originOnly('file:///home/jane/secret/notes.txt')).toBe('file:')
    expect(originOnly('data:text/html,<p>hi</p>')).toBe('data:')
    expect(originOnly('about:blank')).toBe('about:')
    expect(originOnly('blob:https://example.org/3f1b')).toBe('https://example.org')
  })

  it('says so for an empty or unreadable address, without echoing it', () => {
    expect(originOnly('')).toBe('(no address)')
    expect(originOnly('not a url?token=s3cret')).toBe('(unreadable address)')
  })
})

describe('loadFailureLine', () => {
  it('names the error, its number and the origin, never the path or query', () => {
    const line = loadFailureLine(-105, 'ERR_NAME_NOT_RESOLVED', 'https://down.example/private/page?q=medical#frag')
    expect(line).toBe('[orivon][load] ERR_NAME_NOT_RESOLVED (-105) for https://down.example')
  })

  it('does not echo a description that is not one of Chromium\'s error names', () => {
    expect(loadFailureLine(-2, 'something /home/jane/x went wrong', 'https://a.example/')).toBe('[orivon][load] load error (-2) for https://a.example')
  })
})

describe('the responsiveness lines', () => {
  it('name the origin only', () => {
    expect(unresponsiveLine('https://slow.example/path?q=1')).toBe('[orivon][tab] the page on https://slow.example stopped responding')
    expect(responsiveLine('https://slow.example/path?q=1', 8250)).toBe('[orivon][tab] the page on https://slow.example responded again after 8.3 s')
  })

  it('leaves the duration out when it is not known', () => {
    expect(responsiveLine('https://slow.example/', undefined)).toBe('[orivon][tab] the page on https://slow.example responded again')
  })
})
