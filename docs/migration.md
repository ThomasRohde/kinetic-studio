# Opening older projects in Kinetic Studio 2.3

**Keep the portable file you started with.** To try a change in a separate project, choose **File → Save as**. To move work to another computer, choose **Export → Project**. The project library and its recovery copies belong to this browser profile.

## What happens when you open a project

- **Open project** stages the selected working copy. Opening it, playing the animation, selecting parts and framing the scene leave the existing stored text, timestamp and write token alone. Defaults added while reading an older file and the current tab’s revision bookkeeping stay in memory.
- A project edit resumes autosave. **Save** explicitly records a checkpoint, including the current camera and selection. When a pre-2.3 record is first written or an existing working copy first moves to a newer document format, Studio retains its previous stored text and media references as **Original**. Subsequent saves keep that first original.
- **Import project file** reads the source into a new local project with a new project ID and revision zero. It preserves part, material, motion, attachment and other internal identifiers. A downloaded file remains untouched. A subsequent format promotion preserves the first local working copy, with its local ID.
- **Open project → Original**, **Checkpoint** and **Previous** each open a new project ending in _Recovered_. **Previous** follows the latest distinct autosave. **Checkpoint** follows the last explicit save. The available buttons depend on which copies exist. Deleting a project also deletes its recovery copies.

A stale tab cannot replace another tab’s edits. If a save reports a conflict, choose **Save as** to preserve that tab’s work. Open the other copy separately to compare changes.

## Document versions

| Scene version | Reader and edit behavior                                                                                                                                                                                                                                                                               |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1             | Reads historical JSON as version 2 in memory, retaining the original scene and internal IDs.                                                                                                                                                                                                           |
| 2             | Supports inline materials, instances, scalar tracks, images, recordings and physics. Ordinary edits can stay at version 2.                                                                                                                                                                             |
| 3             | Adds shared finish definitions, inherited materials, reflected instances, richer lighting, vector keyframes, return timing and additional curves. Kinetic Studio 2.2 reads through version 3.                                                                                                          |
| 4             | Carries production features including linked assemblies, attachments, constraints, region finishes, procedural materials, shading, new lighting settings, friction sound bindings, shot cameras and bookmarks. It also supports projects with more than 4,000 nodes or more than 4,000 named finishes. |

Using a newer feature promotes the document in the same transaction as the edit. Removing a feature later can leave the newer version in place. Undoing the original promotion restores the previous document. Keep an older copy for collaborators using older editors. Manually changing a version number can make the file unreadable.

JSON serialization orders object keys consistently while keeping array order, source strings and identifiers. Earlier files may have different whitespace, property order and omitted defaults. The pre-migration working copy retains its stored text exactly. A project ID or revision change can also change the bytes of a newly exported copy.

## Images, recordings and generated surfaces

Without registered binary assets the export is a UTF-8 `.kinetic.json` scene. With registered images or audio it is a self-contained `.kinetic` file. The [binary envelope](assets.md#binary-package-v1) stays at version 1. Scene versions and envelope versions are independent.

Each manifest entry has a content hash and a stable reference ID. Working copies, checkpoints, previous saves and originals share one browser payload per hash. The library retains that payload until the last project or recovery reference is removed. Import validates dimensions, media metadata, sizes and hashes before the active scene changes.

A [procedural finish](procedural-finish.md) stores its recipe, seed, resolution and weathering controls. Studio regenerates the maps from those settings. A shared definition can serve many parts. Generated preview pixels, masks, thumbnails and render caches stay outside the project. Original image inputs and explicitly registered texture maps still travel with the package. For exact appearance across different rendering engines, export a rendered reference as well.

## Failed imports and recovery

Studio checks the envelope, schema, references, asset payloads and staged geometry before replacing the scene. Unsupported versions, unknown fields, missing media, broken links and failed geometry leave the previous scene active. Open a complete package for a project that references binary assets. A metadata-only JSON fragment cannot replace the original image or recording.

On an interrupted save Studio attempts to keep a tab-local metadata draft. On restart it compares parsed scenes to ignore formatting-only differences. A changed draft opens as a separate recovered project once its media can be verified. Missing media or an unrelated save will not silently mark that draft as recovered.

Storage quota, browser privacy settings, clearing site data and abrupt process termination can prevent recovery. The tab can hold only one pending draft. A later interruption can replace it. A draft can recover media only after the bytes reached browser storage. Download an editable project before closing a temporary profile, changing browsers or clearing storage.

## Verification

Run the following checks after building the application.

```sh
npx vitest run src/projects src/assets
npx playwright test migration.spec.mjs
```

The browser tests seed a disposable version-1 library, exercise deliberate and passive viewing, check the three recovery paths, verify a current procedural project and an existing media package, and reject malformed input. The unit tests additionally check every bundled scene, deterministic map regeneration and migration rollback.

To include a private version-3 reference, set `KINETIC_22_PROJECT` to a read-only project copy and `KINETIC_22_SHA256` to its expected 64-character digest from a trusted manifest. Run the same browser test with a private Playwright output directory. It verifies the input before and after the cycle, adds a camera bookmark, saves, closes, reopens, exports and reimports. The test compares each original scene field and array position, allowing new defaults, and checks that the saved and reopened export bytes match. Keep test downloads and traces private.
