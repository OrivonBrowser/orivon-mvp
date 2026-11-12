// What the fixture protocol serves: the pages of each name it knows, by path. `index` is the path `/`. A body is text, sent as UTF-8.
window.PROTOCOL_TABLE = {
  hello: {
    index: { status: 200, type: 'text/html; charset=utf-8', body: '<!doctype html><meta charset="utf-8"><title>hello</title><p>Hello from fixproto.</p>' }
  }
}
