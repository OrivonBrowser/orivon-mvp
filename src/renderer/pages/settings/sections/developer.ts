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
      help: "Off by default, for developers. When on, the wallet can read and send on Sepolia and Hoodi. Each network gets a Helios light client of its own, started the first time it is used and using about 150 to 200 MB of memory until it stops, and asks Orivon's test network servers, never the ones set under Web3. Sepolia's servers publish the updates a light client needs only every few minutes, so a Sepolia read can answer that it is not up to date yet and need another try. Test coins have no value. Turn it off to stop them and free the memory.",
      keywords: ['ethereum', 'sepolia', 'hoodi', 'testnet', 'test network', 'wallet', 'light client', 'helios', 'faucet'],
      control: { type: 'toggle', key: 'developer.ethTestnets' }
    },
    {
      id: 'developer-unpacked',
      label: 'Unpacked integrations',
      help: 'Load an integration from a folder on this computer, through the normal install. For developers.',
      keywords: ['integration', 'folder', 'sdk', 'unpacked', 'local', 'load', 'reload', 'test'],
      control: { type: 'toggle', key: 'developer.unpackedIntegrations' }
    },
    {
      id: 'developer-mode',
      label: 'Developer mode',
      help: 'Set from outside the browser, never from a page or from here. A page on this computer\'s own address (127.0.0.1 or localhost) that links its manifest is asked about, and what you allow lasts until Orivon closes, whether this is on or off. When on, a .eth name that points at this computer is treated the same way over plain http, and the shell\'s own pages can be inspected.',
      keywords: ['local', 'loopback', 'localhost', 'testing', 'override'],
      control: { type: 'info', text: (state) => state.about?.developerMode === true ? 'On' : 'Off' }
    }
  ]
}
