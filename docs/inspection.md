# Model inspection

## At the bench

Select a part, several parts or a parent assembly. In the viewport shading menu choose **Inspect model…** or press **Shift I**. The first picture samples the moment the window opens. Playback, selection and the editor lens remain independent. Plain **I** still places a pin.

- **Focus** switches between the selection and the visible model. Include children, linked instances and their variations, downstream motion, or the driving components too. A literal solid selection excludes children. Hidden branches stay hidden.
- **Ghost** keeps context with adjustable opacity. Use **Isolate** for a crowded mechanism. **Surround** leaves the rest of the model shaded. A foreground part can occlude the focus.
- **Display** switches from shaded to clay, wireframe, shaded wireframe, view-space normals, flat material IDs or highlight. Material IDs use stable colors derived from finish names or local colors. Select a color in the image or legend for exact swatch matches and assignment counts. Edges can be blended, different finishes can coincide and the legend shows at most 48 finishes. Confirm bindings in the object inspector.
- **Section** keeps one side of a world X, Y or Z plane. Slide the position, enter millimetres or reverse the kept side. Rose contours intersect actual posed surface triangles. The opening is uncapped. A contour is a viewing aid, never a thickness or collision measurement.
- **Contact sheet** shows four angles, or front and isometric for three poses. A common fit across times preserves scale. The interval shifts inside the duration at either end. The PNG link saves the current render. **Keep as before** holds one image and settings in this tab. Edit the model, reopen inspection and choose **Match reference**. Drag the divider. Lighting, stage, scope, lens, explode override, times and output size follow the reference. A pinned lens may crop a large correction. Clear or replace the reference to reframe. References are temporary and do not enter project files.

## Review a clearance

Open a completed study in Export → Jobs. Filter on the case, participant or state. The focus icon beside a reading opens the sampled pose with an orange solid and a cyan peer, or a blue datum for ground. The two solid IDs are the witnesses at that sample. **Their assemblies** shows the immediate parents including descendants. The case disclosure gives the original targets and method.

**Jump to pose** intentionally selects the witnesses, pauses and frames them at the measured time and explode setting. Use **Keep as before** first to compare a repair. After the edit, press **Shift I** and choose **Check same solids**. Open the new reading, then **Match reference**. A new measurement only appears after a new check. The repeat uses the same literal solids, tolerances, mode and pose. If the nearest part within a group or the open search results could have changed, rerun the full study as well.

Signed ground distances include the datum height. Bounds separation is a conservative lower bound. Overlap of boxes asks for a closer look. Surface contact and crossing tests do not return penetration depth and interior probes can miss containment. All results are sampled. Nothing is certified for motion between samples.

## Agent comparison

Ask `studio_describe` for `perception`. On FOUNDRY run `scene_capture` with these arguments. Start with `estimate: true` to see workload and candidates without rendering.

```json
{
  "inline": true,
  "inspection": {
    "ids": ["focus"], "scope": "driven", "mode": "highlight",
    "context": "ghost", "ghostOpacity": 0.045
  },
  "views": ["front", "iso"],
  "times": [4, 5.35, 6.65],
  "labels": true, "width": 400, "height": 310
}
```

The text block includes revision, targets, assignments, colors, pose-specific bounds, pixel origins, actual lenses and a replay object. Selection, target and assignment lists are bounded. Candidate counts precede cropping, clipping and occlusion. Text-only hosts can omit `inline` and use the same metadata. To compare after editing, spread `replay` into a new request with the **same** inspection and `inline: true`. For an original `ids: "selection"` pin explicit IDs if selection might change. Replay carries exact cameras, times and lighting. Omit named views, projection and fit when supplying cameras. A non-fixed series returns only the first timestamp's lenses for replay.

For a section use `"inspection": {"ids":["optics"],"mode":"clay","section":{"normal":[-1,0,0],"offsetMm":34}}`. The retained half satisfies `dot(unit normal, world XYZ) >= offsetMm`. This example keeps X ≤ −34 mm. A pair uses `{"ids":["blade0"],"peers":["blade1"],"mode":"clearance","scope":"nodes"}`. Use a `datum` plane instead of peers for ground. Get measurements from `scene_validate` or a production study.

Up to 12 images, 128–2,048 px per cell side, 4,096 px per sheet side, 4,194,304 total pixels and 18 million source triangle samples. The transient snapshot is limited to 24,000 meshes and 192 MiB. Sections accept up to 120,000 edge segments. Inline PNG has a separate size limit. Split large grids, shrink cells or isolate fewer solids. The renderer releases a failed or timed-out context. Refractive GPU passes may differ in the last color bit. Match measured values, geometry and lenses rather than comparing PNG file hashes.

See [validation](validation.md), [lighting controls](render-quality.md) and `tests/browser/inspection.spec.mjs`.
