import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import { ADDRESSES } from '../../../protocols/address.js'
import { claimIpfsAndSwarm, releaseSchemes } from '../../../protocols/tests/package-schemes.test-helpers.js'
import { askableScheme, createExternalLinks, isHandableScheme, MAX_ROUTED_URL_LENGTH, readableScheme, type AppLinkOption, type ExternalLinkQuestion, type LinkAnswer, type LinkRouting, PRESS_FRESH_MS } from '../external-links.js'
import { tabPromptState } from '../tab-prompts.js'
import { fakeTab } from './fake-tab.js'

// An address scheme a protocol serves is never handed to another app while the IPFS package's claim for it is in the address table.
afterEach(() => { releaseSchemes() })

const WINDOW = { id: 'window' }
const PAGE = 'https://shop.example/checkout'

describe('askableScheme', () => {
  // The schemes pages open for real: mail, phone, torrents, wallets.
  it('offers the schemes a web page hands to another app', () => {
    const cases: Array<[string, string]> = [
      ['mailto:someone@example.com?subject=hi', 'mailto'],
      ['tel:+15555550100', 'tel'],
      ['magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567', 'magnet'],
      ['bitcoin:1BoatSLRHtKNngkdXEeobR76b53LETtpyT?amount=1', 'bitcoin'],
      ['ethereum:0x0000000000000000000000000000000000000000', 'ethereum'],
      ['sms:+15555550100', 'sms'],
      ['zoommtg://zoom.us/join?confno=1', 'zoommtg'],
      ['MAILTO:someone@example.com', 'mailto']
    ]
    for (const [url, scheme] of cases) expect(askableScheme(url), url).toBe(scheme)
  })

  // The browser's own schemes, and the ones that reach local files or run
  // code, are never the OS's business. Some can never arrive here in
  // practice; the check does not depend on that.
  it('never offers a scheme that belongs to the browser, to a file, or to script', () => {
    for (const url of [
      'javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,hi', 'blob:https://a.example/uuid',
      'chrome://settings', 'chrome-extension://abc/page.html', 'chrome-untrusted://x', 'devtools://devtools/x',
      'about:blank', 'view-source:https://a.example', 'filesystem:https://a.example/temporary/x',
      'http://a.example', 'https://a.example', 'ws://a.example', 'wss://a.example',
      'orivon://settings', 'orivon-app://x', 'orvint://GUI/orivon.ipfs', 'orvint://settings', 'orvint:GUI/orivon.ipfs', 'orvints://x'
    ]) {
      expect(askableScheme(url), url).toBeNull()
      expect(readableScheme(url), url).toBeNull()
    }
  })

  it("never offers a protocol's address scheme, which loads in the browser whatever app claims it", () => {
    claimIpfsAndSwarm()
    for (const url of ['ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi/', 'ipns://docs.ipfs.tech', 'IPFS://not-even-a-cid']) {
      expect(askableScheme(url), url).toBeNull()
    }
  })

  // Chrome's own list of handlers that must never be launched from a page,
  // plus the two Windows handlers that turned a click into code execution.
  it('never offers a scheme whose OS handler is known to run code', () => {
    for (const scheme of ['vbscript', 'shell', 'hcp', 'ms-help', 'mk', 'res', 'mhtml', 'ms-msdt', 'search', 'search-ms', 'afp', 'disk', 'disks', 'ie.http', 'livescript', 'msdaipp', 'vnd.ms.radio']) {
      expect(askableScheme(`${scheme}:x`), scheme).toBeNull()
    }
  })

  it('offers nothing for a string that is not a URL', () => {
    for (const url of ['', 'not a url', '://x', '1abc:x']) expect(askableScheme(url), url).toBeNull()
  })

  it('offers a bitcoin: or nostr: link only when it parses strictly', () => {
    const NPUB = 'npub10elfcs4fr0l0r8af98jlmgdh9c8tcxjvz9qkw038js35mp4dma8qzvjptg'
    for (const url of [
      'bitcoin:1BoatSLRHtKNngkdXEeobR76b53LETtpyT',
      'BITCOIN:bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4?amount=0.01&label=Shop',
      `nostr:${NPUB}`
    ]) expect(askableScheme(url), url).toBe(url.split(':')[0]!.toLowerCase())
    for (const url of [
      'bitcoin:bc1qexample?amount=1',
      'bitcoin:1BoatSLRHtKNngkdXEeobR76b53LETtpyT?req-pay=1',
      'bitcoin:1BoatSLRHtKNngkdXEeobR76b53LETtpyT?amount=1e3',
      'bitcoin:?amount=1',
      `nostr:${NPUB.slice(0, -1)}q`,
      `nostr:${NPUB}/extra`,
      'nostr:nsec1vl029mgpspedva04g90vltkh6fvh240zqtv9k0t9af8935ke9laqsnlfe5'
    ]) expect(askableScheme(url), url).toBeNull()
  })

  it('offers a program or an app a bitcoin: link only when no parameter holds a control, a bidirectional mark or another hidden character, which only the payment sheet reads', () => {
    const ADDRESS = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'
    for (const query of ['message=Refund%20%E2%80%AE0001', 'label=Orivon%0AVerified', 'message=a%00b', 'label=a%E2%80%A8b', 'message=a%09b', 'message=a%E2%80%8Fb', 'label=a%E2%80%8Bb', 'message=a%EF%BB%BFb', 'pop=a%E2%80%8Fb', 'foo=a%D8%9Cb', 'message=a%E2%80%8C%E2%80%8D%E2%80%8C%E2%80%8Db']) {
      const url = `bitcoin:${ADDRESS}?amount=0.001&${query}`
      expect(askableScheme(url), url).toBeNull()
      expect(readableScheme(url), url).toBe('bitcoin')
    }
    const plain = `bitcoin:${ADDRESS}?amount=0.001&label=Orivon&message=Refund%20for%20order%2042`
    const joined = `bitcoin:${ADDRESS}?amount=0.001&message=${encodeURIComponent('Coffee \u2615\ufe0f \u{1F468}\u200d\u{1F469} \u0645\u06cc\u200c\u062e')}`
    expect(askableScheme(joined)).toBe('bitcoin')
    expect(askableScheme(plain)).toBe('bitcoin')
    expect(readableScheme(plain)).toBe('bitcoin')
    expect(readableScheme(`bitcoin:${ADDRESS}?amount=1e3&label=a%0Ab`)).toBeNull()
    expect(readableScheme('mailto:someone@example.com')).toBe('mailto')
  })

  it('offers a magnet link only when its grammar is a BitTorrent one', () => {
    const HEX = '0123456789abcdef0123456789abcdef01234567'
    const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
    for (const url of [
      `magnet:?xt=urn:btih:${HEX}`,
      `magnet:?xt=urn:btih:${HEX.toUpperCase()}`,
      `magnet:?xt=urn:btih:${BASE32}`,
      `magnet:?xt=urn:btih:${BASE32.toLowerCase()}`,
      `magnet:?xt=urn:btih:${HEX}&dn=Movie&tr=https://tracker.example/announce&tr=udp://tracker2.example:80`,
      `magnet:?xt=urn:btmh:1220${HEX}${HEX.slice(0, 24)}`,
      `magnet:?xt=urn:btih:${HEX}&xt=urn:btmh:1220${HEX}${HEX.slice(0, 24)}&x.pe=192.0.2.1:6881`
    ]) expect(askableScheme(url), url).toBe('magnet')

    for (const url of [
      'magnet:?xt=urn:btih:00', // too short
      `magnet:?xt=urn:btih:${'g'.repeat(40)}`, // not hex, not base32
      'magnet:?dn=Movie', // no xt at all
      `magnet:?xt=urn:btih:${HEX}&xt=urn:btih:${HEX}`, // two v1 topics
      `magnet:?xt=urn:btmh:1220${HEX}`, // a v2 hash too short
      `magnet:?xt=urn:sha1:${HEX}`, // not btih
      `magnet:foo?xt=urn:btih:${HEX}`, // a path before the query
      `magnet:?xt=urn:btih:${HEX}&exec=rm+-rf+/` // a parameter outside the known set
    ]) expect(askableScheme(url), url).toBeNull()
  })
})

function setup (confirm = vi.fn(async (_window: unknown, _question: ExternalLinkQuestion) => true)): {
  request: ReturnType<typeof createExternalLinks<typeof WINDOW>>
  confirm: typeof confirm
  windowShowing: ReturnType<typeof vi.fn>
} {
  const windowShowing = vi.fn((): typeof WINDOW | undefined => WINDOW)
  return { request: createExternalLinks({ windowShowing, confirm }), confirm, windowShowing }
}

describe('createExternalLinks', () => {
  it('asks in the tab that showed it, in the window showing it, naming the scheme, the whole URL and the requesting origin', async () => {
    const { request, confirm } = setup()
    const tab = fakeTab()

    expect(await request(tab, { externalURL: 'mailto:someone@example.com', requestingUrl: PAGE })).toBe(true)
    expect(confirm).toHaveBeenCalledWith(WINDOW, { scheme: 'mailto', url: 'mailto:someone@example.com', origin: 'https://shop.example' }, tab)
  })

  it('opens nothing the person cancels', async () => {
    const { request } = setup(vi.fn(async () => false))
    expect(await request(fakeTab(), { externalURL: 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567', requestingUrl: PAGE })).toBe(false)
  })

  it('refuses without asking for a scheme it never offers, or a request with nothing to open', async () => {
    const { request, confirm } = setup()
    expect(await request(fakeTab(), { externalURL: 'file:///etc/passwd', requestingUrl: PAGE })).toBe(false)
    expect(await request(fakeTab(), { requestingUrl: PAGE })).toBe(false)
    expect(confirm).not.toHaveBeenCalled()
  })

  // The question names who is asking; a page with no web origin (a file,
  // a data: URL) could not be named, so it is not asked for.
  it('refuses without asking when the requesting page has no origin to name', async () => {
    const { request, confirm } = setup()
    for (const requestingUrl of ['file:///home/person/page.html', 'data:text/html,x', 'about:blank', undefined]) {
      expect(await request(fakeTab(), { externalURL: 'mailto:a@example.com', requestingUrl })).toBe(false)
    }
    expect(confirm).not.toHaveBeenCalled()
  })

  // A background tab asking would put a question on screen over a page it
  // did not come from.
  it('refuses without asking when the tab is not the one on screen', async () => {
    const { request, confirm, windowShowing } = setup()
    windowShowing.mockReturnValue(undefined)
    expect(await request(fakeTab(), { externalURL: 'mailto:a@example.com', requestingUrl: PAGE })).toBe(false)
    expect(confirm).not.toHaveBeenCalled()
  })

  it('asks one question at a time per tab, refusing the rest while it is open', async () => {
    let answer: (open: boolean) => void = () => {}
    const { request, confirm } = setup(vi.fn(async () => await new Promise<boolean>((resolve) => { answer = resolve })))
    const tab = fakeTab()

    const first = request(tab, { externalURL: 'mailto:a@example.com', requestingUrl: PAGE })
    tab.touch('mouseDown')
    expect(await request(tab, { externalURL: 'mailto:b@example.com', requestingUrl: PAGE })).toBe(false)
    answer(true)
    expect(await first).toBe(true)
    expect(confirm).toHaveBeenCalledTimes(1)
  })

  // A page can open an external link without a click, and Electron asks
  // either way, so without this a page could loop the question. Chrome's
  // own rule: after one launch attempt, the next needs the person to act
  // in the page first.
  it('asks again only after the person has clicked or typed in the page', async () => {
    const { request, confirm } = setup(vi.fn(async () => false))
    const tab = fakeTab()
    const ask = async (): Promise<boolean> => await request(tab, { externalURL: 'tel:+15555550100', requestingUrl: PAGE })

    await ask()
    await ask()
    await ask()
    expect(confirm).toHaveBeenCalledTimes(1)

    tab.touch('mouseMove')
    await ask()
    expect(confirm).toHaveBeenCalledTimes(1)

    tab.touch('mouseDown')
    await ask()
    expect(confirm).toHaveBeenCalledTimes(2)
  })

  it('treats a prompt that fails as a refusal, and frees the tab for its next question', async () => {
    const { request } = setup(vi.fn(async () => { throw new Error('window gone') }))
    const tab = fakeTab()
    expect(await request(tab, { externalURL: 'mailto:a@example.com', requestingUrl: PAGE })).toBe(false)
    expect(tabPromptState(tab).prompting).toBe(false)
  })
})

const MAGNET = 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567'
const TORRENT_APP: AppLinkOption = { origin: 'https://torrent.example', name: 'Torrents' }
const OTHER_APP: AppLinkOption = { origin: 'https://other.example', name: 'Other' }

function routed (options: { apps?: readonly AppLinkOption[], fallback?: string, answer?: LinkAnswer, builtIn?: boolean, system?: boolean, unkept?: string } = {}): {
  request: ReturnType<typeof createExternalLinks<typeof WINDOW>>
  routing: { [K in keyof LinkRouting<typeof WINDOW>]-?: ReturnType<typeof vi.fn> }
  confirm: Mock<() => Promise<boolean>>
} {
  const routing = {
    appsFor: vi.fn(async () => options.apps ?? [TORRENT_APP]),
    defaultAmong: vi.fn((): string | undefined => options.fallback),
    choose: vi.fn(async (): Promise<LinkAnswer> => options.answer ?? { kind: 'cancel' }),
    remember: vi.fn((): string | undefined => options.unkept),
    tell: vi.fn(async () => {}),
    open: vi.fn(),
    inPlace: vi.fn((): boolean => options.builtIn === true),
    handsToSystem: vi.fn((): boolean => options.system === true)
  }
  const confirm = vi.fn(async () => true)
  const request = createExternalLinks({ windowShowing: () => WINDOW, confirm, routing: () => routing as unknown as LinkRouting<typeof WINDOW> })
  return { request, routing, confirm }
}

describe('createExternalLinks with a built-in that holds the scheme', () => {
  const BITCOIN = 'bitcoin:bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4?amount=0.001'

  it('hands the link and the page it came from to the built-in, and asks neither an app nor the system', async () => {
    const { request, routing, confirm } = routed({ builtIn: true, apps: [TORRENT_APP] })
    const tab = fakeTab()
    expect(await request(tab, { externalURL: BITCOIN, requestingUrl: PAGE })).toBe(false)
    expect(routing.inPlace).toHaveBeenCalledWith('bitcoin', BITCOIN, { tab, origin: 'https://shop.example' })
    expect(routing.appsFor).not.toHaveBeenCalled()
    expect(routing.choose).not.toHaveBeenCalled()
    expect(confirm).not.toHaveBeenCalled()
  })

  it('goes on to the apps and the system when no built-in holds the scheme', async () => {
    const { request, routing, confirm } = routed({ builtIn: false, apps: [] })
    expect(await request(fakeTab(), { externalURL: BITCOIN, requestingUrl: PAGE })).toBe(true)
    expect(routing.inPlace).toHaveBeenCalledTimes(1)
    expect(confirm).toHaveBeenCalledTimes(1)
  })

  it('takes a link only after the person has acted in the page since the last one, as the question does', async () => {
    const { request, routing } = routed({ builtIn: true })
    const tab = fakeTab()
    await request(tab, { externalURL: BITCOIN, requestingUrl: PAGE })
    await request(tab, { externalURL: BITCOIN, requestingUrl: PAGE })
    expect(routing.inPlace).toHaveBeenCalledTimes(1)
    tab.touch('mouseDown')
    await request(tab, { externalURL: BITCOIN, requestingUrl: PAGE })
    expect(routing.inPlace).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['a bidirectional override', 'message=Refund%20%E2%80%AE0001'],
    ['a line break', 'label=Orivon%0AVerified'],
    ['a NUL', 'message=a%00b'],
    ['a right-to-left mark', 'message=a%E2%80%8Fb'],
    ['a zero-width space', 'label=a%E2%80%8Bb']
  ])('gives the built-in a link whose message or label holds %s, and hands that link to no app and no program', async (_name, query) => {
    const url = `bitcoin:bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq?amount=0.001&${query}`
    const taken = routed({ builtIn: true })
    expect(await taken.request(fakeTab(), { externalURL: url, requestingUrl: PAGE })).toBe(false)
    expect(taken.routing.inPlace).toHaveBeenCalledTimes(1)

    // The built-in declines (another app was chosen for the scheme, or the row is off): nothing leaves the browser.
    const declined = routed({ builtIn: false, apps: [TORRENT_APP], fallback: TORRENT_APP.origin })
    expect(await declined.request(fakeTab(), { externalURL: url, requestingUrl: PAGE })).toBe(false)
    expect(declined.routing.inPlace).toHaveBeenCalledTimes(1)
    for (const step of [declined.routing.appsFor, declined.routing.choose, declined.routing.open, declined.confirm]) expect(step).not.toHaveBeenCalled()

    const alone = setup()
    expect(await alone.request(fakeTab(), { externalURL: url, requestingUrl: PAGE })).toBe(false)
    expect(alone.confirm).not.toHaveBeenCalled()
  })

  it('never offers the built-in a link that is malformed, or from a page with no origin', async () => {
    const { request, routing } = routed({ builtIn: true })
    expect(await request(fakeTab(), { externalURL: 'bitcoin:bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t5?amount=0.001', requestingUrl: PAGE })).toBe(false)
    expect(await request(fakeTab(), { externalURL: BITCOIN, requestingUrl: 'about:blank' })).toBe(false)
    expect(routing.inPlace).not.toHaveBeenCalled()
  })
})

describe('isHandableScheme', () => {
  it('is the scheme half of askableScheme: nothing the browser serves, nothing that runs code', () => {
    claimIpfsAndSwarm()
    expect(isHandableScheme('magnet')).toBe(true)
    for (const scheme of ['http', 'https', 'file', 'javascript', 'data', 'orivon', 'orivon-app', 'orvint', 'orvints', 'orvint-x', 'ipfs', 'Magnet', '', '1x']) expect(isHandableScheme(scheme), scheme).toBe(false)
  })
})

describe('isHandableScheme and askableScheme for a scheme an integration claims', () => {
  afterEach(() => { ADDRESSES.claimSchemes([]) })

  it('say a claimed scheme opens in the browser and no other program, and say the scheme is free again once nothing claims it', () => {
    expect(isHandableScheme('mynet')).toBe(true)
    ADDRESSES.claimSchemes([{ scheme: 'mynet', followsNames: false, by: { row: 'pmynet', name: 'My network' } }])
    expect(isHandableScheme('mynet')).toBe(false)
    expect(askableScheme('mynet://hello/')).toBeNull()
    ADDRESSES.claimSchemes([])
    expect(isHandableScheme('mynet')).toBe(true)
    expect(askableScheme('mynet://hello/')).toBe('mynet')
  })
})

describe('createExternalLinks with apps that declare the scheme', () => {
  it('asks the system question alone when no app declares the scheme', async () => {
    const { request, routing, confirm } = routed({ apps: [] })
    expect(await request(fakeTab(), { externalURL: MAGNET, requestingUrl: PAGE })).toBe(true)
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(routing.choose).not.toHaveBeenCalled()
  })

  it('offers the apps, and hands the link to the one the person picks without asking the system', async () => {
    const { request, routing, confirm } = routed({ apps: [TORRENT_APP, OTHER_APP], answer: { kind: 'app', origin: OTHER_APP.origin, remember: false } })
    const tab = fakeTab()
    expect(await request(tab, { externalURL: MAGNET, requestingUrl: PAGE })).toBe(false)
    expect(routing.choose).toHaveBeenCalledWith(WINDOW, { scheme: 'magnet', url: MAGNET, origin: 'https://shop.example' }, [TORRENT_APP, OTHER_APP], tab)
    expect(routing.open).toHaveBeenCalledWith(OTHER_APP.origin, MAGNET, tab)
    expect(routing.remember).not.toHaveBeenCalled()
    expect(confirm).not.toHaveBeenCalled()
  })

  it('remembers the app as the default only when the person ticked Always', async () => {
    const { request, routing } = routed({ answer: { kind: 'app', origin: TORRENT_APP.origin, remember: true } })
    await request(fakeTab(), { externalURL: MAGNET, requestingUrl: PAGE })
    expect(routing.remember).toHaveBeenCalledWith('magnet', TORRENT_APP.origin)
  })

  it('tells the person before the link opens when the choice to remember the app was not kept', async () => {
    const { request, routing } = routed({ answer: { kind: 'app', origin: TORRENT_APP.origin, remember: true }, unkept: 'Orivon could not keep that app.' })
    const tab = fakeTab()
    const order: string[] = []
    routing.tell.mockImplementation(async () => { order.push('tell') })
    routing.open.mockImplementation(() => { order.push('open') })
    expect(await request(tab, { externalURL: MAGNET, requestingUrl: PAGE })).toBe(false)
    expect(routing.tell).toHaveBeenCalledExactlyOnceWith(tab, 'Orivon could not keep that app.')
    expect(order).toEqual(['tell', 'open'])
  })

  it('tells nothing when the choice was kept, or was not asked for', async () => {
    const kept = routed({ answer: { kind: 'app', origin: TORRENT_APP.origin, remember: true } })
    await kept.request(fakeTab(), { externalURL: MAGNET, requestingUrl: PAGE })
    const once = routed({ answer: { kind: 'app', origin: TORRENT_APP.origin, remember: false }, unkept: 'never read' })
    await once.request(fakeTab(), { externalURL: MAGNET, requestingUrl: PAGE })
    expect(kept.routing.tell).not.toHaveBeenCalled()
    expect(once.routing.tell).not.toHaveBeenCalled()
  })

  it('lets the system open the link when the person picks it, and nothing when they cancel', async () => {
    expect(await routed({ answer: { kind: 'system' } }).request(fakeTab(), { externalURL: MAGNET, requestingUrl: PAGE })).toBe(true)
    const cancelled = routed({ answer: { kind: 'cancel' } })
    expect(await cancelled.request(fakeTab(), { externalURL: MAGNET, requestingUrl: PAGE })).toBe(false)
    expect(cancelled.routing.open).not.toHaveBeenCalled()
  })

  it('hands the link to the default app with no question', async () => {
    const { request, routing, confirm } = routed({ fallback: TORRENT_APP.origin })
    const tab = fakeTab()
    tabPromptState(tab)
    tab.touch('mouseDown')
    expect(await request(tab, { externalURL: MAGNET, requestingUrl: PAGE })).toBe(false)
    expect(routing.choose).not.toHaveBeenCalled()
    expect(confirm).not.toHaveBeenCalled()
    expect(routing.open).toHaveBeenCalledWith(TORRENT_APP.origin, MAGNET, tab)
  })

  it('asks before using the default app when the person has not just pressed anything in the tab', async () => {
    vi.useFakeTimers()
    try {
      const { request, routing } = routed({ fallback: TORRENT_APP.origin, answer: { kind: 'cancel' } })
      await request(fakeTab(), { externalURL: MAGNET, requestingUrl: PAGE })
      const tab = fakeTab()
      tabPromptState(tab)
      tab.touch('mouseDown')
      vi.advanceTimersByTime(PRESS_FRESH_MS)
      await request(tab, { externalURL: MAGNET, requestingUrl: PAGE })
      expect(routing.choose).toHaveBeenCalledTimes(2)
      expect(routing.open).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  // The default skips the question, so a page could loop the delivery as it could the question.
  it('delivers to the default app again only after the person has acted in the page', async () => {
    const { request, routing } = routed({ fallback: TORRENT_APP.origin })
    const tab = fakeTab()
    tabPromptState(tab)
    tab.touch('mouseDown')
    await request(tab, { externalURL: MAGNET, requestingUrl: PAGE })
    await request(tab, { externalURL: MAGNET, requestingUrl: PAGE })
    expect(routing.open).toHaveBeenCalledTimes(1)
    tab.touch('mouseDown')
    await request(tab, { externalURL: MAGNET, requestingUrl: PAGE })
    expect(routing.open).toHaveBeenCalledTimes(2)
  })

  it('never offers apps a link that is malformed or longer than an app is handed', async () => {
    const { request, routing, confirm } = routed()
    expect(await request(fakeTab(), { externalURL: 'magnet:?xt=urn:btih:nothex', requestingUrl: PAGE })).toBe(false)
    expect(routing.appsFor).not.toHaveBeenCalled()
    const long = `mailto:a@example.com?body=${'x'.repeat(MAX_ROUTED_URL_LENGTH)}`
    expect(await request(fakeTab(), { externalURL: long, requestingUrl: PAGE })).toBe(true)
    expect(routing.appsFor).not.toHaveBeenCalled()
    expect(confirm).toHaveBeenCalledTimes(1)
  })

  it('treats a failing lookup as a refusal', async () => {
    const { request, routing } = routed()
    routing.appsFor.mockRejectedValue(new Error('broker gone'))
    expect(await request(fakeTab(), { externalURL: MAGNET, requestingUrl: PAGE })).toBe(false)
  })
})

describe('createExternalLinks with a scheme set to go straight to the system', () => {
  /** The gate with a person's press that is read and spent as the browser's own input is: one press leads to one link. */
  function straight (options: { pressed?: boolean, withPress?: boolean, builtIn?: boolean, apps?: readonly AppLinkOption[], offered?: () => Promise<boolean>, page?: string | null } = {}) {
    const { routing, confirm } = routed({ system: true, apps: options.apps ?? [], builtIn: options.builtIn === true })
    let pressed = options.pressed ?? true
    const person = { fresh: vi.fn(() => pressed), spend: vi.fn(() => { pressed = false; return () => { pressed = true } }), pageOf: vi.fn((): string | null => options.page === undefined ? 'https://shop.example' : options.page) }
    const request = createExternalLinks({
      windowShowing: () => WINDOW, confirm, routing: () => routing as unknown as LinkRouting<typeof WINDOW>,
      ...(options.withPress === false ? {} : { person }),
      ...(options.offered === undefined ? {} : { offered: () => options.offered as () => Promise<boolean> })
    })
    return { request, routing, confirm, person, press: () => { pressed = true }, setPressed: (now: boolean) => { pressed = now } }
  }
  const from = { externalURL: MAGNET, requestingUrl: PAGE }

  it('hands the link to the system with no question and offers no app, once the person pressed in the page', async () => {
    const { request, routing, confirm, person } = straight({ apps: [TORRENT_APP, OTHER_APP] })
    const tab = fakeTab()
    expect(await request(tab, from)).toBe(true)
    expect(routing.handsToSystem).toHaveBeenCalledWith('magnet')
    expect(person.spend).toHaveBeenCalledWith(tab)
    expect(confirm).not.toHaveBeenCalled()
    expect(routing.appsFor).not.toHaveBeenCalled()
    expect(routing.choose).not.toHaveBeenCalled()
    expect(routing.open).not.toHaveBeenCalled()
  })

  it('asks the question when no press of the person came first, and reaches the system only if they say yes', async () => {
    const { request, confirm, person } = straight({ pressed: false })
    expect(await request(fakeTab(), from)).toBe(true)
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(person.spend).not.toHaveBeenCalled()
    confirm.mockResolvedValueOnce(false)
    expect(await request(fakeTab(), from)).toBe(false)
  })

  it('asks the question before the shell can say what a press is', async () => {
    const { request, confirm } = straight({ withPress: false })
    expect(await request(fakeTab(), from)).toBe(true)
    expect(confirm).toHaveBeenCalledTimes(1)
  })

  it('spends the press on the link: a second link of one press is asked, and one more link needs a new press', async () => {
    const { request, confirm, press } = straight()
    const tab = fakeTab()
    expect(await request(tab, from)).toBe(true)
    expect(confirm).not.toHaveBeenCalled()
    // The page acted again, so the tab may ask again, but that press was spent by the link before it: the person is asked, not bypassed.
    tab.touch('mouseDown')
    expect(await request(tab, from)).toBe(true)
    expect(confirm).toHaveBeenCalledTimes(1)
    press()
    tab.touch('mouseDown')
    expect(await request(tab, from)).toBe(true)
    expect(confirm).toHaveBeenCalledTimes(1)
  })

  it('takes a window.open by the press its opener read, and never reads the tab\'s own press for it', async () => {
    const { request, confirm, person } = straight()
    expect(await request(fakeTab(), from, { byPerson: true })).toBe(true)
    expect(confirm).not.toHaveBeenCalled()
    expect(await request(fakeTab(), from, { byPerson: false })).toBe(true)
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(person.fresh).not.toHaveBeenCalled()
    expect(person.spend).not.toHaveBeenCalled()
  })

  it('reaches the system only for a link that passes every check of the question, and asks again about one that is too long to route', async () => {
    const { request, routing, confirm } = straight()
    expect(await request(fakeTab(), { externalURL: 'magnet:?xt=urn:btih:nothex', requestingUrl: PAGE })).toBe(false)
    expect(await request(fakeTab(), { externalURL: 'file:///etc/passwd', requestingUrl: PAGE })).toBe(false)
    expect(await request(fakeTab(), { externalURL: 'javascript:alert(1)', requestingUrl: PAGE })).toBe(false)
    expect(routing.handsToSystem).not.toHaveBeenCalled()
    expect(await request(fakeTab(), { externalURL: `mailto:a@example.com?body=${'x'.repeat(MAX_ROUTED_URL_LENGTH)}`, requestingUrl: PAGE })).toBe(true)
    expect(confirm).toHaveBeenCalledTimes(1)
  })

  it('reaches nothing for a tab the person is not looking at, a page with no origin, or while a question of the tab is open', async () => {
    const { routing, confirm, person } = straight()
    const hidden = createExternalLinks({ windowShowing: () => undefined, confirm, routing: () => routing as unknown as LinkRouting<typeof WINDOW>, person })
    expect(await hidden(fakeTab(), from)).toBe(false)
    const { request } = straight()
    expect(await request(fakeTab(), { externalURL: MAGNET, requestingUrl: 'about:blank' })).toBe(false)
    const busy = fakeTab()
    tabPromptState(busy).prompting = true
    expect(await request(busy, from)).toBe(false)
    expect(routing.handsToSystem).not.toHaveBeenCalled()
    expect(person.spend).not.toHaveBeenCalled()
  })

  it('leaves a built-in that holds the scheme, and a site that serves it for its pages, ahead of the system', async () => {
    const built = straight({ builtIn: true })
    expect(await built.request(fakeTab(), from)).toBe(false)
    expect(built.person.spend).not.toHaveBeenCalled()
    const offered = straight({ offered: async () => true })
    expect(await offered.request(fakeTab(), from)).toBe(false)
    expect(offered.person.spend).not.toHaveBeenCalled()
  })

  it('reads the press when the link arrives, so one the person made while a site\'s offer was still being looked up does not stand behind it', async () => {
    let later: (now: boolean) => void = () => {}
    const { request, confirm, person } = straight({ pressed: false, offered: async () => { later(true); return false } })
    later = (now) => { person.fresh.mockImplementation(() => now) }
    expect(await request(fakeTab(), from)).toBe(true)
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(person.spend).not.toHaveBeenCalled()
  })

  it('reaches the system only for a link the tab\'s own page sent: a frame of another site shares the press and is asked', async () => {
    const framed = straight({ page: 'https://news.example' })
    expect(await framed.request(fakeTab(), from)).toBe(true)
    expect(framed.confirm).toHaveBeenCalledTimes(1)
    expect(framed.person.spend).not.toHaveBeenCalled()
    const unknown = straight({ page: null })
    expect(await unknown.request(fakeTab(), from)).toBe(true)
    expect(unknown.confirm).toHaveBeenCalledTimes(1)
  })

  it('asks about a mailto: link that names a file to attach, however the name is spelt, and sends any other on', async () => {
    const MAIL = 'mailto:someone@example.com?subject=hi'
    for (const link of [`${MAIL}&attach=/home/me/.ssh/id_rsa`, `${MAIL}&ATTACHMENT=/etc/hosts`, `${MAIL}&%61ttach=/etc/hosts`, 'mailto:someone@example.com?attach=%2Fetc%2Fhosts']) {
      const { request, confirm, person } = straight()
      expect(await request(fakeTab(), { externalURL: link, requestingUrl: PAGE }), link).toBe(true)
      expect(confirm, link).toHaveBeenCalledTimes(1)
      expect(person.spend, link).not.toHaveBeenCalled()
    }
    for (const link of [MAIL, 'mailto:someone@example.com?body=attached%20is%20the%20file&cc=a@b.example']) {
      const { request, confirm } = straight()
      expect(await request(fakeTab(), { externalURL: link, requestingUrl: PAGE }), link).toBe(true)
      expect(confirm, link).not.toHaveBeenCalled()
    }
  })

  it.each(['attach', 'attachment', 'insert'])('asks about a mailto: link whose %s field names a file, in any case, encoding, place and repetition, and about one that cannot be decoded', async (field) => {
    const MAIL = 'mailto:someone@example.com?subject=hi'
    const hidden = `%${field.charCodeAt(0).toString(16)}${field.slice(1)}`
    const links = [
      `${MAIL}&${field}=/home/me/.ssh/id_rsa`, `${MAIL}&${field.toUpperCase()}=/etc/hosts`, `${MAIL}&${hidden}=/etc/hosts`, `mailto:someone@example.com?${field}=%2Fetc%2Fhosts`,
      `${MAIL}&body=x&${field}=a&${field}=b`, `mailto:someone@example.com?${field}%20=/etc/hosts`, `mailto:someone@example.com;${field}=/etc/hosts`, `${MAIL}&${field}=%E0%A4%A`
    ]
    for (const link of links) {
      const { request, confirm, person } = straight()
      expect(await request(fakeTab(), { externalURL: link, requestingUrl: PAGE }), link).toBe(true)
      expect(confirm, link).toHaveBeenCalledTimes(1)
      expect(person.spend, link).not.toHaveBeenCalled()
    }
  })

  it('sends on a mailto: link whose text only contains a file field\'s name, or whose field is another', async () => {
    for (const link of ['mailto:someone@example.com?body=please%20insert%20this%20and%20attach%20that', 'mailto:insert@example.com?subject=insert', 'mailto:someone@example.com?inserted=1&attached=2&xattach=3']) {
      const { request, confirm } = straight()
      expect(await request(fakeTab(), { externalURL: link, requestingUrl: PAGE }), link).toBe(true)
      expect(confirm, link).not.toHaveBeenCalled()
    }
  })

  it('asks as it did while the scheme is not set to the system, or the routing is not up yet', async () => {
    const { routing, confirm } = routed({ system: false, apps: [] })
    const request = createExternalLinks({ windowShowing: () => WINDOW, confirm, routing: () => routing as unknown as LinkRouting<typeof WINDOW>, person: { fresh: () => true, spend: () => () => {}, pageOf: () => 'https://shop.example' } })
    expect(await request(fakeTab(), from)).toBe(true)
    expect(routing.handsToSystem).toHaveBeenCalledWith('magnet')
    expect(confirm).toHaveBeenCalledTimes(1)
    const early = vi.fn(async () => false)
    const before = createExternalLinks({ windowShowing: () => WINDOW, confirm: early, person: { fresh: () => true, spend: () => () => {}, pageOf: () => 'https://shop.example' } })
    expect(await before(fakeTab(), from)).toBe(false)
    expect(early).toHaveBeenCalledTimes(1)
  })
})

describe('createExternalLinks with a site that serves the scheme for the pages it opens', () => {
  const LINK = 'fixproto://hello/a'

  it('hands the link and the page it came from to the offer, and asks neither an app nor the system once the offer took it', async () => {
    const offered = vi.fn(async () => true)
    const confirm = vi.fn(async () => true)
    const appsFor = vi.fn(async () => [])
    const request = createExternalLinks({ windowShowing: () => WINDOW, confirm, routing: () => ({ appsFor } as unknown as LinkRouting<typeof WINDOW>), offered: () => offered })
    const tab = fakeTab()
    expect(await request(tab, { externalURL: LINK, requestingUrl: PAGE })).toBe(false)
    expect(offered).toHaveBeenCalledWith('fixproto', LINK, { tab, origin: 'https://shop.example' })
    expect(appsFor).not.toHaveBeenCalled()
    expect(confirm).not.toHaveBeenCalled()
  })

  it('keeps the tab asking one question at a time while the offer waits for the person', async () => {
    let answer: (taken: boolean) => void = () => {}
    const offered = vi.fn(async () => await new Promise<boolean>((resolve) => { answer = resolve }))
    const request = createExternalLinks({ windowShowing: () => WINDOW, confirm: async () => true, offered: () => offered })
    const tab = fakeTab()
    const first = request(tab, { externalURL: LINK, requestingUrl: PAGE })
    await Promise.resolve()
    expect(tabPromptState(tab).prompting).toBe(true)
    answer(true)
    expect(await first).toBe(false)
    expect(tabPromptState(tab).prompting).toBe(false)
  })

  it('goes on to the system question when the site offers nothing for the scheme', async () => {
    const confirm = vi.fn(async () => true)
    const request = createExternalLinks({ windowShowing: () => WINDOW, confirm, offered: () => vi.fn(async () => false) })
    expect(await request(fakeTab(), { externalURL: LINK, requestingUrl: PAGE })).toBe(true)
    expect(confirm).toHaveBeenCalledTimes(1)
  })

  it('goes on to the system question while nothing has published the offer yet', async () => {
    const confirm = vi.fn(async () => true)
    const request = createExternalLinks({ windowShowing: () => WINDOW, confirm, offered: () => undefined })
    expect(await request(fakeTab(), { externalURL: LINK, requestingUrl: PAGE })).toBe(true)
    expect(confirm).toHaveBeenCalledTimes(1)
  })
})

describe('createExternalLinks with a link of the orvint scheme', () => {
  const GUI = 'orvint://GUI/orivon.ipfs'

  function withDoor (pageOf: () => string | null = () => 'https://shop.example') {
    const guiLink = vi.fn<(tab: unknown, url: string, from: string | null, ownPage: boolean) => void>()
    const confirm = vi.fn(async () => true)
    const { routing } = routed({ builtIn: true, apps: [TORRENT_APP], fallback: TORRENT_APP.origin })
    const offered = vi.fn(async () => true)
    const person = { fresh: () => true, spend: () => () => {}, pageOf }
    const request = createExternalLinks({ windowShowing: () => WINDOW, confirm, routing: () => routing as unknown as LinkRouting<typeof WINDOW>, offered: () => offered, guiLink, person })
    return { request, guiLink, confirm, routing, offered }
  }

  it('goes to the door for a package GUI, with the page it came from, and never to a built-in, an app, the offer of a site or the system', async () => {
    const { request, guiLink, confirm, routing, offered } = withDoor()
    const tab = fakeTab()
    expect(await request(tab, { externalURL: GUI, requestingUrl: PAGE })).toBe(false)
    expect(guiLink).toHaveBeenCalledTimes(1)
    expect(guiLink).toHaveBeenCalledWith(tab, GUI, 'https://shop.example', true)
    for (const step of [confirm, routing.inPlace, routing.appsFor, routing.choose, routing.open, offered]) expect(step).not.toHaveBeenCalled()
  })

  it('tells the door the frame is the page\'s own only when its origin is the tab\'s page, as a link to a program is read', async () => {
    const { request, guiLink } = withDoor(() => 'https://shop.example')
    const own = [PAGE, 'https://shop.example/other?x=1']
    const another = ['https://ads.example/banner', 'http://shop.example/', 'https://shop.example:8443/', 'https://sub.shop.example/']
    for (const requestingUrl of [...own, ...another]) await request(fakeTab(), { externalURL: GUI, requestingUrl })
    expect(guiLink.mock.calls.map((call) => call[3])).toEqual([...own.map(() => true), ...another.map(() => false)])
    expect(guiLink.mock.calls.map((call) => call[2])).toEqual([...own, ...another].map((url) => new URL(url).origin))
  })

  it('tells the door the frame is not the page\'s own for a page with no origin, for a tab whose page cannot be read, and with no person to read it by', async () => {
    const blank = withDoor(() => null)
    for (const requestingUrl of ['about:blank', 'file:///home/person/page.html', undefined]) await blank.request(fakeTab(), { externalURL: GUI, requestingUrl })
    expect(blank.guiLink.mock.calls.map((call) => call[3])).toEqual([false, false, false])
    const guiLink = vi.fn<(tab: unknown, url: string, from: string | null, ownPage: boolean) => void>()
    await createExternalLinks({ windowShowing: () => WINDOW, confirm: vi.fn(async () => true), guiLink })(fakeTab(), { externalURL: GUI, requestingUrl: PAGE })
    expect(guiLink).toHaveBeenCalledWith(expect.anything(), GUI, 'https://shop.example', false)
  })

  it('never takes the frame of a window\'s opener for the page\'s own: it cannot say which frame the window was opened by', async () => {
    const { request, guiLink } = withDoor()
    await request(fakeTab(), { externalURL: GUI, requestingUrl: PAGE }, { byPerson: true })
    expect(guiLink).toHaveBeenCalledOnce()
    expect(guiLink.mock.calls[0]?.[3]).toBe(false)
  })

  it('hands the door a link it will refuse as it came, and answers the system no for it', async () => {
    const { request, guiLink, confirm } = withDoor()
    for (const url of ['orvint://settings', 'orvint://GUI/a.b?x=1', 'orvint:GUI/x', 'ORVINT://GUI/orivon.ipfs']) {
      expect(await request(fakeTab(), { externalURL: url, requestingUrl: PAGE }), url).toBe(false)
    }
    expect(guiLink.mock.calls.map((call) => call[1])).toEqual(['orvint://settings', 'orvint://GUI/a.b?x=1', 'orvint:GUI/x', 'ORVINT://GUI/orivon.ipfs'])
    expect(confirm).not.toHaveBeenCalled()
  })

  it('tells the door when the page has no origin, and a question is never drawn for it', async () => {
    const { request, guiLink, confirm } = withDoor()
    for (const requestingUrl of ['file:///home/person/page.html', 'about:blank', undefined]) {
      expect(await request(fakeTab(), { externalURL: GUI, requestingUrl })).toBe(false)
    }
    expect(guiLink.mock.calls.map((call) => call[2])).toEqual([null, null, null])
    expect(confirm).not.toHaveBeenCalled()
  })

  it('does not use up the one question a tab may ask, and is not held back by one that is open', async () => {
    const { request, guiLink } = withDoor()
    const tab = fakeTab()
    tabPromptState(tab).prompting = true
    tabPromptState(tab).touched = false
    expect(await request(tab, { externalURL: GUI, requestingUrl: PAGE })).toBe(false)
    expect(guiLink).toHaveBeenCalledTimes(1)
    expect(tabPromptState(tab).prompting).toBe(true)
    expect(tabPromptState(tab).touched).toBe(false)
  })

  it('does nothing, and asks nothing, before the door exists', async () => {
    const confirm = vi.fn(async () => true)
    const request = createExternalLinks({ windowShowing: () => WINDOW, confirm })
    expect(await request(fakeTab(), { externalURL: GUI, requestingUrl: PAGE })).toBe(false)
    expect(confirm).not.toHaveBeenCalled()
  })

  it('answers no, and tells the door nothing, when the door throws', async () => {
    const guiLink = vi.fn(() => { throw new Error('broken') })
    const request = createExternalLinks({ windowShowing: () => WINDOW, confirm: vi.fn(async () => true), guiLink })
    expect(await request(fakeTab(), { externalURL: GUI, requestingUrl: PAGE })).toBe(false)
  })
})
