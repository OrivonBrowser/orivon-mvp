// A stylesheet imported as its own text (Vite's `?raw`), for a document that has none of an entry's stylesheets.
declare module '*.css?raw' {
  const text: string
  export default text
}
