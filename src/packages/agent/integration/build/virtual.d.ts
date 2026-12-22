// The module the build of the agent's bundle writes for the build worker (scripts/build/bundles/agent-build-data.ts): the bundler's WebAssembly module and the files of the curated set.
declare module 'virtual:orivon-agent-build-data' {
  /** The bundler's module, gzipped, as base64. */
  export const ESBUILD_WASM_GZ_BASE64: string
  /** The text of each file of the curated set, by what a site imports it as. */
  export const CURATED_SOURCES: Readonly<Record<string, string>>
}
