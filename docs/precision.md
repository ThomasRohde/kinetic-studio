# Detail, tessellation and light

Select a solid. Under **Normals**, choose **Flat**, **Smooth** or **As modelled**. With Smooth, set the crease angle in degrees. At 32°, edges with a smaller dihedral angle can share lighting. A 90° rim remains sharp. The angle is measured between adjacent face normals. A very high setting blends across more edges and can soften a deliberate break. A low setting can reveal facets again. Choose **Follow source** on a linked solid to follow its master's choice.

```json
[
  { "op": "update", "id": "barrel", "patch": { "shading": { "mode": "smooth", "crease": 32 } } }
]
```

Use a project ID and revision with these commands in `scene_apply`. `shading: null` clears the override. `geometry_inspect` with `detail: "regions"` returns effective shading and finish bindings. For a multi-part Sculta component choose **Include all named parts** or use `geometry: {kind:"source",scene:true,source:…}`. Single-result evaluation emits the final solid only. Prefix construction helpers with an underscore. See the [profile reference](profiles.md).

### What changes

Studio shares an immutable render variant per geometry and crease. Vertices at exactly equal float positions across UV splits can participate. Corners need a common edge and pass the dihedral test. The sum of face normals is weighted by corner angle. Position tolerance never fuses neighbouring walls. Triangle order stays intact. The section, clearance, bounding volume and collision workflows see the same surface positions. Boolean input and source topology are untouched. Thin gaps and isolated point contacts stay separate.

Smooth shading does not change the silhouette or the accuracy of a bore. For a circular section with radius *r* and *n* equal sides, the inward chord error is *r* × (1 − cos(π / *n*)). At 24 mm radius, 24 segments give about 0.205 mm and 120 give about 0.0082 mm. Choose tessellation for the job first. Use the crease for highlights.

A render variant can require a separate position stream for hard corners. The guard is 400,000 faces per triangulated mesh and 160 MiB of variants in the pool. Reuse settings or select source normals for very large surfaces.

### Real browser comparison

Run `node scripts/production/precision.mjs` with `STUDIO_URL` set to the preview base including the trailing slash. Uses Chrome with WebMCP, the export dialog and FFmpeg. Results land under `.test/p23/precision` or `OUT`. The two plates are made exclusively from Studio PNGs.

**comparison.png** shows 24 segments flat, 24 segments smooth and 120 segments smooth. The third column is the visual reference. Each measurement uses the same orthographic camera, light and 486 × 390 gate. RGB error is the average absolute channel difference across the whole image on a 0–255 scale, including the background. Each row represents one complete multi-region component.

| Component | 24 segments | 120 segments | Triangles saved | Flat error | Smooth error |
|---|---:|---:|---:|---:|---:|
| Turned spool | 1,104 | 5,520 | 80.00% | 1.8949 | 0.8416 |
| Lofted cowl | 668 | 3,356 | 80.10% | 3.1290 | 0.4605 |
| Lined tube | 768 | 3,840 | 80.00% | 1.9276 | 0.6782 |
| Extruded flange | 700 | 3,388 | 79.34% | 0.7432 | 0.5780 |

**regions.png** compares a single shared steel assignment to released overrides exposing the named Sculta regions. The sleeve has four assignments to three finishes. Its gunmetal keeper and inner lining remain linked. The GLB stream checks require identical exported positions and normals across that material change.

Including the four X mirrors, Chrome exported 6,480 triangles at the lower resolution and 32,208 at the higher one. Flat and smooth GLBs at 24 segments have the same decoded triangle-coordinate digest. The normals changed on 3,760 triangles. Maximum normal length error was below 5 × 10⁻⁸ and all corner normals faced the winding. Four ground heights and four mesh-to-mirror gap checks matched exactly. These results cover the illustrated components. Image errors depend on the renderer.
