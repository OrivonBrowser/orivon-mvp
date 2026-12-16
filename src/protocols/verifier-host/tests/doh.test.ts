import { afterEach, describe, expect, it } from 'vitest'
import { dohTxtResolver, txtStrings } from '../doh.js'
import { routeFound, routeNothing } from '../../tests/name-router.test-helpers.js'

afterEach(() => { routeNothing() })

const signal = new AbortController().signal
const answer = (body: unknown): Response => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/dns-json' } })

describe('txtStrings', () => {
  it('reads quoted strings, several to a record, with escapes', () => {
    expect(txtStrings('"dnslink=/ipfs/" "bafy"')).toEqual(['dnslink=/ipfs/', 'bafy'])
    expect(txtStrings('"a \\"b\\""')).toEqual(['a "b"'])
  })

  it('reads bare text as one string', () => {
    expect(txtStrings('dnslink=/ipfs/bafy')).toEqual(['dnslink=/ipfs/bafy'])
  })
})

describe('dohTxtResolver', () => {
  it('asks for the TXT records of the name, and returns each as its strings', async () => {
    const asked: string[] = []
    const resolve = dohTxtResolver(['https://dns.example/dns-query'], async (url) => {
      asked.push(url)
      return answer({ Status: 0, Answer: [{ type: 5, data: 'cname.example.' }, { type: 16, data: '"dnslink=/ipfs/bafy"' }] })
    })
    expect(await resolve('_dnslink.app.example', signal)).toEqual([['dnslink=/ipfs/bafy']])
    expect(asked[0]).toBe('https://dns.example/dns-query?name=_dnslink.app.example&type=TXT')
  })

  it('returns nothing for a name that does not exist', async () => {
    expect(await dohTxtResolver(['https://dns.example/q'], async () => answer({ Status: 3 }))('_dnslink.x.example', signal)).toEqual([])
  })

  it('falls through to the next resolver, and fails naming every one', async () => {
    const second = dohTxtResolver(['https://a.example/q', 'https://b.example/q'], async (url) => url.startsWith('https://a.') ? new Response('', { status: 500 }) : answer({ Status: 0, Answer: [{ type: 16, data: 'dnslink=/ipfs/x' }] }))
    expect(await second('_dnslink.x.example', signal)).toEqual([['dnslink=/ipfs/x']])
    const none = dohTxtResolver(['https://a.example/q'], async () => answer({ Status: 2 }))
    await expect(none('_dnslink.x.example', signal)).rejects.toThrow(/DNS status 2/)
  })
})

describe('a name under a domain found for a proxy', () => {
  const never = async (): Promise<Response> => { throw new Error('no resolver is asked about a found name') }

  it('is refused by the TXT lookup before any resolver is asked, in every spelling, and the lookup says which domains it refuses', async () => {
    routeFound('tunnelled')
    const resolve = dohTxtResolver(['https://dns.example/q'], never)
    for (const name of ['_dnslink.shop.tunnelled', 'shop.TUNNELLED', 'shop.tunnelled.']) await expect(resolve(name, signal), name).rejects.toThrow(/under \.tunnelled, a domain found for a proxy/)
    expect(resolve.refuses?.('shop.tunnelled')).toBe(true)
    expect(resolve.refuses?.('shop.example')).toBe(false)
  })

  it('is looked up like any name while this process was told of no found domain, and every other name is looked up whatever it was told', async () => {
    const asked: string[] = []
    const fetch = async (url: string): Promise<Response> => { asked.push(new URL(url).searchParams.get('name') ?? ''); return answer({ Status: 0, Answer: [{ type: 16, data: '"v=spf1"' }] }) }
    const resolve = dohTxtResolver(['https://dns.example/q'], fetch)
    expect(await resolve('shop.tunnelled', signal)).toEqual([['v=spf1']])
    expect(resolve.refuses?.('shop.tunnelled')).toBe(false)
    routeFound('tunnelled')
    expect(await resolve('shop.example', signal)).toEqual([['v=spf1']])
    expect(asked).toEqual(['shop.tunnelled', 'shop.example'])
  })
})
