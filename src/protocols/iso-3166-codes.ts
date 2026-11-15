// The two-letter codes of ISO 3166-1 that a country, a territory or the standard itself holds, as lower-case labels. Plain
// data with no import: `src/integrations/reserved.ts` keeps each one from every name resolver, since the country behind a
// code may be given that top-level domain at any time (`.bl` and `.eh` are not delegated yet). A label outside the set
// names no country.

const words = (text: string): readonly string[] => text.trim().split(/\s+/)

/** The 249 officially assigned codes (Wikipedia, "ISO 3166-1 alpha-2", table of officially assigned codes). */
const ASSIGNED = words(`
  ad ae af ag ai al am ao aq ar as at au aw ax az
  ba bb bd be bf bg bh bi bj bl bm bn bo bq br bs bt bv bw by bz
  ca cc cd cf cg ch ci ck cl cm cn co cr cu cv cw cx cy cz
  de dj dk dm do dz
  ec ee eg eh er es et
  fi fj fk fm fo fr
  ga gb gd ge gf gg gh gi gl gm gn gp gq gr gs gt gu gw gy
  hk hm hn hr ht hu
  id ie il im in io iq ir is it
  je jm jo jp
  ke kg kh ki km kn kp kr kw ky kz
  la lb lc li lk lr ls lt lu lv ly
  ma mc md me mf mg mh mk ml mm mn mo mp mq mr ms mt mu mv mw mx my mz
  na nc ne nf ng ni nl no np nr nu nz
  om
  pa pe pf pg ph pk pl pm pn pr ps pt pw py
  qa
  re ro rs ru rw
  sa sb sc sd se sg sh si sj sk sl sm sn so sr ss st sv sx sy sz
  tc td tf tg th tj tk tl tm tn to tr tt tv tw tz
  ua ug um us uy uz
  va vc ve vg vi vn vu
  wf ws
  ye yt
  za zm zw
`)

/** The codes ISO sets aside without assigning them (Wikipedia, "ISO 3166-1 alpha-2", sections Reserved codes and User-assigned code elements). */
const RESERVED = words(`
  ac cp dg ea eu ez fx ic su ta uk un
  an bu cs nt sf tp yu zr
  dy ew fl ja lf pi ra rb rc rh ri rl rm rn rp wg wl wv yv
  aa zz
`)

/** `qm` to `qz` and `xa` to `xz`, which ISO leaves to whoever needs a code of their own (`xk` is Kosovo's, in the wild). */
const USER_ASSIGNED: readonly string[] = ['qm', 'qn', 'qo', 'qp', 'qq', 'qr', 'qs', 'qt', 'qu', 'qv', 'qw', 'qx', 'qy', 'qz']
  .concat([...'abcdefghijklmnopqrstuvwxyz'].map((letter) => `x${letter}`))

/** The codes ISO has withdrawn (Wikipedia, "ISO 3166-3") and does not give out again for fifty years, and `cq`, which the Unicode region list names for Sark. */
const WITHDRAWN = words('cq ct dd fq hv jt mi nh nq pc pu pz vd wk yd')

/**
 * Every two-letter label a country or ISO holds: the assigned codes, the reserved ones, the user-assigned ranges and the
 * withdrawn ones. A label outside it names no country, so a name resolver may claim it unless ICANN delegates it.
 */
export const ISO_3166_CODES: ReadonlySet<string> = new Set([...ASSIGNED, ...RESERVED, ...USER_ASSIGNED, ...WITHDRAWN])
