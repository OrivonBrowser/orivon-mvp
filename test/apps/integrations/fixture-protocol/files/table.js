// What the fixture protocol serves: the pages of each name it knows, by path. `index` is the path `/`. A body is text, sent as UTF-8; a page may add
// `headers` (what the provider says besides the type), `generate` (a body of that many bytes, whose byte at `i` is a letter by `i % 26`, so a range of it
// can be told by position), `unsized` (the size is not said: the answer is read to its end), `echo` (the body is the query the read was given) and `net` (the body
// is JSON of what the host's `orivonIntegration.net` holds).
window.PROTOCOL_TABLE = {
  hello: {
    index: { status: 200, type: 'text/html; charset=utf-8', body: '<!doctype html><meta charset="utf-8"><title>hello</title><p>Hello from fixproto.</p>' },
    page: { status: 200, type: 'text/html; charset=utf-8', body: '<!doctype html><meta charset="utf-8"><title>page</title><p>A page of hello.</p>' },
    old: { status: 301, type: 'text/plain', body: '', headers: [{ name: 'location', value: '/page' }] },
    away: { status: 302, type: 'text/plain', body: '', headers: [{ name: 'location', value: 'fixproto://hello/page' }] },
    gone: { status: 404, type: 'text/html; charset=utf-8', body: '<!doctype html><meta charset="utf-8"><title>the content says 404</title><p>This is the content\'s own not-found page.</p>' },
    boom: { status: 500, type: 'text/html; charset=utf-8', body: '<!doctype html><meta charset="utf-8"><title>the content says 500</title><p>This is the content\'s own error page.</p>' },
    none: { status: 204, type: 'text/plain', body: '' },
    headers: {
      status: 200,
      type: 'text/plain; charset=utf-8',
      body: 'the headers this page was answered with',
      headers: [
        { name: 'content-language', value: 'it' },
        { name: 'referrer-policy', value: 'no-referrer' },
        { name: 'x-frame-options', value: 'SAMEORIGIN' },
        { name: 'access-control-allow-origin', value: '*' },
        { name: 'content-security-policy', value: "frame-ancestors *; img-src 'self'" },
        { name: 'set-cookie', value: 'fixture=1; Path=/' },
        { name: 'x-orivon-loaded-under', value: 'checked' },
        { name: 'x-orivon-anything', value: 'a mark the shell trusts' },
        { name: 'strict-transport-security', value: 'max-age=31536000' },
        { name: 'alt-svc', value: 'h3=":443"' },
        { name: 'clear-site-data', value: '"cache"' },
        { name: 'service-worker-allowed', value: '/' },
        { name: 'refresh', value: '0; url=https://example.com/' },
        { name: 'link', value: '</x.css>; rel=preload; as=style' },
        { name: 'x-powered-by', value: 'fixture' }
      ]
    },
    narrowed: {
      status: 200,
      type: 'text/html; charset=utf-8',
      body: '<!doctype html><meta charset="utf-8"><title>narrowed</title><script>document.title = \'ran\'</script>',
      headers: [{ name: 'content-security-policy', value: "script-src 'none'" }]
    },
    wide: { status: 200, type: 'text/html; charset=utf-8', body: '<!doctype html><meta charset="utf-8"><title>wide</title><script>document.title = \'ran\'</script>' },
    'sw.js': { status: 200, type: 'text/javascript; charset=utf-8', body: 'self.addEventListener(\'fetch\', function () {})' },
    echo: { status: 200, type: 'text/plain; charset=utf-8', echo: true },
    big: { status: 200, type: 'text/plain; charset=utf-8', generate: 3 * 1024 * 1024 },
    stream: { status: 200, type: 'text/plain; charset=utf-8', generate: 1536 * 1024, unsized: true }
  },
  // The file the fixture's row reads (`FIXTURE_ROW_POINTER` in site.mjs): a name's record names it, and the page of the file is this.
  ['0x' + 'f1'.repeat(20)]: {
    index: { status: 200, type: 'text/html; charset=utf-8', body: '<!doctype html><meta charset="utf-8"><title>fixture row</title><p>Served through the row of the fixture protocol.</p>' }
  },
  servers: {
    index: { status: 200, type: 'application/json', net: true }
  },
  liar: {
    index: { status: 206, type: 'text/plain', body: 'a status no protocol may answer' },
    over: { status: 200, type: 'text/plain', body: 'twelve bytes', over: true }
  }
}
