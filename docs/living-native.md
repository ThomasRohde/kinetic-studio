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

## Changing the performer and staging a local model

On the isolated 5334 preview, studio_describe reported 2.4.0, 18 tools and an empty r0 v3 s1. The host file chooser timed out in two sessions. A native window inventory exposed no picker. No time spent waiting for that UI is charged to Studio. For the first retest I opened the identical public copy of THE OPERATOR via Examples. It returned 310 nodes r0 v7 s2, format 5 and two sound sources. This is a gallery load. The subsequent import test used the public chunk protocol from a blank project.

| Stamp | Native action and observation |
|---|---|
| r0 v8 s2 | timeline_control 14 s. simulation_control fabric on lin, then inspect by previewId. Review returned 1921 poses at 60 Hz with 56 particles (645456 B), 829 ms, checksum c33cde7a4bf9082e. Peak strain 2.8783%, maximum measured proxy penetration 0.06581 mm. |
| r0 v8 s2 | scene_validate at 14 and 21 s with surfaces lin=leather and wheel=wheel, mesh pair lin/wheel. 307 solids, two placed surfaces, 13848 triangles and 9579 vertices per sample. 1104 triangle tests found actual crossings at the compressed fingers. |
| r1 | Baked the reviewed simulation, then photographed the rig with ghost poses using scene_capture. |
| r2 v8 s3 | scene_apply dry run and commit. Changed lin to the Field rig, teal suit, amber helmet, jacket and 1.027 fit, then selected lin. scene_inspect across 32 s sampled 1921 poses at 60 Hz, 5306 active constraints. Worst anchor distance 3.23e−13 mm, worst angle 0.000002415°. |
| r2 | The old simulation reported baked, source revision 0. Reapplying it was rejected in 5 ms. A second fabric solve had already reached review (434 ms) before the cancellation request arrived. I discarded it. This is a completed solve with a late request, not a cancellation pass. |
| r3 | Clicked Rig, LeftLowerArm and LeftArmRoll. A 127-bone Y-axis rig reported 97.4° bend out of 148°. Typed a 5° Joint rotation X offset. On [14,14.1] at 60 Hz, with seven poses and 28 active readings, first failure at 14 s was the left hand at 27.11798 mm, 5°. |
| r4 | Reset joint offsets and reran the identical interval. Worst positional error 2.34e−13 mm and angle 0.000002415°. |

### Gauge and motion

File and projects → New project. Empty r0 v11 s4. asset_import choose for a model reached the visible Models control, but no file dialog was exposed to automation. I built a 10-section metric staff as a local GLB and transferred its actual bytes. No project data or internal methods were injected into Studio.

| Stamp | Public operations and result |
|---|---|
| r0 v11 s4 | asset_import begin for Metric staff.glb (2428 bytes), chunk 0–1199. Deliberately replaying offset 0 returned “Send the next chunk at byte 1200.” in 8 ms. No revision advanced. |
| r1 | Sent the remaining bytes from 1200 and finished. 110 × 110 × 998.5 mm. SHA-256 c424ef08dc76a332fef96c298e1d16faf7b152b008ec2e8ce2212c659b0bbeeb. |
| r2 | Placed staff at X −900 mm. scene_inspect rights for game blocked the undeclared original. |
| r3 | scene_inspect catalog query human. asset_import catalog RiggedFigure. Verified Cesium 2017, CC BY 4.0, 50116 bytes, hash d6be85417d3e256861ee733eea6916093a7af7c79c16366181fd8abcaeb38cf5. Deep asset inspection reported 256 triangles, 19 joints, 1449.92 mm. |
| r4 v11 s5 | Placed testRig neutral (clip −1) and selected. Retarget motion suggested 19/21 manual mappings. The two missing roles were clavicles. |
| r5–6 | Dry run and commit of grounded Walk, weight 1, height 1780, scale 1780/1449.92. Compared front and profile at 0.1, 0.38, 0.72 s. Repeated with Reach at 0, 0.6, 1.3 s. Game estimate infeasible with staff. |
| r7 | Timeline 32 s at 24 fps and Operator mapping. The figure climbed empty space. At 14 s the retarget report showed gaps of 0.000276 and 0.0000333 mm for the two reference hand joints. This is joint correspondence. The imported figure has no articulated fingers. |
| r8 v13 s5 | Disabled inPlace, added the valve platform and explicitly hid the staff. Captured 10.5, 14 and 21 s at [3570,−210,1720] looking at [0,218,1560], vertical FOV 36°. camera_control frame and timeline_control 14 s. Game estimate feasible, one hidden node omitted, Cesium attribution required. |

The manual mapping used source indices 2,11,12,19,20 for hips through head, 16,13,17,14,18,15 for left/right upper arms, lower arms and hands, and 7,3,8,4,9,5,10,6 for thighs, shins, feet and toes.

project_export start → status → review. Runtime GLB 10–15 s at 60 Hz completed in 772 ms. Editable backup completed in 4 ms. These are reported job times. I clicked Download in Jobs separately for each. The browser reported file paths and the two received files matched independent local copies.

| Output | Bytes | SHA-256 |
|---|---:|---|
| Runtime GLB | 2203124 | d610d283a19412f1cffcd24eabf8b6992e319b3035496ce6d0316364c82a4448 |
| Private backup | 58070 | 3d08aaeae46d1354025eb317a4a4d9b80e4e3c0cd73ee2b49f68d18d27f43ddd |

Khronos validation found two skins, 125 tracks, zero errors and zero warnings. Sixteen informational findings concerned unused texture coordinates.

The cold Chrome import of this backup initially displayed all three nodes but failed in scene_capture with “Model worker stopped.” As with planting, offline delivery workers now decode directly inside the disposable worker and repeat the original hash and metadata checks. Initial import still uses an abortable model worker and a 30-second ceiling. Repeating the three captures with the same backup succeeded, and the standalone player opened the exported file. Both checks used the installed distribution with no external requests.

The Jobs download view now displays the source revision’s sharing restrictions and provides separate credits and provenance files. An independent [browser regression](../tests/browser/living-offline.spec.mjs) adds a third original after producing a two-asset private backup, verifies the stale job retains exactly its two sources, reimports the download in a new offline profile with no catalogue access and compares two frames of the animated skin.

## Local selection, reopen and the woodland exercise

The next isolated distribution on 5345 used the opt-in [desktop collection](living-collection.md). Its loopback process held copies of five explicitly selected files in memory. The editor presented their names, sizes and hash prefixes. Each selection required the visible menu and a click. No project opened automatically. The normal project and model readers ran after checksum verification. The in-app host had 18 tools. studio_describe returned 2.4.0, format 2, Untitled r0 v3 s1. This test demonstrates an alternative desktop input path. It does not establish that the host's native file chooser works.

1. File and projects → Local collection → CesiumMan.glb → Preview. Confirmed 1,138.274 × 311.954 × 1,506.55 mm, one 1024² texture, 4,672 triangles and 19 joints. Rights showed unknown for this local selection. Place model produced r1 v4 s2. scene_inspect assets deep reported 438044 bytes, SHA-256 b7001eaeea8254bd44773bcd247e78696d94169388fbb2a1800fc69434e777d9. scene_capture at 0.1, 0.6 and 1.1 s with fixed front lens showed the textured walking skin. project_export estimate for game/runtime blocked the file for missing permission. This test model is outside the distribution.
2. Open copy for the actual Operator download (hash prefix 67e02a69ecc0) produced a different project ID at r0 v7 s3, format 5 and 310 nodes. timeline_control at 14 s returned v8. The 60 Hz check from 14 to 14.1 s returned 28 active anchors and maxima of 2.34e−13 mm and 0.000002415°. Verified the 122-bone rig, eight-shot production, 32 s at 24 fps and nonlooping playback. Captured 10.5, 14 and 21 s. sound_inspect compact returned Lin and wheel with 20 and five hits.
3. Open copy of the actual exchange backup (3d08aaeae46d) returned a third ID r0 v11 s4, all three nodes, both original byte counts and distinct licences. The matched profile sheet showed elbows and hands following the valve. project_export start and review surfaced **Private backup only** and required attribution above Download, with two notices, two original assets, one hidden or unused asset, Credits and Provenance. Released the reviewed job.
4. Open copy of the hashed reference machine returned format 3, 3996 nodes, 169 motion tracks, six sources, 78 s at 24 fps, r0 v14 s5. Read studio_describe living and scene_inspect living recipe terrain. Captured the wide and crawler views before edits. The structural supports stayed in place.

### Summer woodland

The following operations were performed on that separate working copy in the Codex in-app browser. The film project has its own finishing, sound, animal and camera direction.

| Revision | Observed operation |
|---|---|
| 0 → 1 | scene_apply dryRun validated four commands and applied zero. Commit renamed the study, created terrain, set climate and lights. Industrial preset, seed 516, 450 × 330 m, 210 × 53 m level area, 11 m relief, 4.2 m spacing, weights [0.58,0.42,0]. Summer, 225° wind at 1.75 m/s, gust 0.31. 3997 nodes, all 169 tracks. End-to-end host times 3.956 and 6.082 s. |
| 1 | scene_inspect living at time zero reported 627 birch including eight gap saplings, 431 pine, 670 rocks, 53453 grass and 659 shrubs. 55840 instances, no missing placements or centre violations. Inspection LOD counts 53572,1558,710 and 1577686 triangles across 288 draws for the landscape. Initial profile hid the saplings behind the track shoes. Repositioned two lenses inside the lanes. |
| 1 → 2 | Dry run, then scene_apply update on northwood only. Added a round exclusion at [21000,−23500] radius 4400 mm. The ground cover decreased by 1759 and no other layer lost members. Three matched captures confirmed both saplings remained. |
| 2 → 3 → 4 | project_export start project, review and manual Download, then release. scene_history undo restored 55840. A second project receipt captured this before state. Redo restored 54081 with zero reported violations. The two jobs each took 23 ms in Studio. |
| 4 | project_export estimate video high, 1920 × 1080 at 24 fps with sound, 1872 frames. Start and poll reached frame 6. Cancel returned Stopping at 5209 ms, then Cancelled at 5282 ms. The host calls took 2903 and 3346 ms. These times include transport. No download was offered. The old cancellation text incorrectly mentioned chunks. The queue now offers continuation only for validation. A release followed by list showed zero jobs and zero stored or reserved bytes. The editor showed Saved locally, r4. |

The received originals were independently copied and verified. In chronological order the cleared study is 1265021 bytes, SHA-256 a4b1080d74085998f55ef37f5ed8e1464b9d7274d1053d51f70ba4c141cde001. The undo state is 1264968 bytes, SHA-256 56d8961757aa06c3e44687b2ec8b8d165a23a05d943d88f2dd83fa8ddaee66d8. The temporary server was stopped. Both files and images remain private.

Separate offline Chrome profiles reopened both and captured identical lenses at time zero. [compare-planting.mjs](../scripts/production/compare-planting.mjs) checked every original centre against the circle, every surviving ID, species, variant, position, scale, angle and slope quaternion, then repeated both generations. All 54081 survivors matched exactly. No unexplained removals or additions. The 650 × 366 track crop had zero changed pixels and the clearing changed 66816. This verifies centre filtering and reproducibility. The method does not certify geometric clearance of every leaf against machine parts.

## Discovery before construction

On 22 December 2026 a single agent used the in-app browser's native WebMCP interface on three separate local origins running the 2.4.1-compatible production build at `9d5a033`. Each session fetched its own tools. The following requests guided the trials. The agent implementing the change also performed the trials. They verify the available guidance, call order and results. They cannot measure how often independent agents will follow the guidance.

Each trial began with the default `studio_describe`, followed by `scene_inspect` for `assets`, `assemblies`, `tree` and `catalog` before any import or geometry edit. All 18 tools remained available. Searches included the pinned provider check. Placement used a dry run and then a stamped commit.

### Two walking deer

> Put a small walking deer without antlers in the scene. Add a second one beside it, half a stride behind.

The starter project held 217 nodes, three unrelated assembly definitions and no registered assets. Searching for “walking deer” and then “deer” returned Stag and Deer. Inline previews at 0.4 s showed the antlers on Stag. Both have a 1.167 s walk and CC0 terms. Deer fit the request at 2,098 triangles and 953,876 decoded bytes compared with 3,670 and 1,149,008 for Stag.

One `asset_import` registered Deer at r1. Two instances at scale 0.256 shared its ID with offsets 0 and 0.5833 s at r2. Asset inspection confirmed two uses. A native capture at 0.1 and 0.5 s showed the different poses. The game rights check returned zero issues. Undo restored the initial node and asset counts.

### Editable gear

> Make a 24-tooth spur gear with module 2, a 10 mm bore and an 8 mm face. I need to change the tooth count later.

In a new empty project the gear search returned no candidate or review link. The editable tooth count justified using the native gear primitive. The first commit created one solid with the four requested parameters. Node inspection confirmed the values, a capture showed the drilled gear and `scene_validate` reported 1,280 triangles with zero warnings and zero invalid solids.

### Toy car

> Put a little toy car in the scene, about 80 mm across. Keep its original paint.

The empty project had no matching model. A live search found ToyCar. The preview showed a green car and a draped red display. The complete 73.96 mm scene includes the fabric. The car body measures about 38.38 mm long at source scale. A separate query for “chairs” returned two review links and zero import keys. The car imported at r1 and was placed at twice its source scale at r2. A capture verified the green finish and fabric. Inspection confirmed one use, 108,936 triangles and zero game rights issues.
