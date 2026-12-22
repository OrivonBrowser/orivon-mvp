// What a row of the build's own tunnel is drawn with that main does not list: its logo, which the renderer bundles, and the key
// whose Test is worded for it. Goes with the build's own tunnel.

export const BUILD_TUNNEL_KEY = 'nym'

const LOGO = new URL('../assets/tunnels/nym.png', import.meta.url).href

/** The bundled logo of the tunnel `key`, or null for the generic tunnel icon. */
export const buildLogo = (key: string): string | null => key === BUILD_TUNNEL_KEY ? LOGO : null
