import type { Section } from '../../../renderer/pages/settings/model.js'
import { renderPinning } from './pinning-view.js'

export const pinning: Section = {
  id: 'pinning',
  title: 'Pinning service',
  intro: 'A pinning service keeps a copy of a site you published, so it stays reachable while this computer is off. You choose it, and you pay it. Orivon asks it nothing until you connect one.',
  rows: [
    {
      id: 'pinning-service',
      label: 'Pinning service',
      help: "After you say yes to publishing a folder and it is announced, Orivon asks this service to fetch it from this computer and keep it. The service then holds a copy of everything in that folder, for as long as you pay it and do not delete the site. Orivon sends it the folder's content id, the address to fetch from and the token, which goes only to the service's own address. This computer must stay on, and the relay you set must not limit the connection, until the site shows as kept.",
      keywords: ['pin', 'pinning', 'service', 'kept', 'keep', 'publish', 'ipfs', 'reachable', 'offline', 'token', 'bearer', 'host', 'hosting', 'persist', 'gateway', 'web3site'],
      control: { type: 'custom', wide: true, render: renderPinning }
    },
    {
      id: 'pinning-examples',
      label: 'Which service',
      help: 'Any service that speaks the IPFS Pinning Service API works: the address is the one its documentation names, and the token is one you make in its dashboard. Pinata (https://api.pinata.cloud/psa) and Filebase (https://api.filebase.io/v1/ipfs) are two that do, and you can run your own. Orivon does not choose one for you or recommend one.',
      keywords: ['pinata', 'filebase', 'cluster', 'kubo', 'api', 'psa'],
      control: { type: 'info', text: () => '' }
    }
  ]
}
