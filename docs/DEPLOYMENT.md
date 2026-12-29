# EarthSona deployment

EarthSona builds to a static site. Use Node.js 22.12 or later in the Node 22 line and run these commands from the repository root.

```sh
npm ci
npm test
npm run build
npm run preview -- --host 127.0.0.1
```

Vite writes the site to `dist/`. Keep generated filenames and folder structure intact when serving it. The HTML and lazy Studio exporter use Vite’s generated paths, including their original letter case.

## Browser regressions

After `npm ci` and `npm run build`, run the following from the repository root. Playwright is a locked development dependency for driving Chromium. Install its matching headless shell once per version. On fresh Ubuntu runners CI adds `--with-deps` for system libraries.

```sh
npx playwright install --only-shell chromium
npm run test:browser
```

The suite starts and closes its own loopback Vite preview of `dist/`. Rebuild after source changes. Each test gets fresh browser storage and blocks off-origin requests. The bundled maps serve as fixtures, with a single simulated HTTP 503 on the first Lightning load.

These checks extend the release smoke tests with post-retry sampling and sound, Ocean Flow wrap and cancellation, touch selection and seeking across a viewport change, and Turkish settings after reload. The audio probe samples the digital destination feed. Physical devices, human listening, screen readers and Safari still need separate checks.

## Review the build

The four additional checks use the separate Playwright CLI. With Chromium available to the CLI, serve the build on a case-sensitive filesystem from a separate terminal.

```sh
python3 -m http.server 4183 --bind 127.0.0.1 --directory dist
```

```sh
playwright-cli -s=earthsona-parity open http://127.0.0.1:4183/ --browser=chromium
playwright-cli -s=earthsona-parity run-code --filename=tests/deployment-parity.browser.js
playwright-cli -s=earthsona-parity run-code --filename=tests/dataset-loading.browser.js
playwright-cli -s=earthsona-parity run-code --filename=tests/asset-recovery.browser.js
playwright-cli -s=earthsona-parity run-code --filename=tests/studio-export.browser.js
playwright-cli -s=earthsona-parity close
```

The check exercises the mobile breakpoints and drawer, switches to 2D, starts and stops a scan, selects GEDI, edits a Studio note, and downloads WAV through the lazy exporter. It verifies the exporter’s HTTP response and checks for failed requests.

The dataset-loading check covers cold Night Lights startup, thumbnail-only browsing, equivalent globe and 2D sampling, and an original raster load followed by cached revisits with normal HTTP caching enabled.

The asset-recovery check controls local raster, thumbnail, and Blue Marble requests to exercise explicit retries, playback cancellation, and delayed responses across dataset changes. It checks keyboard focus in the English Player and Turkish Lab.

The Studio export check exercises keyboard focus, localized feedback, failure and retry, duplicate activation, and navigation during export. It inspects downloaded WAV data and decodes WebM / Opus when the browser supports it.

## Release candidate and rollback

Build from a clean checkout of the candidate revision and record the exact commit, Node version, and commands. Keep the ZIP of the generated `dist/` contents and SHA-256 manifests for both the ZIP and each output file. Use the [owner acceptance checklist](RELEASE-ACCEPTANCE.md) to verify and serve that archive locally.

At F9a baseline verification, Netlify project `05d877b6-e6d7-4e62-825b-4c1588a6f7d6` reported current deploy `6b0db22a2d65f04cb54b3d85` as ready. That deploy is the intended rollback target. Confirm the current and rollback deploys again before publication. [Netlify deploy history](https://app.netlify.com/projects/earthsona/deploys)

## Netlify

The repository’s [Netlify configuration](../netlify.toml) specifies Node 22, `npm run build`, and `dist` as the publish directory. The previously observed production site used an extra mobile stylesheet and lowercase bundle references. The recovered mobile rules are now in `src/redesign.css`, and the regular build supplies the complete stylesheet.

Before publishing, the Netlify project owner should confirm the linked repository, base directory, production branch, active deploy ID, and auto-publish settings. Save the current deploy ZIP and build log where available. Review a non-production candidate or serve the candidate `dist/` locally using the steps above. Check project settings for any existing post-processing or stylesheet injection before switching to the repository build. The historical deploy’s upload method, exact commit, and origin of the extra stylesheet could not be verified from public responses.
