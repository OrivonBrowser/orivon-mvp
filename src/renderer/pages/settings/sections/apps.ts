import type { Section } from '../model.js'
import type { Web3sitesPart } from '../web3sites/web3sites-part.js'

const WEB3SITE_WORDS = ['web3site', 'web3sites', 'site', 'sites', 'permissions', 'grants', 'revoke', 'switch', 'files', 'network', 'storage', 'access', 'folder', 'allow', 'app', 'apps']

export const apps: Section = {
  id: 'apps',
  title: 'Web3sites',
  intro: 'Web3sites you keep offline or let use permissions. A permission lasts until you switch it off; a switch applies at once.',
  rows: [
    {
      id: 'web3sites-kept',
      label: 'Kept on this computer',
      help: 'Their checked files stay here, so they open without the network.',
      group: 'Kept offline',
      keywords: [...WEB3SITE_WORDS, 'offline', 'kept', 'export', 'import', 'delete', 'backup'],
      control: { type: 'web3sites', list: 'kept' }
    },
    {
      id: 'web3sites-permissions',
      label: 'Loaded from the network',
      help: 'Sites you let use more than a web page may.',
      group: 'Using permissions',
      keywords: WEB3SITE_WORDS,
      control: { type: 'web3sites', list: 'permissions' }
    },
    {
      id: 'apps-identity',
      label: 'Identity key',
      help: 'Web3sites that ask for it can sign in as you with a key made for each of them. It is kept in your system\'s keyring, so it survives a restart, when there is one.',
      group: 'Using permissions',
      keywords: ['identity', 'key', 'keyring', 'keychain', 'secrets', 'sign', 'login'],
      control: {
        type: 'info',
        text: (state) => {
          switch (state.part<Web3sitesPart>('web3sites').identity) {
            case 'keychain': return 'Kept in your system\'s keyring'
            case 'session-only': return 'Made again each time Orivon starts: no keyring is available here, or this is a private window'
            case 'not-started': return 'Not started yet'
          }
        }
      }
    },
    {
      id: 'apps-extensions',
      label: 'Extensions',
      help: 'Manage your Chrome extensions: turn one off, remove it, or load one of your own.',
      keywords: ['extensions', 'chrome', 'addons', 'plugins', 'puzzle', 'crx', 'unpacked'],
      group: 'Extensions',
      control: { type: 'action', label: 'Open extensions', run: async (state) => { await state.openPage('integrations', '/type/extension') } }
    },
    {
      id: 'apps-extensions-pin-new',
      label: 'Pin new extensions to the toolbar',
      help: 'Extensions you add from now on get a toolbar button.',
      keywords: ['extensions', 'addons', 'plugins', 'puzzle', 'pin', 'toolbar', 'install'],
      group: 'Extensions',
      control: { type: 'toggle', key: 'extensions.pinInstalled' }
    }
  ]
}
