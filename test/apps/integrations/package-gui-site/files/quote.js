// The node that answers the quote code with a fixed figure, so a spec can tell a call that reached it from one that did not.
window.orivonIntegration.provide('__QUOTE__', {
  price: async (_context, name) => ({ usd: name === 'first-item' ? '12.50' : '1.00', at: Date.now() })
})
