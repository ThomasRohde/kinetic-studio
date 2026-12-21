# FIELD UNIT 12 · Sounding ice

Open **Examples → FIELD UNIT**. The first shot holds the whole survey station in frame. The robot tests the left gripper, turns its head on a heated cable, reaches for a depth probe with the other hand, drives it down eight millimetres, reads the dial and returns to rest. Enable sound to hear the grip, sliding metal and two pitched end stops. In **Motion**, move to 8.68 seconds to inspect the loaded pose.

The [portable project](../public/examples/field-unit.kinetic) is the original Studio download. No build script reconstructs the robot. Its SHA-256 is `f8f7089d3998f08fdce76775ffa8f5435dc72e33dd46d22f6db5a1a52824e9f9`. Opening a gallery copy gives it a new identity. The two original in-app sessions used project IDs `a43d2f82-2ba4-4a93-81d9-3b406a8768be` and `33d5af40-29e9-4141-82ab-7c07ad4901d8`.

The robot contains 33 editable Sculta programs. Thirteen use lofts and ten expose scalar parameters. The canopy spans five round-rectangle sections, with independent soft seal, rim, glass, stripe and enamel assignments. There are 22 finishes, including 12 seeded recipes, and three reusable assemblies. The linked hands share finger geometry and folding ratios while keeping independent grip controls.

## Authoring record

The design started as Untitled in a new tab in the Codex in-app browser, running the local 2.3 preview on port 5343. The starting revision was 0. I fetched the 18 registered tools and requested the profiles, Sculta, surfaces, lighting, materials and editing topics. Small JavaScript helpers in the browser controller assembled ordinary strings, numerical arrays and public command objects. All geometry evaluation, materials, editing, pose solving and rendering came from the running editor.

| Revision | Changes made through the public tools | What I checked |
|---|---|---|
| 0 | Tested a five-section hood with geometry_eval | 116 × 56 × 71 mm, 356 triangles, closed, zero boundary or non-manifold edges. Kernel 36.3 ms, total 139 ms |
| 1 | 28 commands. Named the project, set the stage, camera and timeline, created 19 shared finishes and a six-region canopy on a nodal mount | scene_apply estimate, dry run and commit. Both planning calls returned applied 0. Predicted 1,638,400 possible channel pixels. Inspected an inline 720 × 504 render |
| 2 | 3 commands. Made the main optic, serrated focus wheel and stereo return sensors from named Sculta regions | Close-up on an independent lens. Transparent front element, illuminated ring and indexed wheel visible |
| 3 | 10 commands. Read editable objective text and the hood index, scoped three patchSource changes to the baffle, fiducials and pitch, added a mirrored pair of transponders, radiator and spring antenna | Dry run before commit. The stamp remained valid on the same document. Side inspection showed a very thin vertical mark instead of a readable 12 |
| 4 | 3 commands. Checked the world matrix. Changed the master badge angles from [90,0,90] to [0,90,90], hid the reflected badge on the linked occurrence and used a linked upright impression facing port | A two-angle isolated capture showed a readable 12 on both covers. An orbit and a scrub to 3.5723 s were visible in the editor. Inspection preserved both. Reviewed project_export and clicked Download |
| 5 | 4 commands. Added the pressure vessel, belt, yaw bearing and head pivot | Checked the transition from the shell to the encoder |
| 6 | 5 commands. Analogue manometer, battery display, harness and service pack | First attempt failed at dashboard line 5 with a duplicate profile name. The revision stayed at 5. Renamed the part, corrected a second potential name collision and the rear plate rotation. Tested the four unique programs in geometry_eval before retrying. Used two lenses to check the fit |
| 7 | 12 commands. Mounted the heater plug, routed the lead, added attachment points and four animated tracks | At 8.5 s the reported path measured 126.7681 mm and had no solver error. The two-angle change at the upper guide looked stiff in the 3 s and 8.5 s views. Kept a portable checkpoint and added a [smooth hose option](mechanics.md) to Studio to address the limitation |

## Reopening and posing

I reopened the saved revision 7 file with **File and projects → Import project file** in a second Codex in-app tab on port 5344. The chooser call took nearly four minutes on this host. The state check afterward showed the correct project and a saved draft. I fetched a fresh tool list and read the new mechanics topic. Import created a new project ID at revision 0. I used the new stamps from this point forward.

| Revision | Changes | Review |
|---|---|---|
| 1–3 | Replaced the jumper constraint in three steps, smooth guides and then two physical corrections | The first loop missed the 5.5 mm target at 8.5 s with a 5.151 mm bend. The second allowed 8.157 mm but tightened to 5.087 mm at 3 s. Saved layout three and evaluated every frame including the endpoint. Minimum 6.597 mm at 2.967 s. No outstanding warnings in 481 poses |
| 4 | 14 commands. Linked studded boots, paired mirrored hip carriers and greaves, independent two-bone goals and a shifting body | Took two full-crouch leg views. At 8.7 s both constraints solved with residuals under 3 × 10⁻¹⁴ mm. A pair of painted stripes flickered where metal and paint used coplanar faces |
| 5 | 4 commands. Scoped patchSource to two stripe definitions. Reused the loft profiles with raised cross sections, attached guides to the moving hull and composed a whole-unit lens | Read the thigh source before editing. Both mirrored stripes updated together. The body crouched over the same contact patches |
| 6 | 16 commands. Two mirrored arm chains, two moving targets and two wrist aims | At 8.7 s the right wrist reached [90, −63, 80] mm. Both aims reported zero error. Flexion was 63.148° and 87.59° |
| 7 | 23 commands. Built the three-jaw master, folding links and mirrored occurrence. Rerouted the mirrored grip input | 201 nodes and 21 tracks. Observed the hands open at different times |
| 8 | 3 commands. Added probe and plunger. Keyed the plunger to travel with the hand | Checked skid grounding at eight times and five pairs at four times. Two apparent intersections at the closed jaw prompted a second, independent measurement |
| 9 | 3 focused source changes to the jaw, seat and actuator | A vertex projection on the triangle meshes measured overlap up to 0.00000021 mm on the original nominal zero fit. Changed the 8.4 mm jaw to 8.38 mm and extended the button to meet the palm. Repeated the same mesh queries with unchanged tolerances |
| 10–11 | Added the section through the floe and eleven ridges. Separated the resting hands from the probe. Revised the yaw loop | Used paired captures at the same time and different lighting. Omitting background in a capture override gave a misleading pointer to spatial help. Corrected the guide and the error mapping in Studio |
| 12 | Dry run, then 11 commands. Ten sound sources, higher quality lighting and camera | First complete sound_render reported peak 0.06477. Listened to the 7.23–10.23 s inline WAV |
| 13–14 | Remixed the drivers. Set seven consecutive moving shots and five stored cameras in two edits | A 12-frame contact sheet showed cropped fingertips and an antenna touching the frame edge. Corrected the two shots by ID, then checked six new poses. Reviewed and downloaded from the Export dialog |
| 15 | Read seven editable master programs and dry-ran eleven definition-scoped patchSource changes. Explicitly closed the radii of solid turned caps at the axis | Cleared 15 warnings including linked copies. The initial and final meshes both had 91,510 triangles including the hidden mirrored label |
| 16 | Stored seven named selections including the grip witnesses, wrist controls and boot soles | Reviewed the portable project using project_export and clicked Download. A fresh browser accepted that file, restored the ten sources and seven selections and measured all five pairs clear at all four times |

## What the measurements mean

The cartridge is kinematically timed. The wrist and ankle targets drive four two-bone solutions, wrist direction comes from two aims, the cable follows the moving connectors and the plunger has a synchronized track. This demonstration does not simulate force or deformation. The probe fit and foot checks are sampled surface distances. Adjacent cable links deliberately overlap at rounded joints.

`npm test -- tests/field-unit.test.ts` reopens the portable data. It evaluates all 481 poses including the loop boundary, checks the seven constraints and compares the world transforms across the seam. The tightest sampled hose bend was 6.5818 mm at 2.9 s against a required 5.5 mm. Arc lengths ranged from 107.501 to 125.336 mm. The largest reported position residual was below 9 × 10⁻¹⁴ mm. Direct measurement of actual mesh vertices projected onto each of the three pad normals gave 0.0199999–0.0200003 mm at 7.87, 8.68 and 9.95 s. The in-app mesh query at 8.68 s put the palm 0.020003 mm above the actuator.

Try a read-only inspection using the **scene_capture** arguments below. The clearance colors distinguish the participants. **scene_validate** with the corresponding pairs provides the distances.

```json
{
  "time": 8.68,
  "camera": {"position": [177,-284,82], "target": [90,-63,45], "fov": 26, "projection":"perspective"},
  "inspection": {"ids":["dist0","dist1","dist2","tool"],"peers":["press"],"mode":"clearance","context":"ghost"},
  "width": 720, "height": 640, "inline": true
}
```

The independent runner at [scripts/production/field.mjs](../scripts/production/field.mjs) opens the saved source through a file chooser in a clean Chrome context. Set STUDIO_URL to a local built preview with its trailing slash and OUT to a fresh directory. It uses the shipped project unless FIELD supplies a path. Run `node scripts/production/field.mjs --film` to collect the MP4, WAV and animated GLB. The runner is separate from the original authoring exercise.
