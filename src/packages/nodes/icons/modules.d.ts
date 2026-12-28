// The two icon files of this folder as Vite imports: a PNG as the `data:` URL Vite inlines (`?inline`), an SVG as its own text (`?raw`). `../packet.ts` reads them this way because it runs in the build's `node:vm`, which has no `require`.
declare module '*.png?inline' {
  const url: string
  export default url
}
declare module '*.svg?raw' {
  const text: string
  export default text
}
