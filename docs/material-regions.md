# Material regions

A Sculta component can be one moving object with several distinct surfaces. A pressure gauge can have a powder-coated body, a glass dial, a luminous index and a metal bezel. Name the parts that need their own finish. Use separate objects for parts that move independently.

## Try a pressure gauge

From a blank scene, ask `studio_describe` for `{"topic":"surfaces"}`. Its runnable `commands` define three shared finishes, the gauge and a mirrored copy. Use the returned `projectId` and `revision` with `scene_apply`. First send `estimate:true`, then `dryRun:true`. Check each result before submitting the same commands without either option. The [browser test](../tests/browser/surfaces-23.spec.mjs) does this and exercises the human editor.

The recipe inside the first node uses **Include all named parts** (`scene:true`). The single-result mode includes only the final solid.

```python
caseback = cyl(15,5,segs=48) | mat(materialId="oxide")
dial = cyl(12,1,segs=48) | move(0,0,3) | mat(materialId="glass")
bezel = pipe(15,12.1,2,segs=48) | move(0,0,3.5) | mat("brass")
```

`mat(materialId="glass")` takes one quoted, literal project ID. Set its properties in the palette. Existing Sculta `mat("brass")` and native inline factors still work. A coincidental match between a native name and a project ID creates no link. Studio resolves the project syntax at the kernel boundary. External Sculta tools require a native equivalent. Keep part names stable when revising a recipe. Region keys use ASCII letters, digits and underscore, start with a letter or underscore, exclude `__proto__` and are at most 256 characters long. Prefix construction helpers with an underscore. A component allows up to 1,024 project bindings and up to 1,024 named overrides.

Select **Pressure gauge**. In the object inspector, open **Material regions** and choose **caseback**. **Edit region finish** opens the Surface lab. Choose **Painted industrial steel**, set the seed to 824, then try **Age → Abandoned**. Compare the collar and the part before saving a **New shared finish** as `cinder` with **Save & assign**. Reopen or undo to check the assignment. In the same panel use **Reset region assignment** to reveal the previous binding.

With `geometry_inspect` send `{"id":"gauge","detail":"regions"}`, then use `id:"second"`. Inspect `regions.items`.

| Part     | Gauge initially | Mirrored copy initially | Both after assigning cinder on the gauge |
| -------- | --------------- | ----------------------- | ---------------------------------------- |
| caseback | oxide           | oxide                   | cinder                                   |
| dial     | glass           | glass                   | glass                                    |
| bezel    | ring            | oxide                   | ring on the gauge, oxide on the copy     |

## Which assignment wins

Studio resolves each emitted part in this order.

1. An explicit assignment for that part on the current node.
2. The source node's assignment for that part if the copy follows its source (`inheritMaterial`).
3. The whole-node finish, local or shared, from the node or its followed source.
4. The project material referenced by the part's `mat(materialId=…)`.
5. The native Sculta material or default.

A linked assembly expands the master before applying the occurrence's changes. A whole-member finish in `patch.materials` replaces that member's inherited finish and named overrides. A `patch.regions` entry for that member then applies on top. Address the master child by ID, then its part name. The inspector handles this translation. Reset a single assignment there or use **Reset overrides** on the occurrence to return to the master. See [assemblies](assemblies.md) for connected edits.

To change one ordinary part, include `{"op":"region","id":"gauge","part":"bezel","materialId":"oxide"}` in a stamped batch. Set `materialId:null` to drop that override. `update` with `patch.regions` replaces the entire assignment map, and `regions:null` clears it. Preserve unrelated entries when replacing maps, including those in occurrence patches. Remove or retarget affected assignments in the same transaction as a part rename. Missing parts and broken material links fail validation. Masked references still protect their resources from removal.

## Change a finish everywhere

Use `scene_inspect` with `{"detail":"palette","materialId":"oxide"}` to see the definition and its users. Check dependencies with `{"detail":"dependencies","resource":{"kind":"material","id":"oxide"}}`. In Surface lab choose the existing shared definition and **Update shared**, or use `op:"material"` with its ID, `replace:true` and the complete revised recipe. Preserve maps and all other fields you want to keep. **Selection only** is available for eligible whole-object edits. For an independent region, save a new shared ID.

- `color` and `emissive` use `#rrggbb`. Metalness, roughness, opacity, transmission, clearcoat, clearcoat roughness, AO intensity and map intensity range from 0 to 1. Use `clearcoatRoughness` for the outer layer. `ior` ranges from 1 to 2.333, `emissiveIntensity` from 0 to 16 and `normalScale` from 0 to 4.
- `maps` links image asset IDs for baseColor, normal, roughness, metalness, ao, emissive and opacity. [Mapping](mapping.md) controls projection, scale, rotation, offset and orientation. [Seeded finishes and weathering](procedural-finish.md) can generate maps locally. Use the same seed and mapping for comparisons.
- Check silhouettes, paint and pane ordering from both sides with the [inspection views](inspection.md). Overlapping transparent surfaces still depend on renderer sorting. Transmission, clearcoat and animated lenses require compatible consumers.
- Save Kinetic JSON to edit recipes and links later. [GLB](interchange.md) carries the baked result. The optimized exporter records region names alongside source triangle ranges. For normal-map orientation and faceting checks see [precision](precision.md).
