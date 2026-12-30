# `scripts/run/`

**What lives here.** Starting the app from a checkout. Tests in `tests/`.

| Script | Does |
|---|---|
| `dev.mjs` | `npm run dev`: developer mode (`ORIVON_DEV_ORIGINS=1`) on a throwaway profile, with no focus stolen ([`setup.md`](../../docs/development/setup.md)), on the finished build, made again only when its inputs changed; `--hot` runs electron-vite's dev server instead. Only this script sets developer mode, never `npm start` |
| `dev-profile.mjs` | The throwaway profile `dev.mjs` runs on, made for each launch and deleted once nothing runs on it |
| `run-headless.mjs` | The wrapper every test and smoke launch goes through, so nothing paints on a real screen: on Linux with `xvfb-run` the command runs under a fresh virtual display and a private session bus (`private-session-bus.conf`) |
| `sandbox-helper.mjs` | Linux: prints the two commands that let Chromium's sandbox start, when this system refuses it a user namespace and `chrome-sandbox` is not set; `npm start`, `npm run dev` and `launch-from-source.mjs run` print it before the browser |
| `launch-from-source.mjs` | Linux: `install` writes the "Orivon (source)" desktop entry (`orivon-source.desktop`, never the installed package's `orivon.desktop`) with New Window and New Private Window, claiming the `orivon-source` windows a run from source makes and showing `build/icon-source.png`; `refresh`, which `npm start` runs, rewrites that entry when it starts this checkout and is out of date (`run` does too); `run`, which the entry calls, builds only when no process runs this checkout's Electron binary (read from `/proc`) and then starts Electron with the switches and addresses it was given; `remove` deletes the entry it wrote |
