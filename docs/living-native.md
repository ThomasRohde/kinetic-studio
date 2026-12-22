# Native authoring notebook

Studio 2.4 uses the same public WebMCP interface in the editor and in the in-app browser. This log names the host and the observed results. Identifiers of individual browser profiles, local paths and private projects have been omitted. A revision below is a project revision. View and selection stamps are recorded separately.

## THE OPERATOR

Read-only discovery on the deployed studio and a frozen local build returned 18 tools and version 2.3.0. The local Atlas project had 41 nodes and 13 tracks. On the development server, studio_describe returned Untitled at revision 0 with view 3 and selection 1. I read the living topic and the person recipe, sent a dry run and a six-command first transaction, and sought to 19 s with timeline_control. The host showed 70,984 triangles. Hot reload invalidated the previous tool handles. I moved to a separate static loopback preview, rediscovered the tools, and began a new project from empty. One preview could not be reached from the host, so I restarted with loopback access on port 5326.

All commands for the editable scene went through the in-app browser, including the surrounding plant, lighting, sound and camera edit. No preassembled project was loaded.

| Revision | Native operation and observation |
|---|---|
| 0 | studio_describe returned 2.4.0, Untitled, 0 nodes, view 3, selection 1. Inspected living and the input options through scene_inspect. |
| 1 | scene_apply dryRun and commit created wheel (valve mechanism), lin (1780 mm, operator, tool, mechanismId wheel), timeline 32 s at 24 fps, a 225° wind at 2 m/s keyed to 4 m/s at 8 s, a camera and the project name. View 4. scene_inspect nodes, then living on lin from 0 to 32 at 60 Hz. Peak gap 3.44e-13 mm. |
| 2 | Changed height to 1660 mm, valveOffset to 80 mm. First failure at 20.08333 s. Peak right hand gap 22.47379 mm at 23.51667 s, angular error 0.00000241°. 1921 samples, 5306 active anchors. At the peak, living with bones and limit 3 reported grip reach 615.069 mm. scene_capture with inline PNG and the matching side lens at these two times showed a straight elbow. Camera [1580,358,1800], target [170,444,1750], 23°, 512 × 288 pixels per frame. |
| 3 | Advanced stance by 115 mm, held the new height and offset. Repeated the same study. Peak 3.22e-13 mm. A matched capture showed elbow flexion. |
| 4–5 | scene_history undid and redid the adjustment. |
| 6 | Repeated with a 1930 mm operator and original valve height. Peak 3.44e-13 mm. |
| 7 | Used studio_describe for shots, lighting, geometry, editing, materials, sound and surfaces. Restored 1780 mm, fit 1.026, added ten gaze and expression cues, clothing, showroom light, nonlooping sequence, wind and sound. Lin uses steel at −3 dB, wheel uses cast iron at −4 dB. |
| 8 | Dry run and commit of 102 commands, including 14 definitions. Concrete apron, manifold and clerestory. 96 nodes. |
| 9 | Added the receiving bays, vessels and fixtures, bringing the total to 247 nodes. Checking the reverse angle exposed the back of the gauge blocking the face. Adjusted the shot. |
| 10 | Eight shots, four bookmarks including an uninterrupted full-body master. View 5. timeline_control at 15.15 s returned view 6. Inspected the shot list and reviewed a 12-picture contact sheet. The east wall ended in frame. |
| 11 | 71 commands closed the hall and aligned cuts to whole frames at 24 fps. 310 nodes, view 7, selection 1. |

Read studio_describe production, opened File and projects → Export → Project and used Download. The host confirmed file receipt. SHA-256 of THE OPERATOR.kinetic.json was `67e02a69ecc0bf14040d1b6da55e97a20375d821023ca984fd9e9af3d5f3abab`.

A separate engineering run used the actual file chooser in a fresh Chrome profile, checked the returned node count and saved state, disabled networking, and rendered from the reopened 310-node project. The repeatable driver lives in [scripts/production/living.mjs](../scripts/production/living.mjs). Its reports distinguish the render job, review, browser download and byte count. These Chrome tests are separate from in-app evidence. The reported distances measure the authored anchors. They do not measure glove surface compression or certify ergonomic safety.

## THE HERD and a slope study

The next local preview (5328) had 18 tools. studio_describe returned version 2.4.0, Untitled r0 v3 s1. scene_inspect with detail catalog, query walking quadrupeds, license CC0-1.0, offline true, animation Walk, maxBytes 1300000 returned Stag, Deer and Wolf. The candidate parameter plus clip 0, time 0.41 returned inline previews for the first two. Both have a 1.166667 s linear cycle and were prepared from [Quaternius](https://quaternius.com/packs/ultimateanimatedanimals.html). Their antlers and size make the Stag easier to follow through a group.

| Asset | Width × depth × height in mm at suggested scale | Bytes | Triangles | Joints | Walk tracks |
|---|---|---:|---:|---:|---:|
| Stag | 888 × 1693 × 1882 | 1117856 | 3670 | 38 | 114 |
| Deer | 467 × 1407 × 1368 | 947640 | 2098 | 46 | 138 |

- asset_import catalog Stag brought the project to r1 with hash f7c1d45c130d2dd9315cb633216707e744412f911a76b32b5332143b188258b6. Inspected the model and terrain recipes. Dry run and five commands at r2 v4 placed the stag at scale 0.35 on an 8° incline spanning 15 m, with a 7 m downhill traverse in six seconds. A deliberate revision-0 rename returned stale. The latest stamps were read before continuing.
- The uncorrected clip (plant false) missed by 19.8761994 mm on IKFrontLeg.R at 5.2666667 s. 135.084 mm drift at that sample. scene_capture photographed the sole and witness. r3 enabled planting, repeating the same 361 samples at 60 Hz. The largest of 778 active vertical readings became 0.000001935 mm. The matched photograph showed the orange witness change to mint. Inspection left r2 v4 s1 and r3 v4 s1 unchanged respectively.
- r4 removed a foreground shrub with a swept exclusion and set warm light. timeline_control sought to 3 s, v5. Download through Export → Project confirmed the .kinetic package. SHA-256 ea48d37fa49667d41ee8e6569e505767e03700efea05984d1e95fae7dc13da05. Observed wall time including host transport was 4.683 s for catalog import, 2.569 s and 2.063 s for the two studies. These are end-to-end host times, not application-only timings.

Opened File and projects → New project. THE HERD returned 0 nodes at r0 v8 s2. The public production uses the native red deer for individual phases, reactions and turning. The imported walking comparison remains a separate portable project.

| Revision | Work through scene_apply and returned evidence |
|---|---|
| 1 v9 | Dry run and six commands. Set 36 s at 24 fps, a keyed 225° wind, lighting, a 134 × 118 m valley (seed 607, autumn, 320 trees, 39000 ground cover and 240 rocks), 24 deer (seed 742, 42 m route) and camera. Applied a deliberate −42 mm hoof offset. Showed contacts and route trails. |
| 2 v10 | scene_inspect living over [0,36] at 60 Hz found 42 mm at member-13/front.left at 1.01667 s. 2161 samples, 8644 per-foot maxima across the herd. Moved a blocked wide view above the trees, zeroed the offset and repeated. Worst active anchor error 0.00009958 mm and 0.0000118°. Inspected the planted markers at the same lens and time, and overhead trails at 6, 13 and 19 s. |
| 3 v10 | Restored shaded view, stored foot and aerial bookmarks and attached felt sound sources to herd and landscape at −2 and −3 dB. Read studio_describe shots, and sampled hero position, velocity, heading and gait along the route. |
| 4 v11 | Dry run and 14 commands for eleven shots, two more bookmarks and opening camera. First sheet estimated 23,249,765 triangle samples against an 18 million budget. Recovered with two batches of six and five. Checked midpoints and each cut. Foliage blocked the final view, antlers crossed the top border and the camera dipped into a shrub. |
| 5 v12 | Moved the first cut to 2.5 s, raised camera during the turn, cleared four local sightlines and tested the updated lighting across 18 views. |
| 6 v13 | Adjusted two more camera moves, seven exclusions total. sound_inspect workload returned 1,728,000 stereo frames at 48 kHz. timeline_control at 10.75 s moved to v14. |
| 7 v15 | Revised headroom once more and inspected 2.5, 3.04, 3.45, 3.8, 4.35 and 5.2 s. Export → Project confirmed a Kinetic JSON download. Selection stamp stayed 2. |
| 8 v16 | Decoding the complete movie exposed foreground foliage in the last frames of Keeping pace. Read scene_inspect detail shots. Dry-run proposed r8, applied a single shot replacement with the same timing and lens, raising the end camera from 1640 to 2530 mm and aim from 1370 to 1460 mm. Two native 400 × 225 capture sheets verified 9, 10.25, 10.75, 11.3, 11.67 and 11.958333 s. Download receipt verified. Only revision and shots changed. Final SHA-256 a61e3c42a033fa7d81658e23fd7ed2b9795c200dd91a238b30e0232c1f7cfa0a. |

The r7 download had SHA-256 d508b005256744ff181fcf0a06796a573509ca43a2323af46773a7423c17d08b. Host timings for the first scene dry run and commit were 3.951 and 4.142 s. For the lens sequence they were 5.322 and 2.526 s. Separate Chrome engineering tests reopened the file, rendered a 120-frame clip with local resources, and caught a failed nested terrain-worker launch under simulated network loss. Worker hosts can prepare terrain directly, while main-thread work still uses a cancellable dedicated worker.
