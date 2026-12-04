// The SHA-256 of each mark the build bundles (`src/renderer/assets/integrations/`, and the tunnel list's Nym logo), taken as
// `digestOf` takes it, so an installed integration whose icon is one of them can be told from its own. A mark added to either
// folder fails the bundled-marks test in `../tests/icon-vetting.test.ts` until its line is here.
export const BUILTIN_MARK_FILES: Readonly<Record<string, string>> = {
  'anthropic.png': '9008b9ad94489c9b2f637bde5735dfb8590428afd8019a61e4c29004226cacab',
  'arweave.png':'ea04b3c12476de9e68addb4d3254d99b503f4d80e232efb07d6baa9d8ca1c28f',
  'bitcoin.png': '27ee1afd5adbaa1f197c1b6a44e613721307bd9e37b079e99cf24576f02a8641',
  'bittorrent.png': '39fe611873ea6516ed6a5f049d71033bdc731c212200143d0dc2083025818a81',
  'boltz.svg': 'ce71ee9a1953ef1c9a381f6fed477dfb12b309b57d46cfd06629710150dc799c',
  'chainlink.svg': '90e93f5a1e787c17bef48bf7b100a3c862ce7e872468b13c5b228fe63460b04f',
  'claude.png': '9a12c7934800130d8ea5cb6a8ba9d8af2d73bdc870d248c926438ff64a042598',
  'ens.svg': 'd6eaf4d1c3b4d86ba58f5673ccbf255b29cc5672c7dbeb4c793c18bb4932256b',
  'ethereum.svg': '04931412ffc140e03af1dc3ee8e1efe97b14f20f7795e0cc73d47afe21636a44',
  'gemini.png': '24de0036852046f00d95b36f49bb5a66885bbb24ac2e1bcb1b2a5444467b9410',
  'gnosis.png':'5d52c4ce12ac2cf8eca8ddfc560a837e9dde4581769a1209ed3ee9aec2cd8061',
  'helios.png': '792977e42958c03a6d8489221f73773f65f545b436eeb08c35ecfa8b64fa4498',
  'ipfs.svg': '6399e35156bf0b9316fcfb5c6ea5ca5aa6750459ef0ab888d273ab4303c3c230',
  'ledger.png': 'a4c7192fe7f26e2b5f6bcc70c6c7b11be596e3193d036b48a9adfa267f5b3bda',
  'mempool.png': '07b14a6b86bd0d810991b7f5e48d3ce9d7ce6ab4abf85ae427f26a97a395d76c',
  'nostr.png': 'b18ed8899e5d28ee2335fa8160c34897ad2e1c42e0e24f38abd1dda7e2384602',
  'nym.png': '715b71c7fa0beea874ffd688396d4d989a749a3190d3c5f897cfe68719b75a12',
  'ollama.png': '988904c5d27109fc03a7b42fdf94d364767912cf8e2edf4954260eac558dd5e2',
  'openai.png': '975fd5525e27197a742ec071c27d534103e61753d4fff794511f949f19236727',
  'openrouter.png': '23ce7846a43d7bdfe0f5d05811c3aea47709a29f872e20afa6df1d21ecdc82a7',
  'orivon.png':'0cc1ee91f6ae068b71eca7e9ed69bb0f9b3641eadfde78d606a691a8a67c8ac9',
  'shield.png': '5e16cb79b5efac68313eb5730673000665352734c308d31458c99422182d0df8',
  'sqlite.png': '1f80f228e0069be067ba137701e4c81942b0242c7c47accbd9ef451dbba37c60',
  'swarm.png': '807d53004b481dce76940663b75c6ea4db4ba13679318d2a02b5d3e2d545ed24',
  'thorchain.png': '3b7c01eea54dd965b2f513f6ce4bbef56bd790eb0915cbf9b7bab465c25d7353',
  'uniswap.svg': '8486b9a1a0936267f115089de48f6253483c54f2f5d99d5cfbee24db67a48295',
  'xai.png': '49d4174b18af5b25000f41ab689ee7a9bb9d88699fc424571e312c8588cea47d',
}

export const BUILTIN_MARK_DIGESTS: ReadonlySet<string> = new Set(Object.values(BUILTIN_MARK_FILES))
