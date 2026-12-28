# `fonts/`: the condensed face of the Integrations index and Settings' sidebar

Barlow Semi Condensed, the latin subset in weights 500, 600 and 700, as `woff2`. The index of `orivon://settings/integrations` sets its title, its section
headings and its tile names in it (`pages/integrations/play.css`), and Settings' sidebar its group headings (`pages/settings/sidebar.css`); both take the
face from `pages/shared/play-tokens.css`. The files are bundled and never fetched: the page's Content Security Policy allows no
other font source.

| File | What it is and where it came from | Licence |
|---|---|---|
| `barlow-semi-condensed-latin-{500,600,700}-normal.woff2` | The files of `@fontsource/barlow-semi-condensed` 5.3.0 (`files/`), which packages the family of the Barlow Project Authors, `https://github.com/jpt/barlow` | SIL Open Font License 1.1, in `OFL.txt` |

The licence lets the fonts be bundled and redistributed with software, not sold by themselves. A release lists this family with the other third-party works it ships.
