import { describe, expect, it } from 'vitest'
import { addressHostName, checkReach, MAX_ADDRESS_LENGTH, writtenAddressRefusal } from '../address-fence.js'

const refusal = (text: string, ports: readonly string[] = ['443']): string | undefined => writtenAddressRefusal(new URL(text), ports)

describe('an address as written', () => {
  it('says nothing of the scheme, of a name on the integration path or of a found domain: those are the reader\'s own rules', () => {
    expect(refusal('http://example.com/', ['80'])).toBeUndefined()
    expect(refusal('https://example.com/')).toBeUndefined()
    expect(refusal('https://vitalik.eth/')).toBeUndefined()
    expect(refusal('https://abc.ipfs.orivon/')).toBeUndefined()
  })

  it('refuses a user name or a password', () => {
    expect(refusal('https://user@example.com/')).toBe('credentials')
    expect(refusal('https://user:secret@example.com/')).toBe('credentials')
    expect(refusal('https://:secret@example.com/')).toBe('credentials')
    expect(refusal('http://user@example.com/', ['80'])).toBe('credentials')
  })

  it('refuses an address longer than a read takes, and counts the fragment out because it is never sent', () => {
    expect(refusal(`https://example.com/${'a'.repeat(MAX_ADDRESS_LENGTH)}`)).toBe('bad-address')
    expect(refusal(`https://example.com/${'a'.repeat(MAX_ADDRESS_LENGTH - 21)}`)).toBeUndefined()
    expect(refusal(`https://example.com/${'a'.repeat(MAX_ADDRESS_LENGTH - 21)}#${'b'.repeat(500)}`)).toBeUndefined()
  })

  it('refuses a port that is not one the caller names, and takes a port it names', () => {
    expect(refusal('https://example.com:8443/')).toBe('port')
    expect(refusal('https://example.com:443/')).toBeUndefined()
    expect(refusal('https://example.com:8443/', ['443', '8443'])).toBeUndefined()
    expect(refusal('http://example.com:8080/', ['80'])).toBe('port')
    expect(refusal('https://example.com:8443/', [])).toBe('port')
  })

  it('refuses this computer by name, in every spelling the browser would send to it', () => {
    for (const text of ['https://localhost/', 'https://LOCALHOST/', 'https://localhost./', 'https://app.localhost/', 'https://a.b.localhost:443/', 'http://localhost/']) {
      expect(refusal(text, ['443', '80']), text).toBe('not-public')
    }
  })

  it('refuses a loopback, private, link-local or reserved literal, and one with a zone id, in every spelling', () => {
    const literals = ['127.0.0.1', '127.1', '2130706433', '0x7f.0.0.1', '10.0.0.1', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '224.0.0.1', '[::1]', '[::]', '[::ffff:127.0.0.1]', '[fe80::1]', '[fd12:3456::1]', '[ff02::1]']
    for (const literal of literals) expect(refusal(`https://${literal}/`), literal).toBe('not-public')
    expect(refusal('http://192.168.1.1/', ['80'])).toBe('not-public')
  })

  it('accepts a public literal', () => {
    expect(refusal('https://93.184.216.34/')).toBeUndefined()
    expect(refusal('https://[2606:2800:220:1:248:1893:25c8:1946]/')).toBeUndefined()
    expect(refusal('https://[::ffff:8.8.8.8]/')).toBeUndefined()
  })

  it('names the host the way the fence does: no brackets, no trailing dot', () => {
    expect(addressHostName(new URL('https://[2606:2800:220:1:248:1893:25c8:1946]:443/'))).toBe('2606:2800:220:1:248:1893:25c8:1946')
    expect(addressHostName(new URL('https://Example.com./'))).toBe('example.com')
  })
})

describe('a name by what it leads to', () => {
  const url = new URL('https://pages.example/')
  const host = (answer: readonly string[] | Error, farEnd = false) => ({
    farEnd,
    resolveHost: async (): Promise<readonly string[]> => {
      if (answer instanceof Error) throw answer
      return answer
    }
  })

  it('passes a name that resolves to public addresses only', async () => {
    expect(await checkReach(url, host(['93.184.216.34', '2606:2800:220:1:248:1893:25c8:1946']), ['443'])).toEqual({ ok: true })
  })

  it('refuses a name when any answer is not public, whichever order they come in', async () => {
    for (const answers of [['10.0.0.5'], ['93.184.216.34', '10.0.0.5'], ['127.0.0.1', '93.184.216.34'], ['::1'], ['::ffff:192.168.1.1'], ['169.254.169.254'], ['fd00::1']]) {
      expect(await checkReach(url, host(answers), ['443']), answers.join()).toEqual({ ok: false, refusal: 'inside' })
    }
  })

  it('refuses a name that resolves to nothing, and tells it apart from a lookup that failed only in the record', async () => {
    expect(await checkReach(url, host([]), ['443'])).toEqual({ ok: false, refusal: 'inside' })
    expect(await checkReach(url, host(new Error('ENOTFOUND')), ['443'])).toEqual({ ok: false, refusal: 'unresolved' })
  })

  it('looks nothing up when the tunnel resolves the name at its far end, and still refuses a name that only means something on a local network', async () => {
    let asked = 0
    const far = { farEnd: true, resolveHost: async (): Promise<readonly string[]> => { asked += 1; return ['10.0.0.5'] } }
    expect(await checkReach(url, far, ['443'])).toEqual({ ok: true })
    expect(asked).toBe(0)
    expect(await checkReach(new URL('https://printer.local/'), far, ['443'])).toEqual({ ok: false, refusal: 'inside' })
    expect(await checkReach(new URL('https://router/'), far, ['443'])).toEqual({ ok: false, refusal: 'inside' })
  })

  it('judges an http address as an https one is judged when the caller says it is read over http, and refuses it otherwise', async () => {
    const plain = new URL('http://pages.example/')
    expect(await checkReach(plain, host(['93.184.216.34']), ['80'])).toEqual({ ok: false, refusal: 'inside' })
    expect(await checkReach(plain, host(['93.184.216.34']), ['80'], 'http')).toEqual({ ok: true })
    expect(await checkReach(plain, host(['10.0.0.5']), ['80'], 'http')).toEqual({ ok: false, refusal: 'inside' })
    expect(await checkReach(plain, host(new Error('ENOTFOUND')), ['80'], 'http')).toEqual({ ok: false, refusal: 'unresolved' })
    expect(await checkReach(new URL('http://pages.example:8080/'), host(['93.184.216.34']), ['80'], 'http')).toEqual({ ok: false, refusal: 'inside' })
    expect(await checkReach(new URL('https://pages.example/'), host(['93.184.216.34']), ['443'], 'http')).toEqual({ ok: false, refusal: 'inside' })
  })

  it('refuses a port the caller did not name, and judges the port the name asks for against the ports given', async () => {
    expect(await checkReach(new URL('https://pages.example:8443/'), host(['93.184.216.34']), ['443'])).toEqual({ ok: false, refusal: 'inside' })
    expect(await checkReach(new URL('https://pages.example:8443/'), host(['93.184.216.34']), ['443', '8443'])).toEqual({ ok: true })
  })

  it('ends at the abort of a signal it is given while a lookup never answers, as unresolved, and asks no lookup when the signal has fired', async () => {
    const never = { resolveHost: async () => await new Promise<never>(() => {}) }
    const controller = new AbortController()
    const checking = checkReach(new URL('https://slow.example/'), never, ['443'], 'https', controller.signal)
    controller.abort()
    expect(await Promise.race([checking, new Promise((resolve) => { setTimeout(() => { resolve('still waiting for the lookup') }, 500) })])).toEqual({ ok: false, refusal: 'unresolved' })
    let asked = 0
    const counting = { resolveHost: async () => { asked += 1; return ['93.184.216.34'] } }
    expect(await checkReach(new URL('https://slow.example/'), counting, ['443'], 'https', controller.signal)).toEqual({ ok: false, refusal: 'unresolved' })
    expect(asked).toBe(0)
    expect(await checkReach(new URL('https://slow.example/'), counting, ['443'], 'https', new AbortController().signal)).toEqual({ ok: true })
  })
})
