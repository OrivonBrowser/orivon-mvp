// The devices the Add step names, and what to do on each to show its connection code. Keystone 3 Pro is the one built and tried with;
// the others speak the same QR language and are accepted, and the page says Orivon has not tested them. The menu words are those the
// devices' own documents use; a device that words them otherwise is still read by what its code holds, never by the choice made here.

export const KEYSTONE = 'keystone'

export const DEVICES = Object.freeze([
  Object.freeze({
    id: KEYSTONE,
    name: 'Keystone 3 Pro',
    tested: true,
    steps: Object.freeze([
      'On the Keystone, open the menu and choose Connect Software Wallet.',
      'Choose OKX Wallet. Its code holds Ethereum and Bitcoin together, so one scan adds both. (MetaMask shows Ethereum alone and BlueWallet Bitcoin alone: each can be added on its own.)',
      'Keep the code on the screen, then press Scan its code.'
    ])
  }),
  Object.freeze({
    id: 'passport',
    name: 'Passport',
    tested: false,
    steps: Object.freeze([
      'On the Passport, choose Connect Wallet and pick Casa, which shows the Bitcoin wallet as a code this page can read. A Sparrow export is another format, which it cannot.',
      'Keep the code on the screen, then press Scan its code.'
    ])
  }),
  Object.freeze({
    id: 'jade',
    name: 'Jade',
    tested: false,
    steps: Object.freeze([
      'On the Jade, show the Bitcoin wallet\'s public key as a QR code, the one it shows a wallet that connects by QR.',
      'Keep the code on the screen, then press Scan its code.'
    ])
  }),
  Object.freeze({
    id: 'seedsigner',
    name: 'SeedSigner',
    tested: false,
    steps: Object.freeze([
      'On the SeedSigner, choose Export Xpub and pick a wallet that reads the account as an animated QR code (Sparrow or BlueWallet).',
      'Keep the code on the screen, then press Scan its code.'
    ])
  }),
  Object.freeze({
    id: 'krux',
    name: 'Krux',
    tested: false,
    steps: Object.freeze([
      'On the Krux, show the wallet\'s extended public key as a QR code.',
      'Keep the code on the screen, then press Scan its code.'
    ])
  }),
  Object.freeze({
    id: 'specter',
    name: 'Specter DIY',
    tested: false,
    steps: Object.freeze([
      'On the Specter DIY, show the wallet\'s public key export as a QR code.',
      'Keep the code on the screen, then press Scan its code.'
    ])
  })
])

/** The device with this id, or the first (Keystone). */
export const deviceById = (id) => DEVICES.find((device) => device.id === id) ?? DEVICES[0]

/** Whether a device calls itself a Keystone (by what its code says): the one kind that is shown several transactions as one code. */
export const isKeystoneName = (name) => typeof name === 'string' && /keystone/i.test(name)

/** Whether the device an account is paired with is one Orivon has tried: a Keystone, by what its code called itself. */
export const isTestedName = isKeystoneName
