/** The glue of `@a16z/helios`, which the build resolves for a page script (`scripts/build/bundles/helios-wasm-plugin.ts`). */
declare module 'orivon:helios-glue' {
  export function initSync (input: { readonly module: WebAssembly.Module }): unknown
}
