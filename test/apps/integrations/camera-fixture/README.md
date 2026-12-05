# `test/apps/integrations/camera-fixture/`: an Account that asks for the camera in its panel

**What lives here.** `files/` is the bundle of a site that offers one Account, `Fixture Camera Account`, whose declaration holds its keys on this
computer, declares the camera (`capabilities.media.camera`) and names a panel page. The hidden host (`host.js`) tries `getUserMedia({ video: true })` from
main through `hostCamera`, and reports what it was given or the name of the error. The panel (`panel.html`, `panel.js`) has one button for each
question a panel may be asked: video (`#cam`), video with audio (`#cam-mic`), audio alone (`#mic`), the screen (`#screen`) and video from a frame
inside the panel (`#frame`, which loads `frame.html`). What each settled to is kept in `window.__r` for a spec to read, and the stream a video
request was given in `window.__stream`, so a spec can read whether its tracks are live. `site.mjs` returns the files as a map and as the files of a
site that offers the Account, with the options a spec varies (whether the Account declares the camera).

**What it depends on.** Nothing at runtime beyond the pages' own files. A spec launches the shell with `--use-fake-device-for-media-stream` so
the camera is a generated test pattern.

**What it must never import.** Anything under `src/`.
