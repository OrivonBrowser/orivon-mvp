// The SHA-256 of each mark the build bundles (`src/renderer/assets/integrations/`, and the tunnel list's Nym logo), taken as
// `digestOf` takes it, so an installed integration whose icon is one of them can be told from its own. A mark added to either
// folder fails the bundled-marks test in `../tests/icon-vetting.test.ts` until its line is here.
export const BUILTIN_MARK_FILES: Readonly<Record<string, string>> = {
  'bing.svg': 'a04af30c7372fa87a65b2a55b122466afe880beded6f31e15c73fb3bab2edb4b',
  'bitcoin.png': '27ee1afd5adbaa1f197c1b6a44e613721307bd9e37b079e99cf24576f02a8641',
  'boltz.svg': 'ce71ee9a1953ef1c9a381f6fed477dfb12b309b57d46cfd06629710150dc799c',
  'brave.svg': 'ea985b96c765f933c9777eee63e8b7f0e5efcf4ac1cd9ee2c1ce1f7728990300',
  'chainlink.svg': '90e93f5a1e787c17bef48bf7b100a3c862ce7e872468b13c5b228fe63460b04f',
  'duckduckgo.svg': '60d758fe4264419d208c5710712deb5c224bc14797172fa07dd2d2d575f0ff68',
  'ecosia.png': '1e05c7971a86dbdd90764da77fdde276f1e5e0691051ca5f52294ef4a3dd1fde',
  'ens.svg': 'd6eaf4d1c3b4d86ba58f5673ccbf255b29cc5672c7dbeb4c793c18bb4932256b',
  'ethereum.svg': '04931412ffc140e03af1dc3ee8e1efe97b14f20f7795e0cc73d47afe21636a44',
  'explore.svg': 'd55ee238d11a0c845d49d2ce3058f1df66b4815c8a9721a9a12699ae1be47acd',
  'gnosis.png': '5d52c4ce12ac2cf8eca8ddfc560a837e9dde4581769a1209ed3ee9aec2cd8061',
  'google.png': '65755440e972214574abb49b9528b1c39f09a708af0590253e9adbf35e026c69',
  'helios.png': '792977e42958c03a6d8489221f73773f65f545b436eeb08c35ecfa8b64fa4498',
  'ipfs.svg': '6399e35156bf0b9316fcfb5c6ea5ca5aa6750459ef0ab888d273ab4303c3c230',
  'ledger.png': 'a4c7192fe7f26e2b5f6bcc70c6c7b11be596e3193d036b48a9adfa267f5b3bda',
  'mempool.png': '07b14a6b86bd0d810991b7f5e48d3ce9d7ce6ab4abf85ae427f26a97a395d76c',
  'mojeek.svg': '4d3e43ec0197e70dc9fce2e120481c7e3bbea9d6447e1f78154b3ae2c2912cdb',
  'nostr.png': 'b18ed8899e5d28ee2335fa8160c34897ad2e1c42e0e24f38abd1dda7e2384602',
  'nym.png': '715b71c7fa0beea874ffd688396d4d989a749a3190d3c5f897cfe68719b75a12',
  'orivon.png': '0cc1ee91f6ae068b71eca7e9ed69bb0f9b3641eadfde78d606a691a8a67c8ac9',
  'qwant.png': '5bcfe9a6079db15cfbe71c23242aa4d936e0ef2abe54378f53af3a553e5ceafb',
  'sqlite.png': '1f80f228e0069be067ba137701e4c81942b0242c7c47accbd9ef451dbba37c60',
  'startpage.svg': '47b779a04a1482682456959f16cc6857b50fc785a4f4c3ac212fc41ed1eae71a',
  'swarm.png': '807d53004b481dce76940663b75c6ea4db4ba13679318d2a02b5d3e2d545ed24',
  'thorchain.png': '3b7c01eea54dd965b2f513f6ce4bbef56bd790eb0915cbf9b7bab465c25d7353',
  'ublock.png': '5e16cb79b5efac68313eb5730673000665352734c308d31458c99422182d0df8',
  'uniswap.svg': '8486b9a1a0936267f115089de48f6253483c54f2f5d99d5cfbee24db67a48295',
}

export const BUILTIN_MARK_DIGESTS: ReadonlySet<string> = new Set(Object.values(BUILTIN_MARK_FILES))
