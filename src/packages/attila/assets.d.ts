// An image imported as a `data:` URL (Vite's `?inline`), which a packet reads at build time: `packet.ts` runs in the build's vm with no `require`.
declare module '*.png?inline' {
  const dataUrl: string
  export default dataUrl
}
