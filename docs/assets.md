# Images, recordings and portable projects

**Export a project to move it to another browser or computer.** A project with images or recordings downloads as a single `.kinetic` file. A project without those assets downloads as `.kinetic.json`. Both retain geometry recipes, material settings, animation, sound controls and scene structure. Opening an exported project creates a new local copy.

A browser-local save stays in that browser's storage. Before clearing site data or switching profiles, keep a downloaded copy of important work.

[Procedural finishes](procedural-finish.md) store the recipe, physical mapping, seed, resolution and weather parameters. Studio regenerates the maps locally. These caches do not consume image IDs in the manifest. A project with only generated textures still downloads as JSON. [GLB export](interchange.md) bakes supported appearance into the model. Keep the editable project to change the recipes.

## Working with images

Press **M → Images → Import images**, drop files onto the studio or paste a file from a compatible clipboard outside a text field. Drop one file onto a row under **Object → Texture maps** to import it and assign that channel together. The library shows dimensions, file type and size, name and current uses. Select the usage button to find those parts in the scene.

Use a PNG, JPEG or WebP still image. Transparent PNG or WebP works well for features that need cutouts. A color image supplies the visible appearance. A roughness or normal map carries numeric surface data. See [Surface mapping](mapping.md) for channel behavior and scale.

- **Reuse** the same asset ID across as many parts as needed. A linked copy can share geometry while using a different image, projection or finish.
- **Rename** an image to change its label. References use the stable ID.
- **Replace** a registered image under its existing ID to update every material that uses it. To change only some parts, register a separate image and update only those parts.
- **Remove** an unused image to exclude it from the next project export. Clear or redirect every material reference before removal. An undo or a saved recovery copy can still retain the previous image.

## Working with recordings

Select a part and open **Sound** to import a WAV or MP3. You can also drop recordings onto the studio when no dialog is open. Drop images and recordings separately. Attach the imported recording to a part, choose a trigger and adjust its gain and pitch. For a ratchet, try a tick every 30° of a spinning axle. A 120°/s spin gives four strikes per second.

Use the clip start and end to skip silence or shorten a tail. Rate changes playback speed and pitch together. Enable looping for sustained sounds. These edits are reversible. The entire recording stays in the project. Replacing a recording under its existing ID changes every reference. If a replacement would cut off an existing trim range, adjust those clips first. Detach all clips before removing the recording.

Use mono or stereo WAV with 8, 16, 24 or 32-bit integer PCM or 32-bit IEEE float, or a standard MPEG Layer III file. Constant and variable bit rates are supported. A browser must be able to decode the file. If a recording has unusual tags, a compressed WAV codec or an unsupported container, export it as a 48 kHz PCM16 WAV. This is also a good choice for short seamless loops because MP3 playback can include encoder padding. The studio centres stereo recordings into one mono source before spatial placement. Keep an original stereo master separately.

## Sharing and agent transfers

A project includes **every registered original file**, including unused assets, untrimmed audio, muted recordings and metadata such as EXIF location, artist tags and comments. Review files and distribution rights before sharing. Cut private material and remove sensitive metadata before import.

For work with no person present, an [unattended session](unattended.md) permits imports from the sites that you list.

A path on an agent's computer does not transfer a file to a browser. Use an authorized file input or another supported transport that supplies actual bytes. If your agent cannot deliver a file directly, save it locally and import it in the editor. The agent can then work with the resulting ID. [WebMCP](webmcp.md) documents the site tools and host constraints.

For recordings, use `asset_import` with `media: "audio"` on `choose`, `inline` or `begin`. Omitting `media` selects images. The [audio adapter](../scripts/transfer-audio.mjs) uses the [same file transfer](../scripts/transfer-image.mjs) as textures. Only use it with an authorized file and site tab. It supplies bytes directly to the tool, checks the returned hash and releases cancelled transfers. The transport accepts 192 KiB inline or up to 48 KiB per ordered chunk. The transfer remembers its media type and original project revision. Inspect the returned asset ID and current revision before editing the scene.

If a recording is attached, connected agents can measure the mix. To let them receive rendered audio excerpts, check **Sound → Recordings → Allow sample previews**. This permission stays in the current editor session and resets when you switch projects or change assets.

## Limits

| Resource                                                 |        Limit |
| -------------------------------------------------------- | -----------: |
| Scene JSON, UTF-8                                        |       16 MiB |
| Images and recordings combined                           |           64 |
| Encoded bytes per file                                   |        8 MiB |
| Duration per recording                                   |        120 s |
| Duration of all recordings                               |        180 s |
| Source sample rate                                       |    8–192 kHz |
| Each image dimension                                     | 4,096 pixels |
| Encoded bytes across the project                         |       48 MiB |
| Pixels across the project                                |   33,554,432 |
| Distinct asset bytes retained by undo and redo snapshots |      128 MiB |

The [limits](../src/assets/limits.ts) apply to the entire manifest. Two identical files count once. Re-encoding or changing metadata can produce a different file even when it looks or sounds identical. Reducing image resolution or shortening a recording before import helps with both the encoded and decoded limits.

Rendering has an additional [texture budget](../src/render/surfaces/images.ts). The same image used as color and numeric data may need two GPU uploads. Reusing the image with a different wrapping mode can also require a separate upload. Changing only placement or tiling can reuse texture data.

## Project format

[Scene formats v2, v3 and v4](format.md) have an optional `assets` array. Each record describes an image or recording separately from its binary payload.

| Field                    | Meaning                                                                        |
| ------------------------ | ------------------------------------------------------------------------------ |
| `id`                     | Stable ID used in `material.maps` or `sound.sources[].clip.assetId`.           |
| `name`                   | Editable display label. Never interpreted as a filesystem path.                |
| `mime`                   | `image/png`, `image/jpeg`, `image/webp`, `audio/wav` or `audio/mpeg`.          |
| `width`, `height`        | Image dimensions after orientation, in pixels. Images only.                    |
| `duration`               | Length of the source recording in seconds. Audio only.                         |
| `channels`, `sampleRate` | Original channel count and sampling rate in Hz. Audio only.                    |
| `size`                   | Original file length in bytes.                                                 |
| `hash`                   | SHA-256 of the original encoded bytes, as 64 lowercase hexadecimal characters. |

Each ID and hash must be unique within the manifest. Map values are IDs, so material edits, snapshots and ordinary tool responses do not carry the binary content. This material uses the `oak-grain` image in a box projection with a 120 × 80 mm tile.

```json
{
  "color": "#ffffff",
  "metalness": 0,
  "roughness": 0.52,
  "maps": { "baseColor": "oak-grain" },
  "mapping": { "mode": "box", "size": [120, 80], "rotation": 90 }
}
```

This sound source uses a recording with the project ID `strike`. Clip offsets are in seconds, gain in dB and pitch in semitones.

```json
{
  "targetId": "ratchet",
  "clip": { "assetId": "strike", "start": 0.003, "end": 0.22, "rate": 1.15 },
  "gain": -5,
  "pitch": 2,
  "bindings": [{ "kind": "tick", "axis": "z", "interval": 30 }]
}
```

An existing v1 JSON project is migrated in memory when read. Original local records stay in place during the database upgrade. The next export writes a v2 scene unless new features require v3. Both use the same binary package when media is present. JSON alone is portable only when there are no binary dependencies. The importer rejects a reference-only JSON file even when another open project happens to have the same file cached.

### Binary package v1

The package version is independent of the scene version. [The writer and reader](../src/assets/package.ts) use a 16-byte header. All integers are unsigned and little-endian.

|   Offset |    Bytes | Contents                                                                |
| -------: | -------: | ----------------------------------------------------------------------- |
|        0 |        8 | ASCII `KINETIC` followed by a zero byte, hex `4b 49 4e 45 54 49 43 00`. |
|        8 |        4 | Package version, currently `1`.                                         |
|       12 |        4 | Length `N` of the scene JSON in UTF-8 bytes.                            |
|       16 |      `N` | UTF-8 scene JSON containing the asset manifest.                         |
| `16 + N` | Variable | Consecutive original files in manifest order.                           |

Each file occupies exactly its declared `size` bytes. The next file begins immediately after the previous payload. There are no offsets supplied by the file, archive paths, compression layer or trailing records. The package length must equal `16 + N + sum(asset.size)` and cannot exceed 64 MiB plus the header.

The importer first checks the envelope, version, byte lengths, UTF-8 and scene schema, including references and aggregate budgets. It then verifies every file against its metadata and SHA-256, including when a matching hash is already cached. A hash can detect damaged or mismatched bytes. It does not authenticate the author.

[Image validation](../src/assets/image.ts) reads the [PNG](https://www.w3.org/TR/png-3/), JPEG or [WebP](https://developers.google.com/speed/webp/docs/riff_container) container before decoding. It checks dimensions and boundaries, verifies PNG chunk checksums and rejects animated PNG and WebP. Browser decoding uses [the image's orientation](https://developer.mozilla.org/en-US/docs/Web/API/Window/createImageBitmap), so a rotated JPEG may have its width and height reversed relative to its encoded frame. Temporary bitmaps are closed after validation.

[Recording validation](../src/assets/audio.ts) checks [RIFF chunks](https://learn.microsoft.com/en-us/windows/win32/xaudio2/resource-interchange-file-format--riff-) and the PCM block layout or walks each [MPEG audio frame](https://samples.ffmpeg.org/A-codecs/sf/mpeg_header.html). It checks source duration, sample rate and channel count before invoking the browser's [offline decoder](https://developer.mozilla.org/en-US/docs/Web/API/BaseAudioContext/decodeAudioData). The source is resampled to 48 kHz and mixed to mono. No audio device is needed for import.

The importer stages the full package before binding any new assets. The editor prepares geometry and rendering resources before switching projects. A failed import leaves the existing scene available.

## Lifetime and recovery

[AssetPool](../src/assets/pool.ts) holds one immutable blob per verified hash while it is in use. A registration owns its bytes until the editor submits the edit. The store's prepare callback calls `bind(candidate)` synchronously to associate the newly parsed manifest with those bytes before awaiting any model work. Current, pending, undo and redo documents retain their own manifests. A weak lookup index lets the browser reclaim bytes after the final owner goes away. Actual reclamation timing depends on garbage collection.

Validation runs serially. For images of at least 512 KiB, a [short-lived worker](../src/assets/image.worker.ts) checks the bytes, hashes the contents and detaches the image from its original file. The worker terminates on completion, failure, cancellation or a 20-second timeout. The renderer separately owns the decoded pixels and GPU resources.

The recording cache is keyed by content hash. It retains up to 64 mono buffers totalling at most 8,640,000 samples (34,560,000 bytes), evicting the least recently used first. Decoder scratch memory, active playback and export buffers are separate. A cache miss can always reload the samples from a retained original. Undo entries, project JSON and agent responses contain no decoded audio.

[The library](../src/projects/library.ts) uses IndexedDB schema version 2 of `kinetic-projects-v1`. Its existing `images` store and `byImage` index now cover both images and audio. Each project indexes the union of the hashes used by its working copy, explicit checkpoint and previous distinct autosave. The editor starts a save when the manifest changes.

A write updates the document and its binary dependencies in [one IndexedDB transaction](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API/Using_IndexedDB). Other projects may share a blob. Removing a stored project or rolling its recovery copies forward drops a durable asset only when no stored owner remains. An independently open session can still use its own in-memory copy. Save as a new project if another tab changed or removed the stored version.

On interruption the session draft contains metadata only. Recovery needs the referenced bytes to have reached durable storage. If the browser exits before a new asset finishes saving, use the last valid checkpoint, a portable download or the original file. If an upgrade is blocked, close older studio tabs and retry. If browser storage is full or disabled, download a portable project promptly.

## Verification

Run `npm run test -- src/assets src/projects` for the [image](../src/assets/assets.test.ts), [recording](../src/assets/audio.test.ts) and [library tests](../src/projects/library.test.ts). They use local fixtures, stub decoders and an isolated in-memory IndexedDB implementation.

After building the site, run `npm run test:browser -- audio-asset.spec.mjs` with a WebMCP-capable Chrome. The [browser journey](../tests/browser/audio-asset.spec.mjs) imports a generated WAV, attaches a mechanical trigger, saves and reopens the project in a clean profile. It compares the original encoded bytes and rendered WAVs, then replaces the source and checks that the sound changes. See [the sound test guide](sound-journeys.md) for the MP3 check and other browser journeys.
