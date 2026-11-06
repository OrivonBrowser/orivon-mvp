import { describe, expect, it } from 'vitest'
import { callerKeyFromSenderFrame, extensionPrincipalOf, isLocalFileKey, isLocalhostName, isLoopbackHost, isolationKeyFromUrl, isPersistableOrigin, isReservedPrincipalKey, isSecurePageOrigin, localFileKey, originFromSenderFrame, originFromUrl, type SenderFrameLike } from '../origin.js'

// Origin derivation is the first of the six security-critical areas in
// docs/development/testing.md, and it has the property that qualifies an area
// for tests at all: EVERY failure mode here is silent.
//
// Two origins that should be one -- the app gets a second empty storage
// directory, a second grant ledger entry and a second identity key, and simply
// re-prompts. Two origins that should be two -- they share a directory, share
// grants, and one app reads the other's files. Neither throws. Neither is
// visible from using the product. And ADR-0003 makes both unfixable after the
// first grant is persisted: changing the definition orphans every app's data.
//
// Non-ASCII test inputs are written as \u escapes on purpose. The homograph
// cases below differ from their ASCII twins by codepoints that are INVISIBLE
// in a source file, and a test whose point is which character was used cannot
// be written in a form that hides it.

describe('originFromUrl', () => {
  describe('scheme + host + port, everything else discarded', () => {
    it.each<[string, string]>([
      ['https://x.example', 'https://x.example'],
      ['https://x.example/', 'https://x.example'],
      ['https://x.example/PATH/Deep?Q=1#Frag', 'https://x.example'],
      ['http://x.example', 'http://x.example']
    ])('%s -> %s', (input, expected) => {
      expect(originFromUrl(input)).toBe(expected)
    })
  })

  describe('default ports are the same origin as no port', () => {
    it.each<[string, string]>([
      ['https://x.example:443', 'https://x.example'],
      ['http://x.example:80', 'http://x.example'],
      // The converse: a non-default port is part of the origin and must stay.
      ['https://x.example:8443', 'https://x.example:8443'],
      ['http://localhost:3000', 'http://localhost:3000'],
      // Cross-scheme: the OTHER scheme's default port is not default here.
      ['https://x.example:80', 'https://x.example:80'],
      ['http://x.example:443', 'http://x.example:443']
    ])('%s -> %s', (input, expected) => {
      expect(originFromUrl(input)).toBe(expected)
    })
  })

  describe('case is normalised in the host, and the path is not part of the origin at all', () => {
    it.each<[string, string]>([
      ['HTTPS://X.Example.COM', 'https://x.example.com'],
      ['https://X.EXAMPLE', 'https://x.example'],
      // Same origin despite differing path case -- the path is dropped, so
      // path case can never split one app across two storage domains.
      ['https://x.example/Path', 'https://x.example'],
      ['https://x.example/path', 'https://x.example']
    ])('%s -> %s', (input, expected) => {
      expect(originFromUrl(input)).toBe(expected)
    })
  })

  describe('userinfo is stripped', () => {
    // Credentials in a URL are not part of the origin. If they leaked in, the
    // grant key would contain a password, and an attacker could mint unlimited
    // fresh origins for a host they do not control by varying the username.
    it.each<[string, string]>([
      ['https://user:pw@x.example', 'https://x.example'],
      ['https://user@x.example/path', 'https://x.example'],
      ['https://admin:hunter2@x.example:8443/p', 'https://x.example:8443']
    ])('%s -> %s', (input, expected) => {
      expect(originFromUrl(input)).toBe(expected)
    })
  })

  describe('the trailing root label is stripped -- x.example. and x.example are ONE origin', () => {
    it.each<[string, string]>([
      ['https://x.example.', 'https://x.example'],
      ['https://x.example./deep/path', 'https://x.example'],
      ['https://x.example.:8443', 'https://x.example:8443'],
      ['https://X.EXAMPLE.', 'https://x.example'],
      // Percent-encoding is a second spelling of the same dot: the URL parser
      // decodes %2e into the host before we ever see it.
      ['https://x.example%2e', 'https://x.example'],
      ['https://x.example%2E', 'https://x.example'],
      ['http://localhost.', 'http://localhost'],
      // punycode + trailing dot, the two normalisations stacked
      ['https://xn--exmple-cua.com.', 'https://xn--exmple-cua.com']
    ])('%s -> %s', (input, expected) => {
      expect(originFromUrl(input)).toBe(expected)
    })

    it('is a deliberate deviation from URL.origin, which keeps them apart', () => {
      // Documenting the divergence, so that a future reader who "fixes" this
      // function to just return URL.origin sees what they are giving up.
      expect(new URL('https://x.example.').origin).toBe('https://x.example.')
      expect(originFromUrl('https://x.example.')).toBe(originFromUrl('https://x.example'))
    })
  })

  describe('IDN is keyed in its punycode form, never the decoded Unicode', () => {
    it.each<[string, string]>([
      // ex(a-umlaut)mple.com
      ['https://ex\u00e4mple.com', 'https://xn--exmple-cua.com'],
      // The same name already in punycode: normalisation is idempotent, so the
      // two spellings cannot become two storage domains.
      ['https://xn--exmple-cua.com', 'https://xn--exmple-cua.com'],
      // Uppercase Unicode still lands on the same key.
      ['https://EX\u00c4MPLE.com', 'https://xn--exmple-cua.com']
    ])('%s -> %s', (input, expected) => {
      expect(originFromUrl(input)).toBe(expected)
    })

    it('a Cyrillic homograph gets a DIFFERENT key from its Latin twin', () => {
      // U+0430 CYRILLIC SMALL LETTER A, which renders identically to 'a'.
      // These two must NOT collapse: they are different hosts, run by
      // different people, and sharing a storage domain between them would hand
      // a phishing domain the real site's grants and identity key. This is the
      // keying half of security-model.md T25; the display half is the shell's.
      const homograph = originFromUrl('https://\u0430pple.com')
      const latin = originFromUrl('https://apple.com')

      expect(homograph).toBe('https://xn--pple-43d.com')
      expect(latin).toBe('https://apple.com')
      expect(homograph).not.toBe(latin)
    })
  })

  describe('IP literals collapse to one spelling per address', () => {
    it.each<[string, string]>([
      // Octal and integer IPv4 forms are the same host as the dotted-quad and
      // must not open a second storage domain for it.
      ['https://0177.0.0.1', 'https://127.0.0.1'],
      ['https://2130706433', 'https://127.0.0.1'],
      ['https://127.0.0.1', 'https://127.0.0.1'],
      ['http://127.0.0.1:3000', 'http://127.0.0.1:3000'],
      // IPv6 keeps its brackets -- they are part of the host in an origin --
      // and the expanded form compresses to the same key as ::1.
      ['http://[0:0:0:0:0:0:0:1]', 'http://[::1]'],
      ['http://[::1]', 'http://[::1]'],
      ['http://[::1]:8080', 'http://[::1]:8080']
    ])('%s -> %s', (input, expected) => {
      expect(originFromUrl(input)).toBe(expected)
    })
  })

  // The rejections below are the whole reason this function is not one line.
  describe('schemes whose URL.origin is the STRING "null" are rejected', () => {
    it.each([
      'file:///etc/passwd',
      'file://C:/Windows/System32',
      'data:text/html,<script>alert(1)</script>',
      'about:blank',
      'about:srcdoc',
      'javascript:alert(1)',
      'magnet:?xt=urn:btih:0123456789abcdef',
      'chrome://settings',
      'orivon://app'
    ])('%s -> null', (input) => {
      // The bug being closed: URL.origin returns the four-character string
      // "null" for all of these. It is falsy-looking and is not falsy, it is a
      // valid object key and a valid directory name, and returning it unchecked
      // would give every opaque URL in the browser ONE shared storage domain
      // and ONE grant ledger entry.
      expect(new URL(input).origin).toBe('null')
      expect(originFromUrl(input)).toBeNull()
      expect(originFromUrl(input)).not.toBe('null')
    })
  })

  describe('schemes whose URL.origin looks entirely legitimate are still rejected', () => {
    it.each([
      // security-model.md T13b requires blob: be rejected outright -- but its
      // origin is inherited and real, so a denylist naming file: and data:
      // reads as complete and lets this straight through.
      'blob:https://x.example/6b7f9e1c-0000-4000-8000-000000000000',
      'ws://x.example',
      'wss://x.example/socket',
      'ftp://x.example/pub'
    ])('%s -> null', (input) => {
      expect(new URL(input).origin).not.toBe('null')
      expect(originFromUrl(input)).toBeNull()
    })
  })

  describe('hosts with an empty DNS label are rejected rather than repaired', () => {
    // Stripping more than the single root label would map an unresolvable name
    // onto a resolvable one -- which is the origin collapse this whole file
    // exists to prevent, performed by the code meant to prevent it.
    it.each(['https://.', 'https://.x.example', 'https://a..b.example', 'https://x.example..'])(
      '%s -> null',
      (input) => {
        expect(originFromUrl(input)).toBeNull()
      }
    )
  })

  describe('unparseable input is rejected', () => {
    it.each(['', '   ', 'not a url', 'x.example', '//x.example', 'https://', 'https://x.example:99999'])(
      '%s -> null',
      (input) => {
        expect(originFromUrl(input)).toBeNull()
      }
    )
  })

  describe('the returned origin is bounded', () => {
    // The origin becomes a session-partition name, a grant-ledger key and the
    // input to the sha256 that names a storage directory (T13b). An unbounded
    // one is a megabyte-long string threaded through all three. A real DNS
    // name cannot exceed 253 characters, so nothing legitimate is refused.
    it('a host longer than DNS permits is rejected, not returned', () => {
      const host = `${'a'.repeat(63)}.`.repeat(4) + 'example'
      expect(host.length).toBeGreaterThan(253)
      expect(originFromUrl(`https://${host}/`)).toBeNull()
    })

    it('a host at the DNS limit is still accepted', () => {
      // 49 labels of 4 chars ("abc.") = 196, plus "example" = 203 characters.
      const host = 'abc.'.repeat(49) + 'example'
      expect(host.length).toBeLessThanOrEqual(253)
      expect(originFromUrl(`https://${host}/`)).toBe(`https://${host}`)
    })

    it('a megabyte of host is rejected without building a megabyte of key', () => {
      expect(originFromUrl(`https://${'a'.repeat(1_000_000)}/`)).toBeNull()
    })
  })
})

// A23/T13c: never persist a grant for a loopback or plain-http origin. A
// local-file key (an exact file: path) persists like a website's.
describe('isPersistableOrigin', () => {
  describe('refused', () => {
    it.each([
      'http://x.example', // plain http, otherwise ordinary
      'http://127.0.0.1:8080', // loopback IPv4, plain http
      'https://127.0.0.1:8080', // loopback IPv4, even over https
      'http://[::1]:9000',
      'https://[::1]:9000', // loopback IPv6, even over https
      'http://localhost:3000',
      'https://localhost', // the reserved name, even over https
      'https://0177.0.0.1', // octal loopback -- same address, different spelling
      'https://2130706433', // decimal loopback -- same address, third spelling
      // The "unspecified" addresses. classifyAddress calls these
      // 'unspecified', not 'loopback', so a loopback-only check lets them
      // through -- and connecting to 0.0.0.0 reaches 127.0.0.1 on Linux and
      // macOS, which is the whole of what T13c cares about here.
      'https://0.0.0.0',
      'https://0.0.0.0:8443',
      'https://[::]',
      // RFC 6761 SS6.3 reserves the WHOLE .localhost namespace for loopback,
      // not just the bare name, and Chromium honours the subtree. An exact
      // `hostname === 'localhost'` check misses every subdomain of it.
      'https://app.localhost',
      'https://foo.bar.localhost'
    ])('%s', (origin) => {
      const canonical = originFromUrl(origin)
      expect(canonical).not.toBeNull()
      expect(isPersistableOrigin(canonical as string)).toBe(false)
    })

    // Defence in depth, not the documented contract: this function's
    // precondition is an already-canonical origin, and `originFromUrl`
    // strips the root label before one ever gets here. Running the host
    // through the same canonicalisation anyway costs nothing and means a
    // caller that skips that step cannot spell its way past the check.
    it.each([
      'https://localhost.',
      'https://app.localhost.'
    ])('%s (un-canonicalised, trailing root label)', (origin) => {
      expect(isPersistableOrigin(origin)).toBe(false)
    })
  })

  describe('allowed', () => {
    it.each([
      'https://x.example',
      'https://x.example:8443',
      'https://93.184.216.34', // an ordinary PUBLIC IP literal -- T13c names loopback specifically, not every non-hostname origin
      // The .localhost refusal is a namespace check, not a substring one.
      // These are ordinary registrable names that merely read like it, and
      // refusing them would silently downgrade real apps to session-only
      // grants.
      'https://localhost.example',
      'https://mylocalhost',
      'https://notlocalhost.example'
    ])('%s', (origin) => {
      const canonical = originFromUrl(origin)
      expect(canonical).not.toBeNull()
      expect(isPersistableOrigin(canonical as string)).toBe(true)
    })
  })

  it('a private (non-loopback) LAN address over https is not refused by this check -- T13c names loopback, not the wider private range T12 blocks for a different reason', () => {
    expect(isPersistableOrigin('https://192.168.1.5')).toBe(true)
  })

  it('an unparseable string is refused rather than throwing', () => {
    expect(isPersistableOrigin('not a url')).toBe(false)
  })
})

describe('isLoopbackHost', () => {
  it('accepts every loopback literal, in the bracketed form URL.hostname gives IPv6', () => {
    for (const host of ['127.0.0.1', '127.0.0.2', '127.255.255.254', '[::1]', '::1']) {
      expect(isLoopbackHost(host)).toBe(true)
    }
  })

  it('accepts the whole localhost namespace, which Chromium resolves to loopback without DNS', () => {
    for (const host of ['localhost', 'app.localhost']) {
      expect(isLoopbackHost(host)).toBe(true)
    }
  })

  it('refuses every other host, private and unspecified ranges included', () => {
    for (const host of ['example.com', 'localhost.example.com', '10.0.0.5', '192.168.1.9', '169.254.169.254', '0.0.0.0', '[::]', '']) {
      expect(isLoopbackHost(host)).toBe(false)
    }
  })
})

describe('originFromSenderFrame', () => {
  // security-model.md T3. The broker's only source of caller identity. If this
  // can be influenced by the renderer, every other control in the project is
  // decoration: a compromised renderer names any origin it likes and inherits
  // that app's grants, files and identity key.
  //
  // BOTH FIELDS ARE READ, and they must agree. Neither is sufficient alone,
  // and each covers the other's blind spot:
  //
  //   - `url` alone cannot see an OPAQUE origin. A top-level document served
  //     with `Content-Security-Policy: sandbox`, or a sandboxed iframe, keeps
  //     its ordinary https URL while Chromium gives it no origin at all --
  //     verified against real Electron 44, which reports
  //     url 'http://127.0.0.1:PORT/sandboxed' with origin 'null'. T13b
  //     requires opaque origins be rejected OUTRIGHT, and the URL does not
  //     carry the fact.
  //   - `origin` alone cannot see a borrowed origin. `blob:https://x.example/u`
  //     serialises to the real `https://x.example`, and an about:blank child
  //     frame inherits its parent's origin while its url is ''. Both are
  //     origins T13b wants refused, and the origin field reports them as
  //     perfectly ordinary.
  //
  // Note that NEITHER field is renderer-supplied: Electron computes both in
  // the browser process (`WebFrameMain` -> `GetLastCommittedURL()` and the
  // RFC 6454 serialisation of `GetLastCommittedOrigin()`). What T3 forbids
  // trusting is an origin the renderer puts in the IPC PAYLOAD -- which this
  // function cannot see and must never be handed.
  describe('the url and the frame origin must agree', () => {
    it('a frame whose origin disagrees with its url is denied', () => {
      // Electron cannot produce this for an ordinary frame, so it means
      // either an opaque/borrowed origin or an assumption of ours has broken.
      // Both answers are denial.
      expect(
        originFromSenderFrame({
          url: 'https://real.example/app/index.html',
          origin: 'https://attacker.example'
        })
      ).toBeNull()
    })

    it('an origin field agreeing with url yields that origin', () => {
      expect(
        originFromSenderFrame({ url: 'https://x.example:8443/p', origin: 'https://x.example:8443' })
      ).toBe('https://x.example:8443')
    })

    it('normalises exactly as originFromUrl does -- one definition, not two', () => {
      // A second normalisation path here would be a second origin definition,
      // and the two would drift. The origin field carries what Chromium would
      // report for this url: lowercased, userinfo stripped, default port
      // omitted, trailing dot KEPT.
      expect(
        originFromSenderFrame({ url: 'https://USER:pw@X.Example.:443/P', origin: 'https://x.example.' })
      ).toBe(originFromUrl('https://x.example'))
    })

    it('a trailing-dot url still agrees with the browser origin that keeps the dot', () => {
      // A14 (owner, 2026-08-26): we strip the root label, Chromium does not.
      // The agreement check must compare CANONICAL origins, or every
      // trailing-dot app is denied outright by our own deviation.
      expect(
        originFromSenderFrame({ url: 'https://x.example./p', origin: 'https://x.example.' })
      ).toBe('https://x.example')
    })
  })

  describe('opaque origins are rejected outright (T13b)', () => {
    it("a sandboxed frame -- ordinary url, origin 'null' -- is denied", () => {
      // THE assertion this file exists for. Verified against real Electron 44:
      // a top-level document served with `CSP: sandbox allow-scripts` reports
      // an unchanged http(s) url and the four-character origin 'null'.
      // Deriving from the url alone hands it the embedding app's entire grant
      // set -- tcp.connect ["*:*"], fs, and the identity key.
      expect(
        originFromSenderFrame({
          url: 'https://torrent.orivon.app/widget.html',
          origin: 'null'
        })
      ).toBeNull()
    })

    it('an empty origin string is denied', () => {
      expect(
        originFromSenderFrame({ url: 'https://x.example/p', origin: '' })
      ).toBeNull()
    })

    it('a frame whose origin getter throws denies instead of crashing', () => {
      const disposed: SenderFrameLike = {
        url: 'https://x.example/p',
        get origin (): string {
          throw new Error('Render frame was disposed before WebFrameMain could be accessed')
        }
      }

      expect(originFromSenderFrame(disposed)).toBeNull()
    })

    it('a non-string origin denies instead of being coerced', () => {
      // The type is a claim about a value crossing from Electron at runtime.
      expect(
        originFromSenderFrame({ url: 'https://x.example/p', origin: 42 } as unknown as SenderFrameLike)
      ).toBeNull()
      expect(
        originFromSenderFrame({ url: 'https://x.example/p', origin: null } as unknown as SenderFrameLike)
      ).toBeNull()
    })
  })

  describe('the origin field is never a FALLBACK for a missing url', () => {
    // Guards a specific plausible edit: `url.length > 0 ? url : frame.origin`,
    // added in good faith as defensive handling for an unbound frame. It
    // reintroduces T3 wholesale, and before these rows the entire suite still
    // passed with it in place.
    it('an unbound frame carrying an attacker origin is denied, not promoted', () => {
      expect(
        originFromSenderFrame({ url: '', origin: 'https://attacker.example' })
      ).toBeNull()
    })

    it('a frame with no url but a valid-looking origin is denied', () => {
      expect(
        originFromSenderFrame({ origin: 'https://torrent.orivon.app' } as SenderFrameLike)
      ).toBeNull()
    })

    it('an about:blank frame does not fall back to its inherited origin', () => {
      // The case that makes reading `origin` alone wrong: Electron reports the
      // PARENT's origin here while the url stays about:blank.
      expect(
        originFromSenderFrame({ url: 'about:blank', origin: 'https://torrent.orivon.app' })
      ).toBeNull()
    })
  })

  describe('unbound frames are rejected', () => {
    // Each row carries the origin Chromium actually reports for that url, so a
    // row proves the rejection rather than passing because a field is absent.
    it.each<[string, SenderFrameLike | null | undefined]>([
      ['null (event.senderFrame can be null)', null],
      ['undefined', undefined],
      ['no url property', {}],
      ['no origin property -- a frame that cannot state its own origin', { url: 'https://x.example/p' }],
      ['never navigated -- url is empty', { url: '', origin: '' }],
      // about:blank and about:srcdoc INHERIT an origin on the web platform.
      // Inheriting a document origin is fine; inheriting a capability grant is
      // not, so they get no origin here (security-model.md T13b).
      ['about:blank', { url: 'about:blank', origin: 'null' }],
      ['about:srcdoc', { url: 'about:srcdoc', origin: 'null' }],
      ['a data: frame', { url: 'data:text/html,<script>1</script>', origin: 'null' }],
      ['a file: frame', { url: 'file:///home/user/evil.html', origin: 'file://' }],
      // blob: is the case the origin field alone would wave through: Chromium
      // reports the real origin for it.
      ['a blob: frame', { url: 'blob:https://x.example/uuid', origin: 'https://x.example' }]
    ])('%s -> null', (_label, frame) => {
      expect(originFromSenderFrame(frame)).toBeNull()
    })

    it('a disposed frame denies instead of crashing the broker', () => {
      // Electron throws on property access once the render frame is gone, and
      // T3's own correction notes an async handler can resolve after the frame
      // is detached. Denial is the answer; an exception out of the origin
      // check takes the IPC handler with it.
      const disposed: SenderFrameLike = {
        get url (): string {
          throw new Error('Render frame was disposed before WebFrameMain could be accessed')
        }
      }

      expect(originFromSenderFrame(disposed)).toBeNull()
    })

    it('a non-string url denies instead of throwing', () => {
      // The type is a claim about a value that crosses from Electron at
      // runtime, not a guarantee about it.
      expect(originFromSenderFrame({ url: 42 } as unknown as SenderFrameLike)).toBeNull()
      expect(originFromSenderFrame({ url: null } as unknown as SenderFrameLike)).toBeNull()
    })
  })
})

describe('isLocalhostName', () => {
  it('recognises the bare label and the whole .localhost namespace', () => {
    expect(isLocalhostName('localhost')).toBe(true)
    expect(isLocalhostName('app.localhost')).toBe(true)
    expect(isLocalhostName('deep.sub.localhost')).toBe(true)
    expect(isLocalhostName('example.com')).toBe(false)
    expect(isLocalhostName('notlocalhost')).toBe(false)
  })

  // URL.hostname lowercases on its own, so this is defence in depth for any
  // future caller that reaches isLocalhostName with something other than a
  // real URL's hostname.
  it('is case-insensitive', () => {
    expect(isLocalhostName('LOCALHOST')).toBe(true)
    expect(isLocalhostName('App.LocalHost')).toBe(true)
  })

  // `new URL('https://localhost.').hostname` is `'localhost.'`, trailing dot
  // kept, and neither `=== 'localhost'` nor `.endsWith('.localhost')` alone
  // recognises it: without normalising first, `webContextOriginRejection`
  // would accept a loopback-namespace origin T12 and RFC 6761 refuse.
  it('recognises a trailing root-label dot', () => {
    expect(isLocalhostName('localhost.')).toBe(true)
    expect(isLocalhostName('app.localhost.')).toBe(true)
  })
})

describe('a local file is an origin of its own', () => {
  describe('localFileKey', () => {
    it.each<[string, string]>([
      ['file:///home/u/app/index.html', 'file:///home/u/app/index.html'],
      ['file:///home/u/app/index.html?q=1#frag', 'file:///home/u/app/index.html'],
      ['file:///home/u/a%20b.html', 'file:///home/u/a%20b.html'],
      ['file:///home/u/x/../app/index.html', 'file:///home/u/app/index.html'],
      ['file:///C:/Users/u/app/index.html', 'file:///C:/Users/u/app/index.html']
    ])('%s -> %s', (input, expected) => {
      expect(localFileKey(input)).toBe(expected)
    })

    it('keys two siblings, and a moved file, differently', () => {
      expect(localFileKey('file:///d/a.html')).not.toBe(localFileKey('file:///d/b.html'))
      expect(localFileKey('file:///d/a.html')).not.toBe(localFileKey('file:///e/a.html'))
    })

    it.each([
      ['a host', 'file://server/share/a.html'],
      ['a UNC-shaped path', 'file:////server/share/a.html'],
      ['a web URL', 'https://x.example/a.html'],
      ['a blob', 'blob:file:///d/a.html'],
      ['text that is not a URL', 'not a url'],
      ['the empty string', '']
    ])('refuses %s', (_name, input) => {
      expect(localFileKey(input)).toBeNull()
    })

    it('reads file://localhost/ as the empty host, the way the URL parser and Chromium do', () => {
      expect(localFileKey('file://localhost/d/a.html')).toBe('file:///d/a.html')
    })

    it('refuses a key over 2,048 characters', () => {
      expect(localFileKey(`file:///${'a'.repeat(2040)}`)?.length).toBe(2048)
      expect(localFileKey(`file:///${'a'.repeat(2041)}`)).toBeNull()
    })

    it('is persistable, as a website origin is', () => {
      expect(isPersistableOrigin('file:///d/a.html')).toBe(true)
      expect(isPersistableOrigin('file:///C:/Users/u/a.html')).toBe(true)
    })

    it('is not persistable when it is not exactly a key: a host, a query, a fragment, a // path', () => {
      for (const notAKey of ['file://server/share/a.html', 'file:///d/a.html?x=1', 'file:///d/a.html#f', 'file:////server/share/a.html', 'file:///d/../a.html']) {
        expect(isPersistableOrigin(notAKey)).toBe(false)
      }
    })

    it('is recognised by isLocalFileKey and nothing else is', () => {
      expect(isLocalFileKey('file:///d/a.html')).toBe(true)
      expect(isLocalFileKey('https://x.example')).toBe(false)
      expect(isLocalFileKey('file://server/a.html')).toBe(false)
    })
  })

  describe('isolationKeyFromUrl', () => {
    it('is the web origin for a web URL and the file key for a file URL', () => {
      expect(isolationKeyFromUrl('https://x.example/a?b')).toBe('https://x.example')
      expect(isolationKeyFromUrl('file:///d/a.html#x')).toBe('file:///d/a.html')
      expect(isolationKeyFromUrl('chrome-extension://abc/a.html')).toBeNull()
    })

    it('leaves originFromUrl refusing file:, so a caller not yet switched fails closed', () => {
      expect(originFromUrl('file:///d/a.html')).toBeNull()
    })
  })

  describe('callerKeyFromSenderFrame', () => {
    const file = { url: 'file:///d/a.html?x=1', origin: 'file://' }

    it('accepts a file document whose frame origin is the file origin', () => {
      expect(callerKeyFromSenderFrame(file)).toBe('file:///d/a.html')
    })

    it('still accepts a web frame exactly as originFromSenderFrame does', () => {
      expect(callerKeyFromSenderFrame({ url: 'https://x.example/p', origin: 'https://x.example' })).toBe('https://x.example')
    })

    it('denies a sandboxed (opaque) file document', () => {
      expect(callerKeyFromSenderFrame({ url: 'file:///d/a.html', origin: 'null' })).toBeNull()
    })

    it('denies a file URL whose frame claims a web origin, and the reverse', () => {
      expect(callerKeyFromSenderFrame({ url: 'file:///d/a.html', origin: 'https://x.example' })).toBeNull()
      expect(callerKeyFromSenderFrame({ url: 'https://x.example/', origin: 'file://' })).toBeNull()
    })

    it('spells a reserved principal key as one, and no site or local file key', () => {
      for (const key of ['internal:browser', 'internal:verifier', 'internal:passwords', 'internal:wallet', 'internal:payments', 'internal:ethfs', 'integration:https://bisq.eth#node', 'internal:', 'chrome-extension://abcdefghijklmnopabcdefghijklmnop']) expect(isReservedPrincipalKey(key)).toBe(true)
      for (const key of ['https://bisq.eth', 'http://127.0.0.1:8080', 'file:///home/u/a.html', 'Internal:browser', ' internal:browser']) expect(isReservedPrincipalKey(key)).toBe(false)
    })

    it('never speaks for an internal or integration principal, whatever the frame claims', () => {
      for (const key of ['internal:browser', 'internal:verifier', 'internal:passwords', 'internal:wallet', 'internal:payments', 'internal:ethfs', 'integration:https://bisq.eth#node']) {
        expect(callerKeyFromSenderFrame({ url: key, origin: key })).toBeNull()
        expect(callerKeyFromSenderFrame({ url: `https://x.example/${key}`, origin: key })).toBeNull()
        expect(callerKeyFromSenderFrame({ url: key, origin: 'file://' })).toBeNull()
      }
    })

    it('denies a host, an over-long path, a missing field and a disposed frame', () => {
      expect(callerKeyFromSenderFrame({ url: 'file://server/a.html', origin: 'file://' })).toBeNull()
      expect(callerKeyFromSenderFrame({ url: `file:///${'a'.repeat(2100)}`, origin: 'file://' })).toBeNull()
      expect(callerKeyFromSenderFrame({ url: 'file:///d/a.html' })).toBeNull()
      expect(callerKeyFromSenderFrame(null)).toBeNull()
      const disposed = { get url (): string { throw new Error('disposed') }, origin: 'file://' }
      expect(callerKeyFromSenderFrame(disposed)).toBeNull()
    })

    it('leaves originFromSenderFrame refusing a file frame', () => {
      expect(originFromSenderFrame(file)).toBeNull()
    })
  })
})

describe('extensionPrincipalOf', () => {
  const ID = 'abcdefghijklmnopabcdefghijklmnop'
  const popup: SenderFrameLike = { url: `chrome-extension://${ID}/popup.html`, origin: `chrome-extension://${ID}` }
  const running = (id: string): boolean => id === ID

  it('names the extension for the top frame of its own page while it runs', () => {
    expect(extensionPrincipalOf(popup, { mainFrame: popup }, running)).toBe(`chrome-extension://${ID}`)
    const withQuery = { url: `chrome-extension://${ID}/options.html?tab=1#top`, origin: `chrome-extension://${ID}` }
    expect(extensionPrincipalOf(withQuery, { mainFrame: withQuery }, running)).toBe(`chrome-extension://${ID}`)
  })

  it('refuses a frame that is not the top frame of its WebContents', () => {
    expect(extensionPrincipalOf(popup, { mainFrame: {} }, running)).toBeNull()
    expect(extensionPrincipalOf(popup, undefined, running)).toBeNull()
    expect(extensionPrincipalOf(null, { mainFrame: null }, running)).toBeNull()
  })

  it('refuses an extension that is not running, and one the browser does not know', () => {
    expect(extensionPrincipalOf(popup, { mainFrame: popup }, () => false)).toBeNull()
    const other = { url: 'chrome-extension://ponmlkjihgfedcbaponmlkjihgfedcba/p.html', origin: 'chrome-extension://ponmlkjihgfedcbaponmlkjihgfedcba' }
    expect(extensionPrincipalOf(other, { mainFrame: other }, running)).toBeNull()
  })

  it('refuses a page whose origin Chromium reports as opaque, or as another one', () => {
    for (const origin of ['null', 'https://x.example', 'chrome-extension://ponmlkjihgfedcbaponmlkjihgfedcba', `chrome-extension://${ID}/`, '']) {
      const frame = { url: popup.url, origin }
      expect(extensionPrincipalOf(frame, { mainFrame: frame }, running)).toBeNull()
    }
    const unreported = { url: popup.url }
    expect(extensionPrincipalOf(unreported, { mainFrame: unreported }, running)).toBeNull()
  })

  it('refuses a web page that claims the extension origin, and a url that only looks like one', () => {
    const claims = { url: 'https://evil.example/', origin: `chrome-extension://${ID}` }
    expect(extensionPrincipalOf(claims, { mainFrame: claims }, running)).toBeNull()
    for (const url of [`https://evil.example/chrome-extension://${ID}/p.html`, `chrome-extension://${ID}@evil.example/p.html`, `chrome-extension://user:pw@${ID}/p.html`, `chrome-extension://${ID}:81/p.html`, `chrome-extension://${ID.toUpperCase()}/p.html`, `blob:chrome-extension://${ID}/uuid`, `chrome-extension://${ID}.evil.example/p.html`, 'chrome-extension://', 'not a url']) {
      const frame = { url, origin: `chrome-extension://${ID}` }
      expect(extensionPrincipalOf(frame, { mainFrame: frame }, running)).toBeNull()
    }
  })

  it('refuses a disposed frame instead of throwing', () => {
    const disposed = { get url (): string { throw new Error('disposed') }, origin: `chrome-extension://${ID}` }
    expect(extensionPrincipalOf(disposed, { mainFrame: disposed }, running)).toBeNull()
  })

  it('is never what callerKeyFromSenderFrame answers: a frame of an extension speaks for no site', () => {
    expect(callerKeyFromSenderFrame(popup)).toBeNull()
  })
})

// A page nothing on the network can rewrite: the line orivon.pay draws, as a browser draws the line of a secure context.
describe('isSecurePageOrigin', () => {
  it.each([
    'https://x.example', 'https://x.example:8443', 'https://93.184.216.34', 'https://127.0.0.1:8443',
    'http://127.0.0.1:3000', 'http://127.1.2.3', 'http://[::1]:9000', 'http://localhost:3000', 'http://app.localhost', 'http://app.localhost.:80',
    'file:///home/person/page.html'
  ])('%s is secure', (origin) => {
    const canonical = originFromUrl(origin) ?? localFileKey(origin)
    expect(canonical).not.toBeNull()
    expect(isSecurePageOrigin(canonical as string)).toBe(true)
  })

  it.each([
    'http://shop.example', 'http://shop.example:8080', 'http://93.184.216.34', 'http://192.168.1.5', 'http://0.0.0.0:3000', 'http://[::]',
    'http://localhost.example', 'http://mylocalhost', 'http://uses.test:4000'
  ])('%s is not', (origin) => {
    const canonical = originFromUrl(origin)
    expect(canonical).not.toBeNull()
    expect(isSecurePageOrigin(canonical as string)).toBe(false)
  })

  it('refuses a string that is no origin, and any other scheme', () => {
    for (const origin of ['not a url', '', 'ftp://x.example', 'chrome-extension://abcdefghijklmnopabcdefghijklmnop', 'file://host/share/x.html', 'null']) expect(isSecurePageOrigin(origin), origin).toBe(false)
  })
})
