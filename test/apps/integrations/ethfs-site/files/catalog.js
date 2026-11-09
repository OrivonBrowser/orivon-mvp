// The examples of EthFS this page offers: files already on Ethereum mainnet, each read once when the list was made and held against
// its address (every one read back verified). The pointer is what is shown and opened: a filename is a name anyone could have
// taken first, a pointer is the file itself. `stored` is the text the chain keeps, `bytes` what it is once the uploader's
// wrapping is undone, `license` what the file's creation event says about it (empty when it says nothing).
// Data only: a change here is a new list, and the catalog test keeps its shape.

/** @typedef {'libraries' | 'fonts' | 'art' | 'pages' | 'documents'} Group */
/**
 * @typedef {{
 *   id: string, group: Group, title: string, filename: string, pointer: string,
 *   stored: number, bytes: number, mime: string, gzip: boolean,
 *   license: string, block: number, why: string
 * }} Example
 */

/** @type {ReadonlyArray<{ id: Group, name: string, note: string }>} */
export const GROUPS = [
  { id: 'libraries', name: 'Libraries and scripts', note: 'Code kept on chain, most of it gzipped before it was stored.' },
  { id: 'fonts', name: 'Fonts', note: 'Web fonts a page can load from the chain.' },
  { id: 'art', name: 'Images and art', note: 'Pictures and drawings, from 461 bytes up.' },
  { id: 'pages', name: 'Pages', note: 'Complete HTML pages. They open here as source text; a page runs when its eth:// address is opened.' },
  { id: 'documents', name: 'Documents', note: 'Files that are read, not run.' }
]

/** @type {ReadonlyArray<Example>} */
export const EXAMPLES = [
  {
    id: "721a7300", group: "libraries", title: "ethers.js 5.7.2", filename: "ethers-v5.7.2.umd.min.js.gz",
    pointer: "0x721a73008fd1979c629fd9c44c4fb8e98f9ef49e",
    stored: 257712, bytes: 765054, mime: "text/javascript", gzip: true,
    license: "MIT", block: 24128696,
    why: "A widely used Ethereum library, a whole production JavaScript bundle kept on chain: 258 KB stored over 11 data contracts, 765 KB once unpacked."
  },
  {
    id: "8ed5bbff", group: "libraries", title: "three.js OrbitControls r147", filename: "three-v0.147.0-OrbitControls.js.gz",
    pointer: "0x8ed5bbff5311e2bfdd1b4ce9d31697ab4e87930b",
    stored: 7348, bytes: 26660, mime: "text/javascript", gzip: true,
    license: "", block: 24940925,
    why: "The orbit camera of three.js, a small real module of one data contract; code that a 3D page loads next to three.js itself."
  },
  {
    id: "2fd7cd29", group: "libraries", title: "absence 0.0.1", filename: "absence-0.0.1.js.gz",
    pointer: "0x2fd7cd29da5b13839e8439971e7055fa94db8ac9",
    stored: 42188, bytes: 114523, mime: "text/javascript", gzip: true,
    license: "", block: 23041278,
    why: "A bundled generative audio-visual sketch (its code records a video of itself), stored gzipped over two data contracts: a whole artwork as one script."
  },
  {
    id: "83405fe7", group: "libraries", title: "duraris zero", filename: "duraris-zero.js.gz",
    pointer: "0x83405fe79875f23fd3114aee3563b931112d175e",
    stored: 3184, bytes: 5891, mime: "text/javascript", gzip: true,
    license: "", block: 26156823,
    why: "A 6 KB generative-art script built on a seeded random number generator, small enough for a single data contract."
  },
  {
    id: "7fa3d65d", group: "libraries", title: "snake.js", filename: "snake.js",
    pointer: "0x7fa3d65d3685995bd3b656033b7500abcd1ad8b6",
    stored: 2728, bytes: 2044, mime: "text/javascript", gzip: false,
    license: "", block: 22087405,
    why: "The Snake game as a p5.js sketch in 2 KB of plain script."
  },
  {
    id: "488f59dc", group: "fonts", title: "IBM Plex Mono Regular", filename: "IBMPlexMono-Regular.woff2",
    pointer: "0x488f59dcddc3c6dd71825eccd38dd2890657fae9",
    stored: 52440, bytes: 39328, mime: "font/woff2", gzip: false,
    license: "SIL Open Font License 1.1", block: 19061984,
    why: "A typeface kept on chain as a web font, ready to be loaded by any page that can read it."
  },
  {
    id: "eb3c0e33", group: "fonts", title: "Fira Code Regular", filename: "FiraCode-Regular.woff2",
    pointer: "0xeb3c0e3332619431c348cabf1ce604b237e0bb9c",
    stored: 137656, bytes: 103240, mime: "font/woff2", gzip: false,
    license: "SIL Open Font License 1.1", block: 23224661,
    why: "The programmer font with ligatures, 103 KB of font data in 6 data contracts."
  },
  {
    id: "79026298", group: "fonts", title: "PetMe64", filename: "PetMe64.woff2",
    pointer: "0x79026298833c9b3d17f88cfff144015ec56f67ce",
    stored: 37196, bytes: 27896, mime: "font/woff2", gzip: false,
    license: "Kreative Software Relay Fonts Free Use License 1.2f", block: 20769621,
    why: "A font that imitates the screen of the Commodore 64 and the PET."
  },
  {
    id: "316be0f7", group: "fonts", title: "Byteform 0.1", filename: "Byteform-v0.1.woff2",
    pointer: "0x316be0f71724a27fe4241bc089421f931b2a421d",
    stored: 13676, bytes: 10256, mime: "font/woff2", gzip: false,
    license: "CC0 1.0", block: 24006469,
    why: "A 10 KB typeface marked as dedicated to the public domain."
  },
  {
    id: "582e9098", group: "art", title: "snake.svg", filename: "snake.svg",
    pointer: "0x582e9098be7d5e2808e94e1217a41bcdb2e41925",
    stored: 616, bytes: 461, mime: "image/svg+xml", gzip: false,
    license: "", block: 22082584,
    why: "The smallest example here: a snake drawn from rectangles, 461 bytes of SVG in one data contract."
  },
  {
    id: "0b9ccbda", group: "art", title: "1st Edition", filename: "1st Edition.svg",
    pointer: "0x0b9ccbda5988685822303a5384507920b2b5ea51",
    stored: 24548, bytes: 18409, mime: "image/svg+xml", gzip: false,
    license: "", block: 23362975,
    why: "Line art drawn with seven long SVG paths, 18 KB."
  },
  {
    id: "99d66c06", group: "art", title: "1337 kick", filename: "1337 kick.svg",
    pointer: "0x99d66c066f8503ffb31f50ee23a1c9aa50b95920",
    stored: 4748, bytes: 3559, mime: "image/svg+xml", gzip: false,
    license: "CC0", block: 25468298,
    why: "A 3.5 KB SVG illustration, dedicated to the public domain."
  },
  {
    id: "b254f158", group: "art", title: "waveform artwork (8)", filename: "waveform-artwork (8).svg",
    pointer: "0xb254f158285f4103e9d67f2287a0cce327c4c9be",
    stored: 38984, bytes: 29236, mime: "image/svg+xml", gzip: false,
    license: "CC0", block: 25545874,
    why: "An SVG artwork of 29 KB named after the waveform it draws, dedicated to the public domain."
  },
  {
    id: "217fbb99", group: "art", title: "ivory smol", filename: "ivory_smol.png",
    pointer: "0x217fbb992674b3ce8e750dc6cabbd5db64e04cb8",
    stored: 12844, bytes: 9633, mime: "image/png", gzip: false,
    license: "created by @perrinexyz", block: 21425983,
    why: "A 215 by 338 pixel picture in a 4-bit palette, created by @perrinexyz."
  },
  {
    id: "d5a86538", group: "pages", title: "Modulo Token renderer v2", filename: "token-render-v2.html",
    pointer: "0xd5a8653828c096773eb527f4d9625acce4e9c1b6",
    stored: 3769, bytes: 3769, mime: "text/html", gzip: false,
    license: "", block: 25140708,
    why: "A 3.7 KB self-contained HTML page, the renderer of a token: a panel laid out for an 800 by 800 view."
  },
  {
    id: "d5ae3713", group: "pages", title: "Sequence 003", filename: "sequence003.html",
    pointer: "0xd5ae3713c7201da613565a9e6152019da6c9d790",
    stored: 167636, bytes: 125726, mime: "text/html", gzip: false,
    license: "", block: 24578611,
    why: "A 126 KB self-contained page that draws on a canvas filling the window on black."
  },
  {
    id: "a7a67ae7", group: "pages", title: "Broken Link", filename: "broken_link_v2.html",
    pointer: "0xa7a67ae7970a766540cdf19c0e9097f4ccb97f03",
    stored: 210080, bytes: 157558, mime: "text/html", gzip: false,
    license: "MyFi Studio LLC", block: 25346473,
    why: "A 158 KB self-contained page by MyFi Studio: a canvas piece with sound, complete in one file."
  },
  {
    id: "9dd29a7a", group: "documents", title: "Immutability and the Power of Onchain Commons", filename: "Immutability_and_the_Power_of_Onchain_Commons.pdf",
    pointer: "0x9dd29a7a508542f536080b1721cd556662596670",
    stored: 205100, bytes: 153824, mime: "application/pdf", gzip: false,
    license: "", block: 25484983,
    why: "A 154 KB PDF kept on chain; a document that, once written, cannot be taken down."
  }
]

/** @param {string} pointer @returns {Example | undefined} */
export function exampleByPointer (pointer) {
  const wanted = pointer.toLowerCase()
  return EXAMPLES.find((example) => example.pointer === wanted)
}
