import { describe, expect, it } from 'vitest'
import { formatArgs } from '../log-ring.js'
import { redactDeep, redactHome } from '../redact.js'

describe('redactHome', () => {
  it('turns the home directory into ~ wherever a path starts with it', () => {
    expect(redactHome('at /home/ann/git/orivon/src/main/index.ts:12', '/home/ann')).toBe('at ~/git/orivon/src/main/index.ts:12')
    expect(redactHome('open /home/ann and /home/ann/x', '/home/ann')).toBe('open ~ and ~/x')
  })

  it('leaves a longer name that only begins the same way', () => {
    expect(redactHome('/home/anna/x /home/ann-b/y /home/ann.old/z', '/home/ann')).toBe('/home/anna/x /home/ann-b/y /home/ann.old/z')
  })

  it('takes out a whole home folder that the three dots of a cut follow, and leaves a name that a dot continues', () => {
    expect(redactHome('read /home/ann... and', '/home/ann')).toBe('read ~... and')
    expect(redactHome('read /home/ann/x/...', '/home/ann')).toBe('read ~/x/...')
    expect(redactHome('/home/ann.old /home/ann..old /home/ann.', '/home/ann')).toBe('/home/ann.old /home/ann..old /home/ann.')
  })

  it('reads a Windows path with either slash, and ignores case when told to', () => {
    expect(redactHome('C:\\Users\\Ann\\AppData and C:/Users/Ann/x', 'C:\\Users\\Ann')).toBe('~\\AppData and ~/x')
    expect(redactHome('c:\\users\\ann\\x', 'C:\\Users\\Ann', true)).toBe('~\\x')
  })

  it('also reads a home that a file address spells with percent escapes', () => {
    expect(redactHome('file:///home/jos%C3%A9/x', '/home/josé')).toBe('file://~/x')
    expect(redactHome('file:///C:/Users/Ann%20Smith/x.html', 'C:\\Users\\Ann Smith')).toBe('file:///~/x.html')
    expect(redactHome('file:///c:/users/ann%20smith/x.html', 'C:\\Users\\Ann Smith', true)).toBe('file:///~/x.html')
    expect(redactHome('file:///home/jos%C3%A9x/x', '/home/josé')).toBe('file:///home/jos%C3%A9x/x')
  })

  it('does nothing for a home that is empty or the root, which would otherwise rewrite every path', () => {
    expect(redactHome('/etc/passwd', '/')).toBe('/etc/passwd')
    expect(redactHome('/etc/passwd', '')).toBe('/etc/passwd')
  })

  it('treats the characters of a path literally', () => {
    expect(redactHome('/home/a.b+c/x', '/home/a.b+c')).toBe('~/x')
    expect(redactHome('/home/aXb+c/x', '/home/a.b+c')).toBe('/home/aXb+c/x')
  })
})

describe('redactDeep', () => {
  it('reaches every string in nested objects and arrays, and leaves other values', () => {
    const input = { a: '/home/ann/x', b: ['/home/ann', 3, null, { c: '/home/ann/y' }], d: true }
    expect(redactDeep(input, '/home/ann')).toEqual({ a: '~/x', b: ['~', 3, null, { c: '~/y' }], d: true })
  })
})

describe('a log line made from an error object', () => {
  it('has the home folder taken out of the printed properties, where each backslash is written twice', () => {
    const home = 'C:\\Users\\Ann'
    const error = Object.assign(new Error(`ENOENT: no such file, open '${home}\\AppData\\x'`), { path: `${home}\\AppData\\x`, dest: `${home}\\AppData\\y` })
    const line = redactHome(formatArgs(['read failed', error]), home, true)
    expect(line).not.toContain('Ann')
    expect(line).toContain('~')
  })
})
