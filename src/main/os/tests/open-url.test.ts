import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'
import { claimIpfsAndSwarm, releaseSchemes } from '../../../protocols/tests/package-schemes.test-helpers.js'
import { ADDRESSES } from '../../../protocols/address.js'
import { handleOpenUrl } from '../open-url.js'

// A link to a `.eth` name is read only while a name resolver of `.eth` is on the integration path, and one to an `ipns://` address while the IPFS package's claim is in the address table.
beforeEach(() => { routeDomains('eth'); claimIpfsAndSwarm() })
afterEach(() => { routeNothing(); releaseSchemes() })

function run (url: string): { queue: ReturnType<typeof vi.fn>, prevented: () => boolean } {
  const queue = vi.fn()
  let prevented = false
  let offered: string | undefined
  handleOpenUrl({ preventDefault: () => { prevented = true } }, url, (read) => {
    const urls = read()
    if (urls.length > 0) queue(...offered === undefined ? [urls] : [urls, offered])
  }, (flavour) => { offered = flavour })
  return { queue, prevented: () => prevented }
}

describe('a link handed to a running macOS app', () => {
  it('queues an http or https address as the address a second launch would carry, and claims the event', () => {
    const { queue, prevented } = run('https://Example.com/a?b=c')
    expect(queue).toHaveBeenCalledWith(['https://example.com/a?b=c'])
    expect(prevented()).toBe(true)
  })

  it('drops every other scheme, and an address that does not parse, without queueing anything', () => {
    for (const url of ['javascript:alert(1)', 'file:///etc/passwd', 'orivon://settings', 'data:text/html,x', 'mailto:a@b.c', 'https://', 'notes.txt', '--orivon-private']) {
      const { queue } = run(url)
      expect(queue, url).not.toHaveBeenCalled()
    }
  })

  it('queues the address an orivon:open link names, with the flavour it carries', () => {
    const plain = run('orivon:open?u=vitalik.eth/a')
    expect(plain.queue).toHaveBeenCalledWith(['https://vitalik.eth/a'])
    expect(plain.prevented()).toBe(true)
    expect(run('orivon://open?u=ipns://docs.ipfs.tech&flavour=freetube').queue).toHaveBeenCalledWith(['https://ipns.orivon/docs.ipfs.tech/'], 'freetube')
  })

  it('drops an orivon: link that names anything else, and still claims the event', () => {
    for (const url of ['orivon:open?u=https://example.com', 'orivon:open?u=file:///etc/passwd', 'orivon:open?u=javascript:alert(1)', 'orivon:open', 'orivon:open?u=vitalik.eth/..', 'orivon:open?u=orivon://settings']) {
      const { queue, prevented } = run(url)
      expect(queue, url).not.toHaveBeenCalled()
      expect(prevented(), url).toBe(true)
    }
  })

  it('queues the address of a link of a scheme an integration serves, which the computer hands over once Orivon is its app for the scheme', () => {
    const { queue, prevented } = run('mynet://hello/page?x=1')
    expect(queue).not.toHaveBeenCalled()
    expect(prevented()).toBe(true)
    ADDRESSES.claimSchemes([{ scheme: 'mynet', followsNames: false, by: { row: 'pmynet', name: 'My network' } }])
    expect(run('mynet://hello/page?x=1').queue).toHaveBeenCalledWith(['https://mynet.orivon/hello/page?x=1'])
    expect(run('MyNet://hello').queue).toHaveBeenCalledWith(['https://mynet.orivon/hello/'])
  })

  it('drops the link of a scheme nothing serves now, one held for a single site\'s pages, and one that climbs out of its name', () => {
    ADDRESSES.claimSchemes([{ scheme: 'mynet', followsNames: false, by: { row: 'pmynet', name: 'My network' } }, { scheme: 'scoped', followsNames: false, onlyFrom: 'https://site.example', by: { row: 'pscoped', name: 'One site\'s' } }])
    for (const url of ['othernet://hello', 'scoped://hello', 'mynet://hello/../x', 'mynet://hello/a%2Fb', 'mynet://', 'mynet:hello', 'mynet://he llo']) {
      const { queue, prevented } = run(url)
      expect(queue, url).not.toHaveBeenCalled()
      expect(prevented(), url).toBe(true)
    }
    ADDRESSES.claimSchemes([])
    expect(run('mynet://hello').queue).not.toHaveBeenCalled()
  })

  it('reads the link when the queue asks, so a scheme claimed after it arrived opens', () => {
    let read: () => string[] = () => ['not asked']
    handleOpenUrl({ preventDefault: () => {} }, 'orivon:open?u=mynet://hello', (later) => { read = later })
    ADDRESSES.claimSchemes([{ scheme: 'mynet', followsNames: false, by: { row: 'pmynet', name: 'My network' } }])
    expect(read()).toEqual(['https://mynet.orivon/hello/'])
    ADDRESSES.claimSchemes([])
  })

  it('still claims an event it dropped, so the system does not offer it elsewhere', () => {
    expect(run('file:///etc/passwd').prevented()).toBe(true)
  })
})
