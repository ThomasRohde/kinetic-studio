# Development and deployment

## Run the application

Use Node.js 24 and npm. The toolchain is pinned in [package-lock.json](../package-lock.json). Install with `npm ci --ignore-scripts`. Sculta and Rapier include their WASM. The [SDT module](sdt.md) is checked into this repository. A normal application build needs no C compiler. Running the editor requires a modern WebGL 2 browser. No Rust build, account or browser extension is needed for manual modeling.

| Command                           | Purpose                                                                                                                     |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `npm run dev`                     | Vite loopback development server. Open the printed address at `/kinetic-studio/`.                                           |
| `npm run check`                   | Strict TypeScript check.                                                                                                    |
| `npm test`                        | Unit, geometry, motion, GLB, documentation and WebMCP contract tests.                                                       |
| `npm run build`                   | Typecheck and build static assets into `dist/`.                                                                             |
| `npm run preview`                 | Serve the built assets, usually at `http://127.0.0.1:4173/kinetic-studio/`.                                                 |
| `npx playwright install chromium` | Install the matching browser for local tests. On Linux, use `--with-deps` if system dependencies are missing.               |
| `npm run test:browser`            | Exercise the production build. Playwright starts an isolated preview at port 5189.                                          |
| `npm run notices`                 | Refresh the checked-in license texts after reviewing a dependency update.                                                   |
| `npm run bundle:source`           | Package the committed source and pinned dependencies into the built distribution. Run after building from a clean checkout. |

The editor uses relative ESM, WASM and worker URLs. Use an HTTP server rather than opening the built HTML as a file. Browsers grant secure-context APIs on HTTPS and loopback. For predictable testing, open a fresh profile or follow a `?new=1` link. `?example=field-unit`, `?example=rigger`, `?example=foundry` and the six older gallery entries always make fresh editable copies. The studio consumes the parameter so refreshing the tab reopens your ongoing project.

## Test matrix

The [Playwright configuration](../playwright.config.ts) accepts `STUDIO_URL` for another deployment, including its trailing slash, and `STUDIO_CHROME=chrome` for an installed Chrome. Set `CHECK_FFMPEG=1` with FFmpeg and ffprobe on PATH to decode the exported clip and check unique frames. After `npm run build`, start `npm run preview -- --port 4173 --strictPort` in a separate terminal. In PowerShell 7 run the following against that local build.

```powershell
$env:STUDIO_CHROME = 'chrome'
$env:STUDIO_URL = 'http://127.0.0.1:4173/kinetic-studio/'
$env:CHECK_FFMPEG = '1'
npm run test:browser
```

Omit `STUDIO_URL` to let Playwright start its own server. Omit `STUDIO_CHROME` to use the matching Playwright browser. Set a private test output directory when using an unpublished project. See the [benchmark procedure](benchmarks.md) for private fixture variables and separate long-running checks.

- [Production journeys](production-evidence.md) include source repair, linked definitions, routed line drivers, background studies, stale jobs, three additional examples, inspection and a portable project round trip. [Independent interchange](interchange-evidence.md) checks runtime animation and geometry. [Showcase verification](showcase.md) loads the actual editor downloads in a separate application and tests the source mapping of every visible triangle.

- [Sound journeys](sound-journeys.md) cover actual native tools, recordings, contacts, stale selections, gear crossings and project round trips. [Sound export](../tests/browser/sound-export.spec.mjs) checks real WebCodecs tracks and a forced codec failure. [Listening](../tests/browser/listening.spec.mjs) disables WebMCP, including a simulated absence of AudioWorklet. [Gallery](../tests/browser/gallery-sound.spec.mjs) tests Aria and the phone-sized comparison page.
- [Perception](../tests/browser/perception.spec.mjs) exercises the worked panel guide, grouped samples, mirror geometry, timed contact sheets, detached rendering and sound-enabled orbit. [Metamorphosis](../tests/browser/metamorphosis.spec.mjs) covers a new editable copy, reversals, shared lamp changes and history. [Rebuild the film](metamorphosis.md) separately for the full gallery shoot.
- [Comparison and interaction tests](articulation-performance.md) use paired production builds. [Native host checks](validation.md#host-compatibility) require installed applications and disposable projects. They are separate from CI's Chromium and contract tests.
- Run `node scripts/sdt/test.mjs` to test the included WASM. See the [rebuild procedure](sdt.md) to compare a clean compilation, [timing measurements](sound-performance.md) for a reproducible benchmark and [film verification](aria.md#reproduce-the-film) for the independent decoder checks.
- [Phase two](../tests/browser/phase2.spec.mjs) exercises selection conflicts, actual image transport, clean-profile import, a moving gate, obstruction repair, recording and GLB export. [Manual authoring](../tests/browser/authoring.spec.mjs) disables site tools for pins, marquee, multi-editing, images, bodies and joints. The file-event fixtures are synthetic. [Cascade](../tests/browser/cascade.spec.mjs) opens the package, checks the worker boundary, reruns the physical circuit, scrubs the result and exports animation.
- [Manual tests](../tests/browser/manual.spec.mjs) disable WebMCP and use visible UI controls, including a two-tab conflict and recovery.
- [Native WebMCP](../tests/browser/native.spec.mjs) uses Playwright's browser-provided WebMCP client. The [shared journey](../tests/host/journey.mjs) reads only command data from Atlas, starts empty and calls the public tools for modeling and inspection. UI automation handles user selection, camera navigation, save, reopen and download confirmation.
- [Cobalt](../tests/browser/cobalt.spec.mjs) imports the actual [project file](examples/Cobalt.kinetic.json) authored in ChatGPT's in-app browser. It validates the solids, edits the sun with native browser tools and tests the human-facing activity and undo controls. Running this test does not launch ChatGPT.
- [Ternlet checks](webmcp.md#reproducing-the-checks) use the installed Windows browser and its native MCP bridge. The app does not import host code or patch the browser. The ChatGPT desktop check uses the in-app browser's own tool handles. See [manual host prompts](agent-guide.md#manual-host-check).
- [Scale](../tests/browser/scale.spec.mjs) checks live editor counters before and after 104 successive edits during playback. These counters do not measure graphics-driver allocation or total process memory.
- [Export](../tests/browser/export.spec.mjs) checks real downloads. [Visual regression](../tests/browser/visual.spec.mjs) captures the actual renders and compares grids of RGB means. To intentionally update the baselines, visually review the output PNGs, then set `UPDATE_RENDERS=1` only for `npm run test:browser -- visual` and review the diff. The Linux runner tolerates minor differences in antialiasing and drivers.

Browser traces, project downloads and disposable profiles are ignored by Git. Keep them private. Source formatting uses the checked-in Prettier configuration. Do not format third-party license texts.

## Extension points

- To add a voice, start with [acoustic materials](../src/sound/materials.ts), [the bounded schema](../src/sound/schema.ts) and [sound architecture](sound.md). Keep event analysis separate from synthesis. Add fixtures to [the sound suite](../tests/sound) and expose the same operation through the inspector and public commands.

- To add a parametric primitive, update [geometry/schema.ts](../src/geometry/schema.ts), the source generator, the Object form and the geometry examples exposed by `studio_describe`. Advanced operations can already use the source kind.
- New finishes belong in [recipes](../src/surface/recipes.ts). Seeded material recipes and channel generation live in [finishes](../src/finishes). Provide provenance and keep each projection consistent between live rendering and GLB. New image transports go through Workshop validation. Never put bytes into the scene document.
- New physical shapes need schema, budgets, initial preparation, worker, wire diagnostics and inspector tests. Exercise cancellation, cross-field validation and recording invalidation.
- To add motion, extend the discriminated track union, graph dependency validation, pure evaluator, authoring controls, tool guide and tests. Verify random seek order, nested pivots, animation sampling and JSON round trips.
- Keep host-specific bindings in [bridge.ts](../src/agent/bridge.ts). Do not expose the store on the window, run agent JavaScript or accept arbitrary file paths. Every new write must check the project ID and revision.

## GitHub Pages

The [workflow](../.github/workflows/pages.yml) runs on pull requests, pushes to main and manual dispatch. The build job has read-only repository access. It installs FFmpeg after the browser dependencies and sets `CHECK_FFMPEG=1` to exercise MP3 import, stereo sync and silent movie decoding. On main the deployment job obtains Pages and OIDC permissions and uses the protected `github-pages` environment. A failed check blocks publication. The app itself contains no token or server-side code.

For a fork, set **Settings → Pages → Source → GitHub Actions**. Update `base` in [vite.config.ts](../vite.config.ts) and the Playwright preview path if the repository slug changes. Also update repository and application links in the README, the About dialog and the license page. The build stage expects Git, tar and curl. Dependency installation, browser setup and distribution packaging need network access. The browser does not need those build services once the static assets are served.

Verify a clean visit, the worker and WASM responses, a model edit, a save and reload, a real export, site-tool availability and the source archive links on the deployed subpath. See [GitHub's Pages workflow guide](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages).

### Check a local release

Build from a clean commit, run `npm run bundle:source` once on that build, then run `node scripts/verify-distribution.mjs`. The [distribution check](../scripts/verify-distribution.mjs) compares the app archive against the complete path list and byte stream from the current Git commit, using the same Git and compressor. It checks all eleven archive digests, license links and included runtime material. The build job runs it before staging Pages. The 40-minute total budget allows for browser installation, serial software rendering and packaging. Individual test timeouts are independent of this budget.

Kinetic Studio uses a [preview middleware](../vite.config.ts) to keep archive bytes intact. The files ending in `.tar.gz` contain compressed data. Serve them as `application/gzip` attachments. Sending an [HTTP content encoding](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Encoding) of `gzip` would instruct the browser to unpack the archives before saving. With default preview handling the 10,339-byte JSON Builder package expanded to 71,680 bytes on receipt and failed its checksum. Test the links on any new static host as well.

For an end-to-end loopback check, start `npm run preview -- --port 4173 --strictPort` and run the following in a second terminal. Every response under the base path must match its local file, including large movies and archives. A fallback HTML response in place of a missing file fails this comparison. The optional `--browser` check clicks all eleven archive links in the license page and hashes the actual downloads with [Playwright](https://playwright.dev/docs/api/class-download#download-create-read-stream). Without `STUDIO_CHROME` it uses the matching Playwright browser.

```powershell
$env:STUDIO_URL = 'http://127.0.0.1:4173/kinetic-studio/'
node scripts/verify-distribution.mjs --served --browser
```

## Source and licenses

The browser downloads executable JavaScript and a GPL-licensed WASM engine. This project treats the distribution as a combined work under **GPL-3.0-or-later**, the license of [Sculta 0.4.7](https://github.com/wrong-nebula/sculta/blob/v0.4.7/LICENSE). The source offer follows the network-distribution approach of [GPLv3 §6(d)](https://www.gnu.org/licenses/gpl-3.0.html#section6). [MPL 2.0 §3](https://www.mozilla.org/en-US/MPL/2.0/#responsibilities) applies to the unmodified Mediabunny files. Their source and license accompany the distribution. Individual dependencies retain their copyright, permission and warranty notices.

**About & licenses** opens [the source page](https://thomasrohde.github.io/kinetic-studio/licenses.html). The release process copies the GPL, [third-party notices](../public/third-party.txt) and these downloadable archives to the same site.

| Archive                   | Contents                                                                                                                                                                                                     |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `kinetic-studio.tar.gz`   | The deployed Git commit, including TypeScript, tests, configuration and build scripts.                                                                                                                       |
| `sculta-0.4.7.tar.gz`     | Rust workspace and build instructions from [the release commit](https://github.com/wrong-nebula/sculta/tree/72f85d57e766fcaab7cf7d23e638c77cd653566a).                                                       |
| `rapier-0.21.0.tar.gz`    | [Rapier upstream source](https://github.com/dimforge/rapier/tree/b716d375efc0201003f0cd9ef7168eee0b62c177), including the Rust workspace and TypeScript binding generator for the pinned 0.21.0 npm package. |
| `rust-crates.tar.gz`      | The registry crate archives pinned by Sculta's Cargo.lock and the additional crates identifiable in the shipped Rapier WASM.                                                                                 |
| `runtime-packages.tar.gz` | Exact installed runtime packages, including the unmodified WASM, Three.js source, Mediabunny TypeScript, bundled fonts, icons and package licenses.                                                          |
| `meshoptimizer-1.1.tar.gz` | Matching C++ source and build scripts for the Three.js simplifier. The MikkTSpace module is available as JavaScript in the Three.js archive. |
| `sdt-83.0.0.tar.gz` | Unmodified Sound Design Toolkit code and license. |
| `json-builder.tar.gz` and `json-parser.tar.gz` | Source of the two headers used during compilation. |
| `sdt-adapter.tar.gz` | C wrapper, adapter build and verification scripts, license, notices and matching binary. |
| `wasm32-wasi-runtime.tar.gz` | Target runtime sources and headers from the pinned Zig release. |

[distribution.mjs](../scripts/distribution.mjs) verifies the upstream archive and registry crate digests, checks the notices and builds these archives without running downloaded source. If an archive changes, verify the upstream contents and regenerate notices before accepting a new digest. Keep the corresponding source accessible for as long as you distribute the binaries. A plain development build does not produce the release archives.

The optional physics worker imports the published Apache-2.0 [compat package](https://rapier.rs/docs/user_guides/javascript/getting_started_js/) with embedded WASM. The runtime archive carries the exact distributed files. The upstream checkout includes the generator and build instructions in `bindings/typescript`. It does not publish a lockfile for the full Rust dependency graph used to compile that WASM. See [provenance](provenance.md) for what the release verifies.

To rebuild the Sculta engine separately, see the upstream `package.json` script `build:wasm`. Install the Rust toolchain specified by that workspace and the `wasm32-unknown-unknown` target, then run the upstream script in a POSIX shell. It uses the locked Cargo graph, a WASM-specific release profile and optional Binaryen optimization. The studio uses the published binary without modification.
