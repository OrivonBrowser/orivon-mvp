// The picture of the package's site, imported as a `data:` URL (`packet.ts`).
declare module '*.png?inline' {
  const url: string
  export default url
}
