# Images and portable projects

**Export a project to move it to another browser or computer.** A project with images downloads as a single `.kinetic` file. A project with no images downloads as `.kinetic.json`. Both retain geometry recipes, material settings, animation and scene structure. Opening an exported project creates a new local copy.

A browser-local save stays in that browser's storage. Before clearing site data or switching profiles, keep a downloaded copy of important work.

## Working with images

Press **M → Images → Import images**, drop files onto the studio or paste a file from a compatible clipboard outside a text field. Drop one file onto a row under **Object → Texture maps** to import it and assign that channel together. The library shows dimensions, file type and size, name and current uses. Select the usage button to find those parts in the scene.

Use a PNG, JPEG or WebP still image. Transparent PNG or WebP works well for features that need cutouts. A color image supplies the visible appearance. A roughness or normal map carries numeric surface data. See [Surface mapping](mapping.md) for channel behavior and scale.

- **Reuse** the same asset ID across as many parts as needed. A linked copy can share geometry while using a different image, projection or finish.
- **Rename** an image to change its label. References use the stable ID.
- **Replace** a registered image under its existing ID to update every material that uses it. To change only some parts, register a separate image and update only those parts.
- **Remove** an unused image to exclude it from the next project export. Clear or redirect every material reference before removal. An undo or a saved recovery copy can still retain the previous image.

A project includes all registered images, even those currently unused, hidden or on unselected parts. **Original image bytes are preserved**, including embedded metadata such as EXIF location, comments and provenance. Review the files and your right to distribute them before sharing a project. Remove sensitive metadata from your own images before importing them.

A path on an agent's computer does not transfer a file to a browser. Use an authorized file input or another supported transport that supplies actual bytes. If your agent cannot deliver an image directly, save it locally and import it in the editor. The agent can then work with the resulting ID. [WebMCP](webmcp.md) documents the site tools and host constraints.

## Limits

| Resource                                                 |        Limit |
| -------------------------------------------------------- | -----------: |
| Scene JSON, UTF-8                                        |       16 MiB |
| Images per project                                       |           64 |
| Encoded bytes per image                                  |        8 MiB |
| Each image dimension                                     | 4,096 pixels |
| Encoded bytes across the project                         |       48 MiB |
| Pixels across the project                                |   33,554,432 |
| Distinct image bytes retained by undo and redo snapshots |      128 MiB |

The [limits](../src/assets/limits.ts) apply to the entire image manifest. Two identical files count once. Re-encoding or changing metadata can produce a different file even when the pixels appear identical. Reducing the resolution helps both the pixel and file-size limits. Increasing JPEG compression alone reduces the file size.

Rendering has an additional [texture budget](../src/render/surfaces/images.ts). The same image used as color and numeric data may need two GPU uploads. Reusing the image with a different wrapping mode can also require a separate upload. Changing only placement or tiling can reuse texture data.

## Project format

[Scene format v2](format.md) adds an optional `assets` array. Each record describes an image separately from its binary payload.

| Field             | Meaning                                                                        |
| ----------------- | ------------------------------------------------------------------------------ |
| `id`              | Stable project-local ID used in `material.maps`.                               |
| `name`            | Editable display label. Never interpreted as a filesystem path.                |
| `mime`            | `image/png`, `image/jpeg` or `image/webp`.                                     |
| `width`, `height` | Positive integer pixel dimensions after image orientation.                     |
| `size`            | Original file length in bytes.                                                 |
| `hash`            | SHA-256 of the original encoded bytes, as 64 lowercase hexadecimal characters. |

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

An existing v1 JSON project is migrated in memory when read. Original local records stay in place during the database upgrade. The next export writes a v2 scene. JSON alone is portable only when it has no image dependencies. The importer rejects a reference-only JSON file even when another open project happens to have the same image cached.

### Binary package v1

The package version is independent of the scene version. [The writer and reader](../src/assets/package.ts) use a 16-byte header. All integers are unsigned and little-endian.

|   Offset |    Bytes | Contents                                                                |
| -------: | -------: | ----------------------------------------------------------------------- |
|        0 |        8 | ASCII `KINETIC` followed by a zero byte, hex `4b 49 4e 45 54 49 43 00`. |
|        8 |        4 | Package version, currently `1`.                                         |
|       12 |        4 | Length `N` of the scene JSON in UTF-8 bytes.                            |
|       16 |      `N` | UTF-8 scene JSON containing the image manifest.                         |
| `16 + N` | Variable | Consecutive original image payloads in manifest order.                  |

Each image occupies exactly its declared `size` bytes. The next image begins immediately after the previous payload. There are no offsets supplied by the file, archive paths, compression layer or trailing records. The package length must equal `16 + N + sum(asset.size)` and cannot exceed 64 MiB plus the header.

The importer first checks the envelope, version, byte lengths, UTF-8 and scene schema, including references and aggregate budgets. It then verifies every image against its metadata and SHA-256, including when a matching hash is already cached. A hash can detect damaged or mismatched bytes. It does not authenticate the author.

[Image validation](../src/assets/image.ts) reads the [PNG](https://www.w3.org/TR/png-3/), JPEG or [WebP](https://developers.google.com/speed/webp/docs/riff_container) container before decoding. It checks dimensions and boundaries, verifies PNG chunk checksums and rejects animated PNG and WebP. Browser decoding uses [the image's orientation](https://developer.mozilla.org/en-US/docs/Web/API/Window/createImageBitmap), so a rotated JPEG may have its width and height reversed relative to its encoded frame. Temporary bitmaps are closed after validation.

The importer stages the full package before binding any of its new images. The editor then prepares geometry and rendering resources before switching projects. A failed import leaves the existing scene available.

## Lifetime and recovery

[AssetPool](../src/assets/pool.ts) holds one immutable blob per verified hash while it is in use. A registration owns its bytes until the editor submits the edit. The store's prepare callback calls `bind(candidate)` synchronously to associate the newly parsed manifest with those bytes before awaiting any model work. Current, pending, undo and redo documents retain their own manifests. A weak lookup index lets the browser reclaim bytes after the final owner goes away. Actual reclamation timing depends on garbage collection.

Validation runs serially. For files of at least 512 KiB, a [short-lived worker](../src/assets/image.worker.ts) checks the bytes, hashes the contents and detaches the image from its original file. The worker terminates on completion, failure, cancellation or a 20-second timeout. The renderer separately owns the decoded pixels and GPU resources.

[The library](../src/projects/library.ts) upgrades `kinetic-projects-v1` to IndexedDB schema version 2. It retains the `projects` store and adds an `images` store keyed by hash. Each project indexes the union of the image hashes used by its working copy, explicit checkpoint and previous distinct autosave. The editor starts a save when the manifest changes.

A write updates the document and its binary dependencies in [one IndexedDB transaction](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API/Using_IndexedDB). Other projects may share a blob. Removing a stored project or rolling its recovery copies forward drops a durable image only when no stored owner remains. An independently open session can still use its own in-memory copy. Save as a new project if another tab changed or removed the stored version.

On interruption the session draft contains metadata only. Recovery needs the referenced bytes to have reached durable storage. If the browser exits before a new image finishes saving, use the last valid checkpoint, a portable download or the original image. If an upgrade is blocked, close older studio tabs and retry. If browser storage is full or disabled, download a portable project promptly.

## Verification

Run `npm run test -- src/assets src/projects` for the [format and image tests](../src/assets/assets.test.ts) and [library tests](../src/projects/library.test.ts). These tests use small local image fixtures, a stub bitmap decoder and an isolated in-memory IndexedDB implementation. For a browser round trip, download a textured project, open it in a clean browser profile, check the map on the object, save locally, reload and inspect the editable material again.
