// Provides the site's code and holds the declared loopback port: every connection is answered with one page, and the path it asked for is kept in window.__served.
window.__served = []
window.orivonIntegration.provide('__CODE__', { ping: async () => 'pong' })

async function answer (connection) {
  try {
    const { value } = await connection.readable.getReader().read()
    if (value === undefined) return
    window.__served.push(new TextDecoder().decode(value).split(' ')[1])
    const body = '<!doctype html><title>Signed in</title><p>You can close this tab.</p>'
    const writer = connection.writable.getWriter()
    await writer.write(new TextEncoder().encode(`HTTP/1.1 200 OK\r\ncontent-type: text/html\r\ncontent-length: ${body.length}\r\nconnection: close\r\n\r\n${body}`))
    await writer.close()
  } finally {
    await connection.close()
  }
}

window.__listening = (async () => {
  const server = await window.orivonIntegration.net.listen({ port: __PORT__, scope: 'local' })
  const reader = server.connections.getReader()
  void (async () => {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return
      void answer(value).catch(() => {})
    }
  })()
  return server.localPort
})()
