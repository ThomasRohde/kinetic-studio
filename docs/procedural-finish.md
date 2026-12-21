# Procedural finishes

A finish combines a local, seeded surface with optional weathering. The [catalog](../src/finishes/schema.ts) includes a color, roughness, metalness, normal strength and physical repeat size for each material. The definitions contain no external texture references. Keep the clean settings and any source images in the project so you can change the finish or remove the weather later.

## Choose a physical scale

The size is the span of a complete tile in millimetres. At the suggested scale, a 220 mm plate carries two 110 mm paint repeats along its width. A larger plate with the same setting keeps the same spray grain. Increasing pixel resolution keeps that repeat size. Use a smaller tile to make the details finer on the part. Rotate the mapping when the direction of brushing or weave matters. For a cylindrical projection Studio adjusts the repeat to meet at the seam. Native UV coordinates are already normalized and require their own scale.

| Material                 | Recipe kind        | Repeat | Surface construction                                       |
| ------------------------ | ------------------ | -----: | ---------------------------------------------------------- |
| Brushed steel            | `brushedSteel`     |  44 mm | Long abrasive passes, fine nicks and directional roughness |
| Brushed aluminium        | `brushedAluminium` |  30 mm | Softer grain, paler metal and a wider rough reflection     |
| Anodized metal           | `anodized`         |  40 mm | Tinted fine grain with subtle dye variation                |
| Painted industrial steel | `paintedSteel`     | 110 mm | Fine orange peel and larger spray variation                |
| Powder-coated metal      | `powderCoat`       |  52 mm | Granular, higher relief coating                            |
| Knurled metal            | `knurled`          |  14 mm | Crossed grooves, dark roots and burnished crests           |
| Machined metal           | `machined`         |  56 mm | Concentric feed marks inside a cut rim                     |
| Rubber                   | `rubber`           |  42 mm | Matte ribs, pores and polished groove lips                 |
| Molded polymer           | `moldedPolymer`    |  52 mm | Flow variation, fine grain and occasional dimples          |
| Stippled polymer         | `stippledPolymer`  |  27 mm | Irregular embossed grip with shallow valleys               |
| Woven textile            | `woven`            |  18 mm | Alternating warp and weft with individual yarn variation   |
| Heavy technical fabric   | `technicalFabric`  |  36 mm | Paired basket weave and broad raised bundles               |
| Ripstop fabric           | `ripstop`          |  28 mm | Finer weave with a reinforced grid                         |
| Canvas                   | `canvas`           |  34 mm | Irregular flax strands and flecks                          |
| Industrial tread plate   | `floor`            | 240 mm | Alternating raised lozenges with scuffed tops              |
| Cast concrete            | `concrete`         | 640 mm | Aggregate, air pockets and subtle form marks               |
| Mineral dust             | `dust`             | 220 mm | Wind ripples, fine silt and sparse grains                  |
| Oxidized steel           | `oxidation`        | 170 mm | Pitted oxide flakes and exposed metal                      |
| Scratched paint          | `scratchedPaint`   | 145 mm | Scored topcoat with exposed primer and steel               |
| Camouflage               | `camouflage`       | 490 mm | Overlapping paint stencils with organic boundaries         |
| Original surface         | `plain`            | 100 mm | Use existing material values or images as the clean base   |

These are artistic starting points. Roughness, normal strength and the weather presets do not represent measured specimens or a corrosion simulation.

## Build up wear

Start with `factory` for a clean coating, `service` for moderate rubbing and localized contamination, or `abandoned` for broken paint, widespread corrosion and mineral deposits. A fresh `factory` definition has all nine effects at zero. Individually authored values override the style. Keep the same seed when comparing different ages of one machine. Use distinct seeds on adjacent pieces to avoid identical rust patches.

The [recipe schema](../src/finishes/schema.ts) accepts this example.

```json
{
  "kind": "paintedSteel",
  "color": "#d89131",
  "seed": 658,
  "resolution": 512,
  "detail": 0.9,
  "relief": 1.1,
  "weather": {
    "style": "service",
    "age": 0.72,
    "dust": 0.36,
    "oil": 0.21,
    "scale": 1.25,
    "distribution": 0.52,
    "direction": 82,
    "color": "#c0aa8c",
    "interaction": 0.94
  }
}
```

- **Base**. The seed is an unsigned 32-bit integer, default 1. Detail and relief range from 0 to 2 with defaults of 1. Detail controls texture contrast. Relief scales the generated slopes. A supplied normal map survives when relief is zero.
- **Amount**. Each effect and `age` range from 0 to 1. Age scales the authored weather. Zero restores the underlying recipe, including intrinsic scratches or oxidation when those materials are selected.
- **Placement**. `scale` ranges from 0.25 to 4 and changes the dimensions of weather marks within a tile. `distribution` ranges from 0 for localized patches to 1 for broad coverage. `direction` is clockwise in the image, with 0 pointing right and 90 down. It steers deposits and oil streaks. Turning the mapping rotates the entire finish.
- **Substrate**. `interaction` ranges from 0 to 1. Higher values strengthen the differences between materials. Abrasion reveals metal beneath paint, while textiles fray and polymers scuff. Oxidation is weak on nonmetals.
- **Color**. The recipe color tints the clean substrate. Weather color controls the mineral layer. Both are six-digit sRGB hex colors.

The [weather pass](../src/finishes/weather.ts) applies fading (`fade`), burnishing (`edgeWear`), broken coating (`chips`) and fine cuts (`scratches`) before `oxidation`. Corrosion favors exposed substrate. `grime` settles in recesses, `oil` darkens the surface and lowers roughness, and `dust` and directional `deposits` soften highlights. A scratch traversing the tile edge continues on the next repeat.

## Relate the finish to geometry

The engine estimates ridges and cavities from the clean relief at two scales. When you have unique geometry data, supply one unsigned byte per texel for any of the following masks. A value of 255 gives the strongest response.

| Mask       | Interpretation                                                    |
| ---------- | ----------------------------------------------------------------- |
| `edge`     | Exposed convex edges favor polishing and chips                    |
| `cavity`   | Recesses retain dirt, oil and deposits                            |
| `exposure` | Open surfaces fade more readily and catch streaks                 |
| `up`       | Upward-facing slopes collect more dust                            |
| `coverage` | Zero keeps the underlying surface clean outside the selected area |

[`heightMasks`](../src/finishes/coverage.ts) reads a top-origin square height chart in millimetres. Opposed samples estimate curvature. Slopes along eight directions out to roughly one eighth of the tile measure local obstruction. The up vector points right, up and toward the viewer in the tangent frame. The resulting normal can describe a relief on a flat panel. Omit it when the mesh already contains that shape.

[`projectMasks`](../src/finishes/projection.ts) rasterizes one square planar section of an indexed or non-indexed triangle mesh. Positions and projection centre use local millimetres. The centre is expressed in chart coordinates before scaling, with V increasing downward. The up vector uses local XYZ. Axis defaults match Studio's +Z, +X and −Y planar views. A side override picks the opposite face. Only the frontmost surface covers each pixel. This helper accepts up to 262,144 triangles, 1,048,576 positions and 48 million triangle bounding-box pixel tests.

These helpers work best on a single non-repeating chart. An overhang conceals the surface below it. Repeated UVs and shared box projections can map different physical locations to the same pixel. Local exposure cannot account for another mesh outside the sampled area. Keep such masks out of a shared tile when the geometry does not match.

## Synthesis and storage

[`generateFinish(recipe, signal, input?)`](../src/finishes/generate.ts) serializes full-size work on a module worker. The worker transfers the result and releases itself after 15 idle seconds. Cancellation terminates an active worker and skips cancelled queued requests. Hosts without worker support yield between groups of rows. The synchronous [`synthesizeFinish`](../src/finishes/synthesize.ts) is suitable for tests and offline generation.

- Authored resolutions are 128, 256, 512 and 1,024 pixels. The default is 256. A request can use `input.size` between 16 and 1,024 for a cheaper preview. Generate the 96-pixel preview during adjustment and request the target resolution once the edit settles.
- The five top-origin RGBA maps are `baseColor` in sRGB, `normal` in tangent space, and linear `roughness`, `metalness` and `ao`. The grayscale `height` output encodes relative relief with a neutral value of 128. It already contributes to the normal map. The [thumbnail](../src/finishes/thumbnail.ts) shows a slightly curved sample under a fixed studio reflection using all five channels.
- An optional input can supply existing RGBA maps at the same size, with color, roughness and metalness factors. Color multiplication uses linear light. Roughness reads green, metalness blue and occlusion red. A clean `plain` recipe with factors white, 1 and 1 preserves supplied maps byte for byte, including packed channels. Supplied buffers stay owned by the caller.
- The generated maps already contain the chosen color, roughness and metalness values. Use white and scalar factors of 1 in a multiplying shader to reproduce them directly. The catalog recommends an independent normal strength. Brushing uses directional color and roughness variation in an ordinary PBR material.
- Five RGBA maps and one height field use 21 bytes per texel, or 1.31 MiB at 256 and 21 MiB at 1,024, plus 36 KiB for the thumbnail. Working fields, optional inputs and GPU storage are separate. A least-recently-used cache holds at most 8 MiB of results for scalar recipes. Existing maps and geometry masks bypass that cache. `clearFinishCache()` releases it and any idle worker.

## Reproduce the local samples

```powershell
npm test -- src/finishes
node scripts/production/finishes.mjs --out .test/p23/finishes
```

Open `gallery.html` in the output directory. The [sample generator](../scripts/production/finishes.mjs) creates a self-contained gallery of twenty materials, three PNGs of an original inspection cover and a JSON report with generation times and map digests. The 384 mm cover uses a synthetic stamped relief with louvers, a gasket and four recessed fasteners. Factory, service and abandoned use one seed and the same projection. It is an independent material study. The final appearance on any machine also depends on geometry, mapping, reflections and scene lighting.

The [tests](../src/finishes/finish.test.ts) check deterministic maps, channel packing, normal lengths, seam statistics, individual effects, geometry masks, coverage, cancellation and cache ownership. A separate local Chrome 159 run compared the worker against the synchronous generator for every channel of all 21 small previews. It also cancelled an active 1,024-pixel job and successfully rendered the next request, with no surviving worker after explicit disposal.
