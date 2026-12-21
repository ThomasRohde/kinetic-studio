# Lighting and render quality

In **Scene → Render quality**, start with **Standard** for a moving assembly. Stop playback to inspect small edges. For a final close-up, choose **High** in the project and in the film settings. Pick **Original** to remove the rendering override. A document without `lighting.rendering` keeps the existing studio cards, tone curve, lighting strengths, bloom and shadow behaviour.

| Project setting | Directional shadow map at rest | Surface contact field                       | Sky and key samples per visible texel    |
| --------------- | -----------------------------: | ------------------------------------------- | ---------------------------------------- |
| Original        |                          1024² | None                                        | None                                     |
| Draft           |                           512² | None                                        | None                                     |
| Standard        |                          1024² | Half width and height, up to 600,000 texels | 6 directions × 3 distances, 8 key steps  |
| High            |                          2048² | Up to native resolution, 2,100,000 texels   | 9 directions × 5 distances, 14 key steps |

Both contact tiers share the same look and physical scale. Playback may temporarily reduce High to Standard, then Draft. Pausing restores the requested level. Original uses 1024, 640 and 384 px shadow maps. With [persistent stalls at half resolution](large-scenes.md#slow-graphics), the live viewport can go down to one third on each axis, with 256 px shadows and a smaller transmission buffer. This applies to every initial quality choice. Stills and contact sheets default to the project setting. Explicit still and film quality set a ceiling, so a High film can retain a Standard project. A Draft film also skips multisampling. The comparison below uses the same image dimensions, lens, lighting and time for each output.

## Directing the light

- **Occlusion** controls lost skylight and reflected light at joints. It defaults to 0.68. A strength of zero leaves the material's own AO map intact. Painted crevices and existing AO maps may need less additional occlusion.
- **Contact shadows** follow the primary light and require **Cast shadows**. The default is 0.6. A thin rail can leave a short hard contact inside a softer cast shadow. The floor also receives a camera-independent underside matte. Turning off contact shadows leaves the main directional shadow intact.
- **Automatic radius** uses 10.5% of the fixed stage's bounding-sphere radius. A manual radius is measured in millimetres. Each surface caps its reach at 12% of the shorter visible image dimension. For a product with widely separated parts, start with the width of a local joint. A radius smaller than one field texel has no effect at that distance.
- **Reflection detail** adds a narrow luminous band next to a darker strip on the existing light cards. The default is 0.42. Use zero for the original cards. Environment intensity remains a separate control.
- **Exposure** multiplies linear light before the display curve. Doubling a value adds one stop. **ACES Filmic** retains the original roll-off. **Neutral** is useful when comparing paint chips. Exposure leaves the chosen backdrop alone. In the enhanced tiers HDR bloom extracts highlights from the model while preserving the original sky for refractive surfaces. Bloom remains optional.

A `lighting` patch replaces the rendering object in one edit. Send the settings you want to retain.

```json
{
  "op": "lighting",
  "patch": {
    "rendering": {
      "quality": "high",
      "occlusion": 0.68,
      "contactShadows": 0.6,
      "radiusMm": 8.25,
      "reflection": 0.42,
      "toneMapping": "neutral"
    }
  }
}
```

Omit `radiusMm` for automatic sizing. Send `{"op":"lighting","patch":{"rendering":null}}` to restore Original. The rendering controls affect Studio images and films. An exported mesh has its own material channels and takes its lighting from the destination application.

## Behaviour and limits

A camera pass stores surface normals and logarithmic view distances in an 8-bit RGBA texture. The lighting pass searches the visible horizon around each surface and traces a short distance toward the key. A depth-aware filter rejects samples on a different surface before the material applies the result. Ambient attenuation acts on indirect diffuse and specular light. Directional contacts act on the shadow-casting key. The rim and emissive channels keep their strength. The pattern is fixed in image space, with no accumulation across time, frames or shots.

Only visible opaque surfaces participate. Hidden faces, offscreen occluders, subpixel gaps and the backs of thin sheets cannot reliably contribute. The directional shadow map still handles longer casts. A very oblique view, rapid movement or a thin silhouette can show a changing screen-space estimate. Alpha cutouts, mixed transparent groups and transmissive panes are excluded from the opaque proxy to avoid solid halos. Alpha panes use depth-sorted blending and stable scene order for near-ties. Intersecting layers and glass behind glass can still show ordering or refraction limits. Global inspection planes clip both the proxy and the floor and are mirrored onto the shadow casters for that draw. The cut does not generate a closed solid or a new shaded cap.

The two contact textures and depth attachment cost about 12 bytes per texel, up to 7.2 MB on Standard or 25.2 MB on High. These figures exclude the canvas, shadows, environment and optional HDR buffers. The field is reused, resized with the output and released on disable. A failed allocation drops surface contacts. The remaining light rig continues. Without half-float colour targets a hemisphere fill and PCF shadows replace studio reflections and variance filtering. HDR bloom requires float colour targets and at most 8.4 million output pixels. On limited hardware, choose Draft and turn off Bloom. The renderer exposes requested and effective levels, contact dimensions, shadow size and fallback reasons through `LightStage.quality`.

## Reproducing the checks

Run `node scripts/render-quality.mjs` after installing the project's pinned dependencies and Chrome. This creates a separate production build and a temporary loopback preview on port 5369. The fresh browser context uses the actual geometry worker, Assembly, lighting pipeline, still worker and film worker. It writes measurements and PNG pairs to `.test/p23/quality/live/`. The left panel is the baseline. The right panel changes only the setting described in the filename for `step-ambient-pair`, `step-key-pair`, `step-exposure-pair` and `small-ambient-pair`. The wider `small-comparison` and `field-comparison` use Original and High respectively. The film check reads an actual VideoFrame before codec conversion. Lossy encoding and playback colour conversion are outside this comparison.

Optional environment variables support three other checks.

- `KINETIC_QUALITY_QUICK=1` runs image assertions at a smaller machine gate, skips timed profiles and writes to `trial/`.
- `KINETIC_QUALITY_4K=1` also allocates and draws a 3840 × 2160 frame of the press, then checks the field cap.
- `KINETIC_REFERENCE` can point to an isolated private copy containing `kinetic/leviathan.kinetic.json`. The script checks the unmodified field master's SHA-256 before and after the run. The default tests require no private files.

The unit suite in `src/render/lighting/lighting.test.ts` covers document round trips, quality caps, shader wiring, allocation failure, simulated lack of half-float targets, clipping and transparency restoration. The browser case in `tests/browser/render-quality.spec.mjs` exercises the real inspector on Atlas, including manual radius, tier switching and Original reset.

## Measured behaviour

On 21 December 2026 a disposable Chrome 159.0.8154.110 session on Windows used WebGL 2, Three r187, ANGLE D3D11 and an NVIDIA GeForce RTX 4060 Laptop GPU. Frame timing used requestAnimationFrame at a fixed 1920 × 1080 drawing buffer, a 700 ms warm-up and three 2.6 second samples per tier in rotating order. The harness evaluates motion and pose, updates the lens, batches compatible visible parts, refreshes shadows and draws all passes. It omits editor chrome, audio and the adaptive playback cap. Median draw counts include depth passes, shadow draws and screen quads. The CPU column measures time spent in the frame callback, including any renderer waits. Frame rates near 60 reach this session's refresh limit. These measurements describe this host and camera path.

The small fixture is the original Marlow 06 bench press, with 121 nodes, 118 meshes and 17,512 triangles. The full field fixture uses the private 78-second Leviathan master with 3,996 nodes, 3,735 meshes and 640,486 triangles. The moving camera study starts at 8.37 seconds for the field machine. Its authored dark-rim lighting and bloom remain active.

| Assembly  | Tier     | Median fps | Frame p95 ms | CPU p50 ms | Final frame draws |
| --------- | -------- | ---------: | -----------: | ---------: | ----------------: |
| Marlow    | Original |       60.0 |         16.8 |        1.5 |               115 |
| Marlow    | Draft    |       60.0 |         16.8 |        1.6 |               115 |
| Marlow    | Standard |       60.0 |         16.8 |        2.1 |               180 |
| Marlow    | High     |       60.0 |         16.8 |        2.1 |               180 |
| Leviathan | Original |       28.5 |         50.0 |       35.0 |             2,872 |
| Leviathan | Draft    |       37.5 |         33.4 |       26.0 |             1,763 |
| Leviathan | Standard |       25.2 |         50.0 |       39.0 |             2,576 |
| Leviathan | High     |       23.8 |         50.1 |       39.9 |             2,576 |

Timing varied across runs, particularly on the large fixture. The three Original trials ranged from 18.8 to 32.5 fps, Draft from 28.7 to 38.2, Standard from 19.7 to 26.8 and High from 23.7 to 27.7. Draft is the practical choice for editing the full machine on this host. Standard and High share one pose update across lighting passes. The local matte excludes elevated trusses, reducing its field draw count at 8.37 seconds from 1,099 during development to 246. This explains how the enhanced tiers can issue fewer total draws while doing additional work per pixel.

At 3840 × 2160 the High press frame allocated a 1932 × 1086 contact field without a WebGL error. The renderer reported a resolution cap. On restoration to Original, the press returned from 10 tracked textures to 7, and the field assembly returned from 16 to 14. Both restored images matched their Original baselines exactly. A High project capped to Standard or Draft matched explicit project selection at the same drawing buffer size.

### Visible contacts and parity

The 960 × 640 orthographic fixture puts a raised step and a 0.7 mm rail on a solid plate. With key shadows disabled, switching on ambient contact reduced the mean display luma along an 80-pixel strip near the step from 228.8 to 225.5 on a 0–255 scale. At 12 mm from the plate centre it stayed at 228.8. With occlusion disabled, switching on directional contact changed a strip beside the rail from 195.9 to 185.8. The more distant strip stayed at 228.8. The isolated AO close-up of the press changed 11.94% of pixels by more than eight levels in at least one channel. In the HDR pane study, increasing exposure from 1.02 to 2.5 changed a pane over empty sky from 92.5 to 138.2. An unobstructed sky pixel stayed at 83.4.

The table reports mean absolute RGB error against the live render on a scale of 0–255. Counts show pixels where any channel differed by more than eight levels. The close comparison includes the largest outliers, since mean error can hide small edge differences.

| Frame             | Worker still mean | Still pixels over 8 | Still peak | Worker film mean | Film pixels over 8 | Film peak |
| ----------------- | ----------------: | ------------------: | ---------: | ---------------: | -----------------: | --------: |
| Step, Neutral     |                 0 |                   0 |          0 |                0 |                  0 |         0 |
| Step, HDR bloom   |                 0 |                   0 |          0 |                0 |                  0 |         0 |
| Marlow, 1.75 s    |          0.000145 |                   8 |         46 |                0 |                  0 |         0 |
| Leviathan, 8.37 s |          0.001159 |                  86 |        186 |         0.000027 |                  4 |        38 |

The detached still traverses separate snapshot meshes. Live and film can instance repeated parts. Small edge differences remain possible at 1080p, even with matching light, camera and timeline settings. The static transparent fixture repeated exactly. The clip check removed both the half-model and its previous shadow from the cut side. Full per-frame counts, image dimensions and detected renderer capabilities are recorded in `report.json`.
