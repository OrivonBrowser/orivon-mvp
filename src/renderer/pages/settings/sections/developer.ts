import type { Section } from '../model.js'

export const developer: Section = {
  id: 'developer',
  title: 'Developer',
  rows: [
    {
      id: 'developer-tools',
      label: 'Developer tools',
      help: 'Open them on any page with F12 or Ctrl+Shift+I, or with Inspect in a page\'s menu. On a Web3site that has been given permissions, the first time asks you to confirm, because anything typed into its console acts with those permissions.',
      keywords: ['devtools', 'inspect', 'console', 'debug', 'f12', 'element', 'network'],
      control: { type: 'toggle', key: 'developer.tools' }
    },
    {
      id: 'developer-dock',
      label: 'Where they open',
      keywords: ['dock', 'window', 'side', 'bottom', 'detach', 'undock'],
      control: {
        type: 'choice',
        key: 'developer.dock',
        options: [
          { value: 'right', label: 'Beside the page' },
          { value: 'bottom', label: 'Under the page' },
          { value: 'undocked', label: 'In a window of their own' }
        ]
      },
      visible: (state) => state.value('developer.tools') === true
    },
    {
      id: 'developer-eth-testnets',
      label: 'Ethereum test networks in the wallet (Sepolia, Hoodi)',
      help: "Off by default, for developers. When on, the wallet can read and send on Hoodi, and on Sepolia when its light client can start. Each network gets a light client of its own, started the first time it is used and using about 150 to 200 MB of memory until it stops, and asks Orivon's test network servers, never the ones set under Web3. Sepolia's servers give what its light client needs only for about a minute every few minutes, so a Sepolia read may answer that it cannot start; switching this off and on again tries again. Test coins have no value. Turn it off to stop them and free the memory.",
      keywords: ['ethereum', 'sepolia', 'hoodi', 'testnet', 'test network', 'wallet', 'light client', 'faucet'],
      control: { type: 'toggle', key: 'developer.ethTestnets' }
    },
    {
      id: 'developer-mode',
      label: 'Developer mode',
      help: 'Set from outside the browser, never from a page or from here. When on, a local address can be treated as a Web3site for testing, and the shell\'s own pages can be inspected.',
      keywords: ['local', 'loopback', 'localhost', 'testing', 'override'],
      control: { type: 'info', text: (state) => state.about?.developerMode === true ? 'On' : 'Off' }
    }
  ]
}
