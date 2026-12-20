# Media and dependency provenance

This release contains original example models, rendered screenshots, demonstration films, original compositions, synthesized listening samples, a generated base-color texture and procedural pattern code. The project distributes its contributions under [GPL-3.0-or-later](../LICENSE) to the extent rights apply. Third-party components retain their own licenses. User imports and provider-generated assets from other workflows require their own review.

## Black walnut

[Original PNG](../public/textures/walnut.png) · [Exact generation prompt](walnut-prompt.txt) · [Image transfer and storage](assets.md)

The walnut was generated for this project with OpenAI's image-generation tool from a text request, with no external photograph or reference asset. The file is the original opaque 1,254 × 1,254 PNG, 2,668,520 bytes. SHA-256 is `080b6dcee6b1571bcc7cf4bae40eb40f0a22556af2077367331ef9865dd8b820`. It retains the generation service's content credential. No user-supplied texture was included. OpenAI's [European terms](https://openai.com/policies/eu-terms-of-use/) and [general terms](https://openai.com/policies/terms-of-use/) describe output rights, applicable-law limits and the possibility of similar output. We make no exclusivity claim.

Inspect the tile before using it. In this PNG the mean red-channel difference across the left/right boundary was about 8.82 levels on a 0–255 scale, above the 3.51 median at interior column boundaries. Top/bottom measured 7.62 against 7.51. Reflected repeat avoids the stronger direct horizontal join. It can introduce symmetry. The image supplies **base color only**. Roughness, metalness and clearcoat are authored values. No measured optical or physical properties are implied.

The [texture journey](../tests/host/phase2.mjs) imports the actual file and compares the SHA-256 digest. The first mapping test used a 70 mm tile at 90°. The final sample on the 249 mm base uses 235 mm at 2°, reflected repeats and a small offset. The clean-profile check changes the grain to 9° after reimport. Cascade's wider deck uses 326 mm and 1.75°.

## Models and film

- [Material definitions](../src/surface/recipes.ts), [procedural patterns](../src/surface/patterns.ts) and [swatch renderer](../src/surface/swatches.ts) generate the remaining library finishes using code, lighting and material parameters. There is no stock texture collection, external HDR environment or remote generation service.
- [Project recipes](../src/examples) and the original [Cobalt file](examples/Cobalt.kinetic.json) supply the model definitions. Gallery thumbnails and studio screenshots are renders from the editor.
- [Aria](aria.md), [Cascade](cascade.md) and [Pavane](xylophone.md) were authored using public project commands. The editor rendered their movies with native sound. The 2.0 [external mix script](../scripts/cascade-sound.mjs) remains a historical reference. FFmpeg and ffprobe were used locally for verification, auditions, research comparisons and thumbnails. Neither program ships with the editor.
- The [listening room](../public/listen) contains original rendered comparisons. The [research log](sound-research.md) identifies the engines, licenses, methods and cues. No third-party sound library, recorded music, commercial score, voice recording or external footage is embedded in the examples. The candidate engines used solely for research are absent from the application.

## Published code and notices

The [source page](https://thomasrohde.github.io/kinetic-studio/licenses.html) links the deployed commit, application archive, Sculta and Rapier source trees, Rust registry archives, exact runtime packages and [third-party notices](../public/third-party.txt). The [distribution script](../scripts/distribution.mjs) checks the source digests and recorded notices before deployment.

The optional sound worker uses a checked-in, import-free WebAssembly build of SDT 83.0.0 with a small original C adapter. Its [build instructions and license details](sdt.md) cover the toolkit, JSON headers, Zig runtime and WASI libc. The adapter, verified upstream sources and runtime source are available alongside the site. No additional npm runtime dependencies were required for sound.

The physics worker uses [Rapier's JavaScript compatibility package](https://rapier.rs/docs/user_guides/javascript/getting_started_js/) 0.21.0 under [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0). The [upstream commit](https://github.com/dimforge/rapier/tree/b716d375efc0201003f0cd9ef7168eee0b62c177) recorded by npm includes both Rust 0.36.0 and the binding templates for 0.21.0. The archive digest is `67825e5487ff84582777132f1ede42e8b865984246825ba9de6ff07ed2a8fdb1`. The unmodified 3,082,103-byte module in the package has SHA-256 `17cfa80eebd8de0291b948496dbffba724b98b489687f8272ca236a7bbf1dd4b`. The release script verifies the same bytes appear embedded in the distributed module. The worker loads it on demand.

Upstream publishes no complete Cargo lock for that build. The [additional crate manifest](../scripts/rapier-crates.json) pins the eleven registry crates identifiable from versioned paths in the WASM. Their checksums were compared with the crates.io index. Their archives and available license files accompany the fourteen Sculta lockfile packages. Parry3d 0.31.1 declares Apache-2.0 in Cargo.toml without a separate license file in its published crate. We include the declaration, attribution and full license text. The identified paths do not establish the entire transitive graph or byte-for-byte reproducibility from Rust.

The IndexedDB test double `fake-indexeddb` 6.2.9 uses Apache-2.0. It is a development-only dependency pinned by [package-lock.json](../package-lock.json). Browser builds use native IndexedDB. See [development](development.md#source-and-licenses) for release instructions.
