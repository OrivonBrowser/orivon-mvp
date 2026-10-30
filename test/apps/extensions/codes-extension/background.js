// A service worker is not given window.orivon: it reports what it finds.
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message === null || typeof message !== 'object' || message.cmd !== 'orivon-in-worker') return false
  sendResponse({ orivon: typeof self.orivon })
  return false
})
