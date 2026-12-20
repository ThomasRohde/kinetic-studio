# Modeling with Sculta

Kinetic Studio uses [Sculta 0.4.7](https://github.com/wrong-nebula/sculta/tree/v0.4.7) locally in a module worker. The scene uses right-handed, Z-up millimetres. Angles on objects and `rot()` calls are degrees. Trigonometric functions in Sculta-Pipe take radians.

## Choose a recipe

Start with the [typed geometry definitions](../src/geometry/schema.ts) for dimensions you want to edit from the inspector. Use a self-contained Sculta-Pipe script for custom solids. A linked node uses `sourceId` to share an existing solid while retaining its own transform, finish and animation. Place pieces that need independent motion on separate nodes.

For example, the following geometry cuts an axial bore in a bevelled plate. Use it as the `geometry` field of a node or in [`geometry_eval`](webmcp.md) before committing a change.

```json
{
  "kind": "box",
  "width": 40,
  "depth": 24,
  "height": 6,
  "operations": [
    { "kind": "bevel", "width": 0.5 },
    {
      "kind": "subtract",
      "shape": { "kind": "cylinder", "radius": 4, "height": 10 },
      "position": [10, 0, 0]
    }
  ]
}
```

The plate is centred at the origin. The cutter extends through both faces. Operations run in list order.

| Family                       | Shape fields in mm unless noted                                                                                                       |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `box`                        | `width` along X, `depth` along Y and `height` along Z                                                                                 |
| `sphere`, `cylinder`, `cone` | `radius`, plus `height` for cylinder and cone. A cone also takes `topRadius`, which can be zero.                                      |
| `pipe`                       | `outerRadius`, `innerRadius`, `height`                                                                                                |
| `torus`                      | Major `radius` and smaller minor radius `tube`                                                                                        |
| `gear`                       | `teeth` from 4 to 200, `module`, `height`, optional `bore` **radius**. The pitch diameter is module times tooth count.                |
| `extrude`                    | XY `points` forming a simple polygon and `height`. The top and base sit at ±half the height.                                          |
| `revolve`                    | `points` as ordered [radius, Z] pairs. Repeat the first point to close a hollow profile. An open profile closes to the rotation axis. |

Round shapes other than gears accept an optional integer `segments` from 3 to 128, capped at 96 for spheres and tori. The implicit value is 64. Lower segment counts can be useful for faceted details and previews.

- `bevel` takes `width`, optional `edges` (`all`, `vertical`, `top_rim`, `bottom_rim`, `outer_rim` or `sharp`) and optional `segments` from 1 to 8. Inspect warnings for widths clamped to fit small edges.
- `shell` takes `thickness` and optional `openTop` (defaults to true).
- `linear` takes a three-axis `step` and `count`. `radial` takes `radius`, `count` and optional `axis` (defaults to Z). Each pattern accepts 2–256 copies.
- `union`, `subtract` and `intersect` take a primitive `shape` with optional `rotation` then `position` applied to the operand. The operand itself has no operations. For compound cutters, use source.

### Direct source

The following example makes a plate with six precisely spaced holes. Paste the script into a source editor or send it as the string in `{ "kind": "source", "source": "…" }`.

```text
units("mm")
smooth(34)
plate = cyl(24, 4, segs=96)
  | bevel(top_rim, 0.3)
  | cut(cyl(2, 8), at=[(17*cos(i*pi/3), 17*sin(i*pi/3), 0) for i in range(6)])
```

The worker evaluates the text unchanged with the initial unit set to millimetres. Leave out `units()` or use `units("mm")`. Imports, file paths passed to loading functions and external asset resolution are unavailable. The browser package receives no filesystem handle. Model text is input to Sculta's parser and is never executed as JavaScript.

By default the last visible solid is exported. Add `"scene": true` to keep multiple named parts or explicit `inst()` copies together in one local coordinate system. Names starting with an underscore denote helpers. Leave the node material null to retain source finishes. Setting a node material overrides the finish across the whole component. Choose **Use source** to restore the original appearance. [Texture coordinates](mapping.md) are derived from the local component or its supplied UVs before animation. Surface pins follow the evaluated transform. A changed recipe invalidates references that depended on the old shape.

For advanced work see the [Sculta-Pipe reference](https://github.com/wrong-nebula/sculta/blob/v0.4.7/docs/reference/language-and-formats.md). The [Tidal example](../src/examples/wave.ts) samples closed cubic contours, pierces them with inner loops, extrudes the result and turns matching bearings from radial profiles.

## From an edit to a frame

1. The [client](../src/geometry/client.ts) submits one component at a time to a dedicated [worker](../src/geometry/worker.ts). Vite resolves the worker and `sculta-3d/sculta.wasm?url` relative to the build's configured base. The browser loader accepts the fetched response directly.
2. One resident engine creates an isolated session for each changed recipe. The [compiler](../src/geometry/compile.ts) uses strict evaluation, checks the observation and releases the session in a `finally` block. Generated patterns use the preceding observation to check triangle counts before copying. Source scripts keep their original line numbers.
3. Sculta's [JavaScript API](https://github.com/wrong-nebula/sculta/blob/v0.4.7/docs/how-to/embed-wasm-js.md) exposes binary mesh and scene exports. At this version it has no documented direct Three.js-compatible vertex/index buffer view. `exportBytes("glb")` handles a single solid. `exportSceneBytes("glb")` retains local transforms, materials and repeated meshes in a component. The loader copies bytes out of the growable WASM heap. The worker transfers the owned `ArrayBuffer` to the main thread without JSON, Base64 or another full-buffer clone.
4. [Assembly](../src/render/assembly.ts) parses each new GLB once. It wraps the whole scene in a +90° X rotation and a scale of 1,000 to return from glTF's Y-up metres to Z-up millimetres. Source text plus output scope identifies the asset. Identical definitions share geometry. Local motion, camera edits and finish changes reuse the existing meshes.
5. The [store](../src/core/store.ts) owns the project transaction. A successful edit swaps in the staged assets if its project and revision are still current. Failure discards staged resources and leaves the visible scene intact. Unreferenced geometries and materials are disposed.

Sculta sessions support checkpoints, rollback and undo, exercised in the [kernel tests](../src/geometry/compile.test.ts). An editor undo also covers hierarchy, motion, materials and selected objects. Keeping history in the scene document lets the app recover even when it must terminate the worker during a synchronous call.

## Reading diagnostics

Results describe the local component in millimetres before scene transforms. They include bounds, dimensions, summed volume in mm³, part and component counts, vertices, triangles, topology and warnings. Multiple parts can overlap, so their summed volume can double count space. Explicit `inst()` nodes are absent from the kernel's named-parts dictionary. For that case a second private session inspects the actual exported GLB through an in-memory asset.

Commit requires strict Boolean results, positive volume, consistent winding, watertight topology, finite bounds and zero open edges, non-manifold elements and degenerate faces. When a cut fails, extend the cutter through the target, verify that material remains and reduce bevel widths near short edges. For many identical objects, use linked nodes instead of multiplying the mesh in one pattern.

A clean mesh can still interfere with another object. [Atlas clearance tests](../src/examples/planetary.test.ts) slice the exported tooth profiles and bound relative motion between samples over one full pitch. [Tidal tests](../src/examples/wave.test.ts) check a closed motion cycle, axial separation, washer seating and the clearance between the full rotor sweep and the rails. These checks cover those examples. The editor does not simulate loads, friction or manufacturing tolerances.

### Limits and cancellation

| Boundary                     | Limit                                                                                                          |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Source and generated recipes | 131,072 UTF-16 code units per source, 4,096 profile points, 32 operations, 2,048 combined pattern copies       |
| Component                    | 1,024 named parts, 400,000 triangles, 32 MiB binary output and coordinates within ±10,000,000 mm               |
| Worker                       | One active request, up to 1,024 waiting requests, 20 seconds for each active request including initial startup |
| Assembly                     | 160 MiB of new mesh data per transaction and six million triangles across all nodes                            |

Sculta applies its own parser and resource limits. A large raw script can exhaust memory or reach the timeout before output checks run. Cancelling a waiting call removes it from the queue. Cancelling a running call, a timeout or a WASM trap discards the worker. The next queued request starts a new one. An ordinary modeling error leaves the engine available.

### Measurements

Two local runs in headless Chrome 159 on Windows exercised the development worker under the repository subpath. Each run started with a 32-tooth gear, then awaited 200 uncached calls sequentially. The recipes cycled from 24 to 43 teeth with module 1.75, a 6 mm bore radius, a 0.1 mm top bevel and heights increasing from 6 mm by 0.001 mm per call.

| Worker round trip                |   Run 1 |    Run 2 |
| -------------------------------- | ------: | -------: |
| First request including startup  |  605 ms | 2,339 ms |
| Median over 200 subsequent edits | 39.3 ms |  68.8 ms |
| 95th percentile                  | 71.6 ms |  96.4 ms |

These are elapsed times through transfer of the GLB to the main thread. They exclude Three.js parsing and drawing. Machine load varied between runs. In the second run, 17,680,156 bytes arrived in 13.94 seconds while an empty page received 839 animation-frame callbacks. One worker handled all 201 calls. An invalid function returned a modeling error and the next valid edit succeeded. Cancelling a subsequent queued request and an active request rejected both with `AbortError`. The remaining request completed on a fresh worker. The [client tests](../src/geometry/client.test.ts) exercise those races, the timeout and queue disposal deterministically.

## Source export

`geometrySource(geometry)` returns one local recipe with an explicit unit. [`exportSculta`](../src/geometry/export.ts) produces a static assembly at the requested time and explode setting. It includes visible nodes or the selected visible subtrees, composes nested transforms and pivots, and emits basic material overrides. PBR image maps, procedural finish details and physics definitions require the editable project. Use textured GLB for interchange of rendered surfaces. Shared recipes are evaluated once and copied to named outputs. Keep the [project file](format.md) for editable links, animation, lighting and camera settings.

To inspect a downloaded snapshot from a checkout with dependencies installed, run

```sh
node node_modules/sculta-3d/bin/sculta.mjs eval --strict --scene --json assembly.sculta
```

Assembly composition uses the names recorded in kernel diagnostics. The exporter can also bind one anonymous mesh expression automatically. Explicit `inst()` scripts and stateful transaction calls may require copying the local source separately. In a combined file, macros and scalar variables share a namespace, and bare smoothing and pivot directives set defaults for the entire scene. Prefer per-part modifiers for precise control. Large assemblies can exceed Sculta's single-script statement budget even when each part works independently in the studio.
