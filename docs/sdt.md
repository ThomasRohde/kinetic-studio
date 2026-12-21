# Sound Design Toolkit in Kinetic Studio

Studio uses the [Sound Design Toolkit](https://skat-vg.github.io/SDT/) for the interaction between an impactor and a resonant surface, and for rolling and scraping on that surface. The [C adapter](../scripts/sdt/wrapper.c) wraps unmodified [SDT 83.0.0 sources](https://github.com/SkAT-VG/SDT/tree/0509de418e7bebc8b37866b3b4458e0acc8cf1f4). The studio owns timing, acoustic profiles, source positioning, voice scheduling, mixing and final level control.

The [shipped WebAssembly module](../src/sound/sdt.wasm) is 32,366 bytes, or 16,657 bytes compressed with gzip at level 9 on the measured build. It has no imports. It runs in an ordinary WebAssembly instance with its own memory, seeded generator and one voice. It needs no shared memory, filesystem, network, audio device or compiler at runtime. The application build uses the checked-in module.

In Studio 2.2, a stalled actuator can wait for seconds between two strokes. The wrapper keeps its resonator out of subnormal arithmetic by adding the same seeded surface noise at 1e-96 to the double-precision excitation, below the range of its Float32 output. The pickup becomes silent and the generator continues to advance, so the return stroke starts from the correct place in the noise sequence. The voice test exercises a stop of eight seconds and a deterministic restart.

## Rebuild or verify the binary

Use Node.js 24.4 or newer, tar with gzip support and [Zig 0.14.1](https://ziglang.org/download/). Check the compiler package for your platform against the [official release index](https://ziglang.org/download/index.json). Put `zig` on PATH or set `ZIG` to its absolute executable path.

Run these commands from the repository root or the unpacked `sdt-adapter.tar.gz` directory. They need no npm dependency installation.

```sh
node scripts/sdt/test.mjs
node scripts/sdt/build.mjs --check
```

The first command instantiates the included module and checks impulses, decay, rolling, pure sliding, pressure response, silent rest, seeded replay, input bounds and memory reuse. The second compiles the original C sources with the adapter, runs the same tests and compares the output byte for byte with the included file. Two clean source extractions using Zig 0.14.1 on Windows x64 produced the same 32,366 bytes. Cross-platform compiler reproducibility is not assumed.

The build downloads the three input archives below with curl over HTTPS if they are missing. To work offline, place them in `.test/distribution/sdt/` or set `SDT_SOURCES` to a **writable** directory containing those files. That directory also holds Zig's caches. Files are verified by SHA-256 before extraction.

| Archive               | Purpose                                                                                                                                           |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sdt-83.0.0.tar.gz`   | [SDT commit 0509de4](https://github.com/SkAT-VG/SDT/tree/0509de418e7bebc8b37866b3b4458e0acc8cf1f4), including the C code, license and authors     |
| `json-builder.tar.gz` | [json-builder 84eb75a](https://github.com/ChromaticIsobar/json-builder/tree/84eb75a53ef9b093cc8d501a7719a45409c56c6f), providing `json-builder.h` |
| `json-parser.tar.gz`  | [json-parser 94f66d8](https://github.com/json-parser/json-parser/tree/94f66d8f83c1d84ccccd7540ec2f51cf8325d272), providing `json.h`               |

The [source manifest](../scripts/sdt/sources.mjs) contains the complete commit IDs, archive URLs and SHA-256 hashes. The [build script](../scripts/sdt/build.mjs) compiles for `wasm32-wasi` as a reactor with a 128 KiB stack. Unused functions and data are stripped. The JSON headers are needed to compile SDT declarations. Neither JSON library's implementation is compiled into the module.

To deliberately replace the module after changing the adapter, run `node scripts/sdt/build.mjs` without `--check`. Review the output and verify the build again. Update the source and binary digests in [the distribution check](../scripts/sdt/distribute.mjs) and run `npm run notices` in the studio repository.

## Voice interface

Call `_initialize()` once on a fresh instance. Read 128 consecutive float32 values at the byte address returned by `output()` after each `block`. Samples are mono surface velocity at 48,000 Hz. Raw output may exceed unity. Apply the same mixer and limiter in live and offline playback.

| Function                                                   | Contract                                                                                                                                                                                                              |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `init(type, modes, speed, stiffness, damping, mass, seed)` | Release the prior voice. Choose 0 for an impact or 1 for rolling and scraping. Use 1–16 modes. Input bounds are 0–10 m/s, stiffness 10⁵–10¹², damping 0–12 and mass 0.00005–1 kg. Seed is an unsigned 32-bit integer. |
| `mode(i, hz, amplitude, t60)`                              | Set a zero-based mode with frequency 20–20,000 Hz, relative pickup strength 0–4 and time to decay by 60 dB of 0.002–10 s.                                                                                             |
| `start()`                                                  | Enable the configured modes.                                                                                                                                                                                          |
| `texture(roughness, slipMs, load)`                         | For type 1, set roughness 0–1, relative sliding speed 0–10 m/s and load ratio 0–3 before each block. A zero rolling speed with nonzero slip produces a scrape. Releasing the load lets the resonator decay.           |
| `block(endSpeed)`                                          | Render one 128-sample block. Speed is in m/s. Type 0 launches the striker once. Type 1 interpolates rolling speed and load over the block.                                                                            |
| `drop()`                                                   | Release the interaction and resonator allocations. A new `init` can reuse the same instance.                                                                                                                          |

SDT couples a moving point mass to the surface during the first 400 impact samples, then lets the surface ring freely. For travel, two scales of seeded surface relief drive separate rolling and scraping forces. Roughness changes grain, relief and excitation strength. The [physics recording](physics-sound.md) supplies velocities in millimetres per second. Convert to metres per second before calling the adapter. The load control is a dimensionless ratio, so normalize the measured force to a reference load first.

## Licensing and release files

The studio and adapter use [GPL-3.0-or-later](../LICENSE). The toolkit's [license](https://github.com/SkAT-VG/SDT/blob/0509de418e7bebc8b37866b3b4458e0acc8cf1f4/LICENSE.txt) and [authors](https://github.com/SkAT-VG/SDT/blob/0509de418e7bebc8b37866b3b4458e0acc8cf1f4/AUTHORS.txt) accompany the BSD header notices and the Zig, WASI libc, emmalloc and musl notices in [third-party.txt](../public/third-party.txt).

After the site build, `npm run bundle:source` verifies the adapter and module and publishes the three original source archives, the adapter package and a `wasm32-wasi-runtime.tar.gz` source bundle. The bundle contains the target runtime, math library, headers and compiler support routines from the verified [Zig 0.14.1 source release](https://ziglang.org/download/0.14.1/zig-0.14.1.tar.xz). The compiler itself is an external build tool. The [site's source page](https://thomasrohde.github.io/kinetic-studio/licenses.html) links the archives and a `SHA256SUMS` manifest for that deployment.
