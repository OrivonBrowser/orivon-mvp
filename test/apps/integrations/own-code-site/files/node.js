// A page that answers the standard the site defines, with a fixed figure, so a spec can tell a call that reached it from one that did not.
window.orivonIntegration.provide('__CODE__', {
  price: async (_context, name) => ({ usd: name === 'shop.og' ? '12.50' : '1.00', at: Date.now() })
})
