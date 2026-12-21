# Surface mapping

Select one or more solids. Open **Material library** to start with a finish, or **Texture maps** to assign [project images](assets.md) to individual channels. **Mapping** appears when a map is assigned.

Use **Finish assignment** to choose a named finish or follow an instance's source. A local override covers all embedded Sculta materials on that solid. **Use source** reveals the native parts again. [Named definitions](format.md#finishes-and-inheritance) share the same channels and mappings as a local finish.

For a walnut plate, try **Box**, a tile of 80 × 50 mm and **Mirror alternate tiles**. A 160 mm plate spans two 80 mm repeats along local X. Turn the grain 90° to run it along Y. For a painted drum, choose **Cylindrical** and align the axis with the shaft. Check the displayed wrap count before judging the print scale.

**Copy or link material** lets several solids share one finish independently of any links between their shapes. A regular edit makes the selected finish independent. **Edit shared values** updates the full shared set. **Use source** restores the original Sculta materials and vertex colors. The project keeps imported images available for other uses.

## Choosing a projection

| Projection  | Typical use                                     | Coordinate convention                                                                                                                                                                                       |
| ----------- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Box         | Cases, boards and machined parts                | Each triangle uses the dominant axis of its geometric normal. Opposite faces have their own orientation. A sharp edge can split the UVs while keeping the original shading normals.                         |
| Planar      | A dial, nameplate or broad flat panel           | The axis is perpendicular to the projection plane. Z places image right along +X and up along +Y. Y uses +X and +Z. X uses +Y and +Z. Faces parallel to the projection direction stretch.                   |
| Cylindrical | Spools, shafts and turned parts                 | The chosen axis passes through the component origin. The barrel unwraps by angle and axial distance. Near-flat end caps use planar coordinates. On Z, the image center faces −Y and the seam runs along +Y. |
| Mesh UV     | A source with existing `TEXCOORD_0` coordinates | A span of 1 × 1 uses the authored UVs once over the unit square. If any mesh lacks UVs, the inspector reports a box fallback with 50 mm per UV unit.                                                        |

The default is box mapping at 50 × 50 mm. The default projection axis is Z. All channels on a material use the same coordinates, so a detail, its normal and its roughness stay registered.

The box, cylinder and sphere tested in Sculta 0.4.7 emitted positions and normals without native UVs. Start with a generated projection for these solids.

The renderer applies [Sculta's internal mesh transforms](geometry.md) before generating UVs. Coordinates are local to the component in millimetres. Translating, animating, pivoting or reparenting a component carries the texture with it. Changing node scale stretches the complete surface. To grow the part while keeping the tile pitch, edit its shape dimensions. Generated charts are recomputed from positions and face directions after a rebuild. No durable reference depends on a triangle number.

## Adjusting the tile

- **Tile** is the width and height of one image in component millimetres. **Span** uses UV units for Mesh UV. Smaller values give more repeats. Match the width-to-height ratio to the image to preserve its proportions.
- **Rotation** turns the grain counterclockwise in degrees, around the local origin or the middle of the native UV square.
- **Offset** advances the sampled U and V in fractions of a tile. U goes right and V goes down in the image. An offset of 0.25 moves the sample by one quarter of a tile.
- **Mirror alternate tiles** reflects every other repeat on both axes. It helps hide edges in images such as wood. It also reverses lettering and can reveal changes in direction on strongly directional normal maps. Use seamless textures for continuous text or directional detail.

A cylindrical seam must rejoin at matching samples. The renderer measures the outer circumference about the local axis and rounds the U and V advances per revolution to whole tiles. Mirrored wrapping uses even numbers. At least one full repeat period is retained. The inspector reports both advances and the circumference. With zero rotation, the actual barrel pitch is the circumference divided by the absolute U count. For a 20 mm diameter drum and a 10 mm tile, six repeats give about 10.47 mm per repeat. A larger requested tile, a strong taper or a low repeat count can change the apparent angle or pitch. Select a smaller tile to reduce the rounding effect.

## Material channels

The [material schema](../src/core/schema.ts) uses stable asset IDs in `maps`. A single grayscale image works for any scalar channel. For packed data, use the channel shown below.

| Map         | Interpretation                | Control                                                                                                                                                 |
| ----------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `baseColor` | sRGB color, with linear alpha | Base color tints the image. Image mix 0 uses only the tint. At 1, the image multiplies the tint. White preserves the original colors.                   |
| `normal`    | Tangent-space RGB, OpenGL +Y  | Relief 0–4. A normal map changes lighting and leaves geometry and collision shapes intact.                                                              |
| `roughness` | Green, linear                 | Multiplied by Roughness. Set the slider to 1 to use the file's full range.                                                                              |
| `metalness` | Blue, linear                  | Multiplied by Metalness.                                                                                                                                |
| `ao`        | Red, linear                   | AO strength controls the effect on indirect light. White is unoccluded.                                                                                 |
| `emissive`  | sRGB color                    | Emission tint and Glow 0–16. A newly assigned emissive map uses white unless an emission color is specified. Emission does not light neighboring parts. |
| `opacity`   | Green, linear                 | Multiplied by the opacity slider and the base image's alpha. Black is clear.                                                                            |

The renderer decodes image orientation once, keeps top-origin coordinates and filters with mipmaps, trilinear minification and up to 4× anisotropy. Color mixing happens in linear light. Normal maps use the same tangent convention as [Three.js glTF loading](https://threejs.org/docs/pages/GLTFLoader.html). A DirectX normal map needs its green channel inverted before import.

Clearcoat, transmission and refractive index use [physical materials](https://threejs.org/docs/pages/MeshPhysicalMaterial.html). For glass, keep opacity at 1, use low metalness and raise transmission. Opacity enables alpha blending. Intersecting transparent objects can sort imperfectly. Shadows use cutouts and a visibility threshold, so darkening through a translucent part is approximate.

## Example material

This finish uses three [asset IDs](assets.md). The same image provides occlusion in red, roughness in green and metalness in blue. Assign it with a `finish` command after importing the images. Substitute IDs from the current project.

```json
{
  "op": "finish",
  "ids": ["drum"],
  "material": {
    "color": "#ffffff",
    "metalness": 1,
    "roughness": 1,
    "maps": {
      "baseColor": "paint",
      "normal": "emboss",
      "ao": "surface-data",
      "roughness": "surface-data",
      "metalness": "surface-data"
    },
    "mapping": {
      "mode": "cylindrical",
      "axis": "z",
      "size": [20, 20],
      "rotation": 0,
      "offset": [0.25, 0],
      "mirror": false
    },
    "normalScale": 0.6,
    "aoIntensity": 0.7,
    "clearcoat": 0.35
  }
}
```

## Export and limits

Both static and animated GLB embed PNG textures. The [glTF material model](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html#materials) combines opacity with base color and uses a shared metallic-roughness texture. The exporter bakes image mix in linear light, multiplies the two alpha sources and packs independent roughness and metalness images. For different input resolutions it resamples at pixel centers to the larger width and height. Packing, 8-bit encoding and viewer filtering can introduce small differences. The original project images stay unchanged.

The GLB contains the final UV coordinates, including rotation, offset and the adjusted cylindrical pitch. The sampler carries repeat or mirrored repeat. Compatible viewers can reproduce clearcoat, transmission, refractive index and emissive strength through glTF extensions. The studio environment, shadow setup and procedural lathe glints belong to the viewport and video renderer. A GLB viewer supplies its own lighting. Animated exports sample enabled motion and recorded dynamic bodies at the project frame rate.

All four mapping modes produce portable UVs. Blended triplanar shading and a dedicated decal layer are outside this release. For a printed plaque, use a separate thin plate with planar mapping. Keep its face just above the supporting surface to avoid flicker. A source export reproduces solids and basic colors where possible. Use the project package to retain editable maps and material settings.

## Resource ownership

The [surface pool](../src/render/surfaces/index.ts) checks image usage before preparing a scene. The renderer allows 50,331,648 base-level texture pixels, counting each combination of image content, color interpretation and wrapping. The GLB exporter applies the same limit to distinct output images after packing. Generated projection geometry has a separate 160 MiB budget. These are additional to the [project image limits](assets.md).

Linked solids share the original Sculta buffers. A generated chart is reused across instances with the same source, reflection, projection and axis. Changing tile scale, angle, offset, tint or an image reference does not rebuild the mesh. Compatible sampler views share decoded pixels and GPU storage. Replacing an image under the same ID changes its content key and refreshes the affected materials.

A [local solid mirror](format.md#reflection) reflects positions, normals and tangent direction, reverses face order and flips tangent handedness. Supplied mesh UVs stay on their vertices. Projected maps are generated from the reflected component. The **Mirror** option in mapping controls repeating image tiles independently of the shape.

Large raster readbacks use a short-lived worker where supported. Decoded bitmaps are closed after conversion. A failed or cancelled edit releases its private allocations while the active scene stays usable. On commit the old pool releases unused materials, textures and generated buffers. Video uses a private snapshot of the material and sampler state, so later edits cannot change a frame in progress.

Tests in [the renderer](../src/render/surfaces/) cover projection orientation, seam handling, reuse, cancellation and disposal. [GLB tests](../src/render/glb.test.ts) reimport real embedded PNGs, compare packed channel values and UVs, and check animation with a physics recording alone.

## Renderer check

An isolated production Vite build exercised the scene store, asset pool, Sculta worker, Three.js stage and exporters in Chrome 159.0.8154.110 on Windows with ANGLE D3D11 and a GeForce RTX 4060 Laptop GPU. These measurements cover the renderer and exclude editor UI and host transport.

Use the 20 × 20 spinning cylinder array from the [scale scenario](../tests/browser/scale.spec.mjs). Two solids have geometry definitions and the other 398 are linked. Render at 768 × 512 with studio shadows. After five warm-up frames, measure 40 successive animation-frame intervals. Repeat with Black walnut, Aged copper and Carbon fiber assigned in rotation, each shared across its group with 12 mm tiles. Use box mapping for copper and cylindrical mapping for the other two. Then apply 104 changes to one part’s roughness and texture rotation, rendering a frame after each edit.

| Sample                                        |  Median | 95th percentile |
| --------------------------------------------- | ------: | --------------: |
| Untextured frame interval                     | 16.7 ms |         17.1 ms |
| Textured frame interval                       | 16.7 ms |         16.9 ms |
| Material command and scene preparation        |  9.5 ms |         12.4 ms |
| Material command through next animation frame | 16.8 ms |         21.5 ms |

Seven images supplied 2,457,252 base-level texture pixels across three generated charts. WebGL uploaded the seven rasters once each. The 104 edits added no raster uploads or Sculta builds. Restoring source materials reduced Three.js texture counts from 13 to the starting 6 and geometry counts from 8 to the starting 5. The 80 undo entries still referenced 4,235,257 image bytes.

A separate seven-channel scene with PNG, JPEG and WebP inputs produced an animated GLB with eight embedded PNGs. Reimporting it under the same camera and lights yielded a mean absolute RGB difference of 0.292 on a 0–255 scale. During concurrent GLB and video export the test restored all live source finishes. The six decoded H.264 frames at 480 × 316 matched the corresponding frames from a run without concurrent edits.
