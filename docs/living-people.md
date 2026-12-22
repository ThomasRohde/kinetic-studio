# People, motion and workwear

## Start with a moving operator

1. Open **Living Worlds → Generate**. Place **Service platform**, then **Maintenance engineer**. A new engineer connects to the first service platform, takes the Operator action and extends a shorter timeline to 32 seconds. Keep both origins together for this first pass. Use **Character → Equipment** to change the link.
2. Play the climb. Pause at 8.4 s for the rail, 12.8 s for both hands and 19 s for the wheel under load. At 21 s the shaft has finished turning. The gauge continues to respond. The operator looks up and releases the rim at 24.8 s and the rail at 27.5 s.
3. Select the engineer. **Measurements** shows standing dimensions and current contact gaps. Open **Contact check**, set the interval to 0–32 s and choose **Measure contacts**. The report samples at 60 Hz. The editor and WebMCP both sample the relative placement of the equipment at each time.
4. To reproduce the reach problem, change **Height** to 1660 mm. Select the mechanism and set **Valve offset** to 80 mm. Measure again. Select **First miss** and **Worst gap** to compare poses. The right elbow straightens as the rim moves away. Set the engineer’s **Stance** to 115 mm, keeping both edits. Measure again to confirm the correction.
5. Turn on **Show rig** to inspect marker placement. Turn it off before reviewing the shot. Use **Fabric → Check** at the loaded wrist position. Save the editable project before exporting a sampled GLB.

The [native authoring notebook](living-native.md) records the first production, including the actual WebMCP commands, revisions and correction. The stand-alone test fixtures in this guide are deliberately smaller. An anchored hand measures one chosen point and orientation. Check glove compression, clearance and visibility from several views before making a design decision.

## Build a character

Studio uses millimetres, positive Z up and local positive Y forward. The native model constructs a new skeleton, fitted panels, gloves, shoes, hair, head and optional equipment at the requested dimensions. Leg and torso proportions share the distance between ankle and chin. Head and hand size grow more slowly than height. The arm sockets, wrist targets, eyes and folds follow the resulting anatomy.

| Control | Supported input | What changes |
|---|---|---|
| Height | 1500–2080 mm | Standing stature from the outsole to the crown, excluding hair and headgear |
| Build | 0.75–1.35 | Torso and limb breadth, hip width and garment radii |
| Shoulders, arms | 0.85–1.15 each | Shoulder joint spacing and upper and lower arm lengths |
| Torso, legs | 0.85–1.15 each | Pelvis height and the distribution of available stature |
| Head, face | 0.85–1.15 each | Skull size and face width, including helmet and eye spacing |
| Jaw, nose, cheeks | 0.85–1.15 each | Lower facial width, nasal projection and cheek contours |
| Fit | 0.96–1.12 | Ease in the fitted shell, sleeve and trouser patterns |
| Stance | −1500 to 1500 mm | Placement along the approach direction. Equipment stays in its own frame |
| Stride | 90–800 mm | Distance per free walking step and cadence on an authored path |
| Expression, curl, Grip IK | 0–1 | Smile, free finger flexion and hand constraint weight |
| Speed, offset | −4 to 4, −3600 to 3600 s | Base clock rate and source-time offset |
| Seed | 0–2147483647 | Repeatable facial asymmetry and timing of subtle variations |

Use **Rest** for a standing reference. Turn off the helmet, choose Shaved and leave joint offsets clear to inspect the crown. The 1780 mm reference test measures the actual bound vertices at the crown and outsole. **Eye height** is measured at the eye joint. **Arm span** uses the shoulder spacing, both arm links and a nominal extended middle finger. **Grip reach** is the sum of the arm links and the wrist-to-grip offset. These are geometric measurements. A particular wrist orientation can shorten practical reach considerably.

Choose **Character → Character definition**. Give a body a name and choose **Define character**. **Add linked variant** makes a new figure at rest next to the original. It starts with the same outfit. **Use body** assigns an existing definition to a different person. All members of the group share stature, build, limb and facial proportions, skin, eyes and hair. Changing any one of these on any member updates the others in the same undo step. Each keeps its own equipment, rig, motion, pose, face keys, wardrobe, tools and material choices. Check contact and rebake affected fabric after changing dimensions.

**Make independent** retains the current body and ends propagation. Deleting the first person leaves the others linked. **Duplicate** makes an independent copy including the pose. When duplicating a complete bay, the operator inside the bay follows the copied equipment. Mechanical assemblies with a living member can be placed and rotated. Reflecting the entire assembly is unsupported. Use the character mirror control for a performance. For a scale comparison, place 1580, 1780 and 1950 mm occurrences along X at −850, 0 and 850 mm. Use the same lighting, lens, **Rest** action and suit. For an equipment comparison, show one at a time at the same origin. Leave the machine, camera and support fixed.

### Reproduce the scale comparison

[The scale recipe](../src/living/people/scale.ts) creates four editable Studio projects. The first places all three adults, without headgear, against a millimetre gauge at the same camera depth. The chart uses the actual crown height with a horizontal marker. The other three use the same roof, step heights, handrail, valve placement, lighting and camera. Each installation keeps the full 32-second action. Only the operator changes. The measured neutral dimensions are in millimetres.

| Stature | Eye height | Arm span | Grip reach | Rail gap | Rim gap | Planted drift | Ground intrusion |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 1580 | 1466.0 | 1644.8 | 587.8 | <0.001 | <0.001 | <0.001 | 1.50 |
| 1780 | 1659.0 | 1831.2 | 655.9 | <0.001 | <0.001 | <0.001 | 1.50 |
| 1950 | 1823.4 | 1988.7 | 713.5 | <0.001 | <0.001 | <0.001 | 1.50 |

Run this command from the repository root in PowerShell after installing the development dependencies. The optional destination receives the four project files plus `measurements.json` with unrounded contact peaks, sample counts and time of the worst gap on each marker.

```powershell
$env:KINETIC_SCALE_PROJECTS = '.test/scale/projects'
npm test -- src/living/people/scale.test.ts
```

Open **File and projects → Import project file** and choose `scale.kinetic.json`. Then compare `bay-1580.kinetic.json`, `bay-1780.kinetic.json` and `bay-1950.kinetic.json` at 8.4, 19 and 24.8 seconds. The 19 s frame shows both grip targets in the shared bay. Keep the master camera fixed between imports.

## Inspect joints and match a pose

**Rig** lists each joint with its parent. Search for `RightLowerArm` or pick a visible joint marker. The selected joint shows local XYZ rotations and the available bind orientation. The colour axes are red X, green Y and blue Z. **Weights** overlays the actual skin influences on the affected meshes, from blue at zero to red at one. **Trace** samples the selected native body joint or contact marker around the playhead for up to two seconds at 30 Hz. It is local to the actor. The trace holds the linked origin fixed. A later selection or dismissal releases these overlays.

Use **Joint rotation** for a local FK offset. Descendants inherit the change. The two-link IK solve keeps bone lengths fixed and limits elbow bend to 148° and knee bend to 145°. A conflicting FK offset can exceed those limits. Inspect the live bend and issues in **Pose report**. Reset offsets or restore a named offset set under **Pose presets**. The presets store joint corrections separately from the base action.

In **Pins & gaze**, choose a side, then pin the current grip, sole, elbow pole or gaze. Grip and sole pins expose XYZ orientation in degrees. Edit the target in actor-local millimetres. A pin supersedes the corresponding equipment target. **Match FK** captures the visible local elbow, wrist and digit rotations. **Match IK** captures the grip frame and elbow plane. Both operations check the reconstructed arm before offering the change. If a parent correction, overlapping strip, mirror or keyed constraint prevents a match, resolve the reported conflict first. Matching is local to the playhead. Subsequent motion can differ.

**Mirror** exchanges left and right manual poses, targets and reach. Authored valve and hoist actions retain the physical handedness of their equipment. Joint offsets are applied after the action layers. A grip that remains outside tolerance is reported with the achieved and requested point, orientation and a suggested repair. Move the stance, adjust the prop or change the support instead of relying on an artificially longer limb.

## Compose a performance

For a six-second exercise, place an unlinked engineer in an empty scene, choose **Idle** and set the playhead to zero. Choose **Action strips → Layer walk + carry**. This inserts a repeating lower-body walk and an upper-body carry, and attaches a rigid instrument case. The right grip owns the case. **Pose report → instrumentCase** compares the left grip with the opposite handle. A linked scene keeps its existing equipment instead of attaching the case. Under **Wardrobe fit**, disable **Attach instrument case** when the prop is no longer needed.

At 0, 1 and 2 s add gaze, smile and mouth keys. Watch the planted steps, both hands, breathing and eyes together. Set **Variation** off to suppress automatic breathing, blinks and small posture changes. The seed retains the same character’s features. For dialogue, use audio you have permission to edit. Key closed, partly open and stressed syllables against the recording. The mouth track drives lip separation and jaw motion. These are authored openings, with no automatic transcription or phoneme recognition.

The library includes Idle, Walk, Reach, Operator, Carry, Hoist, Receive, Crouch, Speak, Seated and Rest. **Seated** exposes the seat centre in **Pose presets**. It places the pelvis above that surface and the boots on the floor. Check the resulting knee bend and move the seat or foot pins if the shoe or thigh misses the intended support.

| Action strip field | Behaviour |
|---|---|
| Add, Duplicate, Remove, Earlier, Later | Create, name, reorder and reuse up to 16 strips. Later strips take precedence |
| Audition | Scrub the actual scene through the placed range |
| Place, Length | Scene seconds occupied by the strip |
| Source in, Source out, Rate | Trim the action clock. Negative rates start at Source out. Zero holds a frame |
| Loop source, Fit length | Repeat up to 256 times per strip, or match the placement to one traversal |
| Weight, Fade in, Fade out | Smooth the influence at either edge. Overlap strips for a crossfade |
| Body, Upper, Lower, Arms, Face | Blend parent-space channels while preserving link lengths |
| Add joint rotations | Add rotations relative to the bind pose. Root travel stays on the underlying layer |
| Add event | Store a named source-time event. Retiming, reversing and looping remap its scene time |

The base source time is `sceneSeconds × speed + offset`. Strip placement has its own source clock. Each sparse cue channel interpolates in scene seconds between its own keys and holds its first and last values outside that interval. Explicit gaze overrides a layered action. Re-key or clear a grip override before trying to follow the mechanism again.

Free Walk advances by twice the stride each second at unit rate. **In place** removes this translation. The removed displacement remains available in `rootMotion` in the pose report. **Path** takes ownership of translation and heading. Edit waypoint times for speed, use Hold to stop and key heading to turn. A repeated point retains the incoming heading unless explicitly changed. Path cadence uses the fastest segment and adjusts to land at the final waypoint. Very fast paths can exceed physical reach. Equipment actions own their authored routes.

For custom supports use `support` keys with time, position and XYZ rotation. Planted feet follow the moving frame. A native `ground` recipe samples terrain height and normal at each sole. The foot solver snapshots support points, raises the heel and toe through a step and compensates pelvis height. Sole tests cover the marker and the specified outsole probes. A centre sample alone cannot resolve a boot straddling a sharp crest.

[The event clock](../src/living/people/clock.ts) exposes `actionWindows(person, duration, mechanism)`. Each window contains the action, scene interval, speed, offset, mask and ordered events with both source and scene times. The schedule includes left and right footfalls, grips, releases, valve resistance, hoist commands, landing and latch closure. The authored event names are available to downstream tools. An arbitrary new label does not create its own sound source.

## Coordinate the field crew

Place **Field hoist** and three people on the same origin. Choose that hoist in each **Equipment** field. Give the 1840 mm Field rig the Carry action, the 1640 mm engineer Hoist and the 1760 mm installer Receive. Use 42 seconds for the default take. The [example parameters](../src/living/people/schema.ts) include three body shapes and distinct workwear.

- The carrier brings the cassette into position by 8 s. The receiver’s opposite handles engage at 10 s.
- At 11 s ownership passes to the receiver. The carrier releases at 13 s and steps back. The fork lowers around the eye. Its captive cross pin slides through from 13.05 to 13.84 s. At 14 s the hoist takes ownership.
- At 17 s lifting begins. The trolley moves between 21 and 27 s. The load touches down at 31 s and the base takes ownership.
- The pin withdraws from 31.04 to 31.46 s. The installer crouches and grips the ratchet at 33.85 s. The first 39° stroke runs 34–34.88 s and returns by 35.4 s. The second runs 35.4–36.3 s. The gear holds on both recoveries as the plunger closes 34 mm against the receiving boss. The handle returns from 36.4 to 37.22 s. The confirming light follows the lock.

Change **Hoist time** from 14 to 10 seconds. The command, hook, drum, hand targets, walking phase, lowering, release and latch share the same phase map. Landing moves to 27 s. Initial transfers remain at 11 and 14 s. For slower lifts, extend the timeline by the added travel time. Independent shot cuts and explicitly keyed facial cues retain their scene seconds.

## Retargeting

The Standard armature uses Studio-space rest axes. Field uses different bone names, local Y along the principal limb bones, side-specific rolls, a second back link and extra upper-arm and wrist roll joints. The native actions solve semantic shoulder, wrist, palm, pelvis, knee and sole targets using the destination proportions. The result is converted into the destination’s parent and rest basis. Retargeting can change reach. Recheck the contact interval after a body change.

On an imported skinned model, open **Retarget motion**. Review suggested assignments and confidence. Filter the source bones, override a slot, mark it unmapped or restore its suggestion. The solver needs both hip pivots, a pelvis and at least one complete thigh, shin and ankle chain. Numbered chains use ancestry. Manual assignments use the source node index. Check the heading and use **Apply retargeted motion**. **Restore source playback** returns to the asset’s original animation.

The imported driver measures segment lengths and source rolls, retains intermediary twist bones and supports detached ankle controls. By default it measures scaled wrist and ankle targets. It reports omitted chains, missing optional bones and remaining error. It cannot infer arbitrary facial controls, finger shapes or contact sockets on a foreign armature. Those need explicit rig preparation. A low imported wrist error alone does not establish that the glove touches a machine.

### Fit the hand to a real control

Normalized motion compares each wrist with a target scaled to the length of that arm. A clean measurement can still put the hand below the valve. To test a physical control, switch on **Match palms and soles**. Choose the motion height, stance and heading independently of the model scale. With the arm straightened downwards, enter the right grip centre in millimetres from the wrist. X points to the right, Y forward and Z up. The opposite grip reflects X. Studio measures the default ankle height from the floor in the grounded rest pose. Override that measurement for raised shoes or an unusual bind pose.

Apply the motion, then select **Playback → Equipment**. Use **Contact check** to measure the interval and jump to a miss. **Measurements** lists skipped chains. The solver preserves the equipment distances and lowers the pelvis by at most 12% of the mean leg length. It measures the final armature after blending. For sound, enable a movement source on this occurrence. The boot and hand events follow the action targets, even if a particular wrist cannot reach. Reducing the weight also reduces their gain. Restoring source playback releases the link.

In the exchange rehearsal, [Cesium's RiggedFigure](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/RiggedFigure) has 19 mapped bones and plain block hands. The first wrist-only solve missed the rim on release. The starter marker then passed through the tube. Measuring the posed triangles led to a marker of `[-70, 0, -147]` mm with zero stance offset and a 104.351 mm rest ankle. A 545 mm shift of the linked machine produced a 449.99 mm miss. Returning it to the original location yielded 5,306 active readings at 60 Hz with a peak residual of 0.00026 mm. The downloaded project reopened offline with the same readings.

An ordinary glTF loader read the 120 Hz runtime GLB separately. The [file check](../scripts/production/check-markers.mjs) reconstructs the marker in the source bind frame, reads the two exported machine sockets, and samples the actual skin. Its first comparison turned the actor upside down when the thigh axis faced backwards. Fixing vertical before solving heading corrected that measurement error. Across 1,147 rail and 721 rim samples and 128 additional times per hand, the peak marker differences were 0.000397 mm and 0.000034°. On the 60 Hz grid the nearest hand triangle ranged from 1.08 mm inside the reference tube to 2.70 mm outside. This sampled distance uses centreline spacing of at most 1 mm and an ideal tube radius. It cannot certify finger closure, continuous contact or load bearing. See the [measurements and file hashes](evidence/imported-contact.json).

To repeat with the local in-app exchange receipt, set `OUT` to the review folder. Set `PROJECT` to the initial `exchange.kinetic` file and run `node scripts/production/living.mjs exchange fitting calibrate`. For the export, set `PROJECT` to the new `exchange-contacts.kinetic`, set `FPS=120`, run `node scripts/production/living.mjs rehearsal markers runtime` and then `node scripts/production/check-markers.mjs`. Set `STUDIO_URL` to the tested local build. The private source receipt is separate from the public examples. The [synthetic regression](../src/living/people/retarget.test.ts) uses an independent T-pose with roll joints and checks heading, partial blends, unreachable targets and fixed limb lengths.

## Dress and fit

**Workwear** toggles the storm shell, gloves, helmet, footwear and belt tool. **Wardrobe fit** provides canvas, knit and waxed finish responses, independent tape, glove, boot and trouser colours, and round, pointing or precision grips. Switching the storm shell off keeps the utility coveralls. The glove layer substitutes a protected hand surface. Disabling it regenerates the bare hand around the same joints. The boot switch changes the ankle height, shoe upper, laces and overlapping trouser hem. Original imported meshes remain separate assets.

The jacket, shoulder guards and coveralls use a 256 × 256 woven tile spanning about 124 mm in the rest pose. Both trouser tubes open into half-waist panels along a common curved seam. Its paired vertices share the same joint weights through a walk and crouch. The knee guards follow the corrective joints beneath them. Seams, zip hardware, helmet light and shoulder badge follow the same armature.

The face uses separate curves for skull width, facial profile and the back of the head. Smooth surface normals bridge the tightly spaced nose rings and the transitions between cheek, lid and brow. A 92 mm repeating grain adds subtle variation to the skin. The eyes use one coloured surface per opening, with a moving inner region. Blink and smile morphs share the lid boundary. A closed eye collapses to a line during a gaze change. The speech control opens the lips and moves the chin together. Facial detail is stylised. Speech uses an animated aperture and a shaded incisor band, without a phoneme set or individual dental meshes. Both complexion and woven colour export as ordinary embedded PNG images.

Coverage masks suppress only triangles whose three vertices lie within the same protected region. They retain the original vertex and morph order. The hard hat covers the crown and hair, the storm jacket covers the upper bib and the gauntlet cuffs cover the wrist ends. Turn a layer off to restore its covered triangles. **Coverage and attachments** shows the affected regions. A living pose inspection returns counts under `wardrobe.masks` for the native actor.

Use **Fit preview** to inspect the bind-pose shoulder overlap, cuff margin, hem overlap and space between knee pad envelopes. Negative knee space indicates an overlap in a narrow stance. Review the warnings before applying the fit. These are pattern measurements. They cannot detect every triangle intersection during a crouch or every combination of extreme proportions.

### Preparing a compatible garment in Blender

1. Keep an untouched source copy. Work from the intended body, exact armature, rest pose and target proportions. Use a 1 m reference and a known standing height. Export a neutral pose first to confirm orientation and scale.
2. Fit the pattern to the body in bind space. Allow clearance at the cuffs, knee, shoulder and collar. Preserve a reversible coverage mask for any obscured body surface.
3. Bind garment vertices to the same skeleton. Transfer nearby weights, then paint across folds and bends. Normalize every vertex, remove orphan influences and keep at most four meaningful influences per vertex for this delivery path. Rigid hardware should follow a single socket.
4. Test extended reach, deep elbow and knee bends, the widest shoulder shape and the intended facial expressions. Correct intersections in the source. Bake procedural controls into joints or shape-key animation. Preserve UV direction and surface normals.
5. Export the dressed actor as one GLB. Reopen it in a separate viewer and check height, rest orientation, material assignments, deformed vertices and the selected animation. Import the verified asset through **Models**. See the [Blender glTF manual](https://docs.blender.org/manual/en/4.4/addons/import_export/scene_gltf2.html) for the animation and shape-key export model.

This route delivers a dressed imported actor. The native pattern editor fits its own workwear family. A separately authored GLB jacket does not acquire native fitting controls by sharing bone names. Incompatible rest matrices, invalid skin indices and missing weights should be corrected on the source rig.

### Why these assets were built in Studio

[MPFB](https://static.makehumancommunity.org/mpfb/) is a practical offline Blender preparation route. Its [alternative topologies](https://static.makehumancommunity.org/mpfb/docs/assets/concept_proxymeshes.html) can reduce mesh density, and [asset sub-rigs](https://static.makehumancommunity.org/mpfb/docs/rigging_mesh_assets.html) can drive details on clothing or hair. The project separates [core CC0 assets from software licensing](https://static.makehumancommunity.org/about/license.html). Record the source and licence of each added garment and texture. The [third-party asset guidance](https://static.makehumancommunity.org/mpfb/faq/can_i_sell_models.html) explains why that distinction matters.

For this release the native approach keeps stature, garment construction, corrective joints and contact targets editable together in the browser. The MPFB route was evaluated from documentation. It was not used to generate the native meshes. The built-in bodies, workwear, mechanisms and action curves are original procedural work. [Adobe’s Mixamo guidance](https://helpx.adobe.com/creative-cloud/faq/mixamo-faq.html) describes use in finished projects. The Studio library includes no Mixamo models or animation files.

## Mechanism channels in Three.js

The operator assembly uses `userData.drive` to identify the rotating `wheel`, rising `stem` and gauge `needle`. The hoist exposes `command`, `load`, `hook`, `pin`, `car`, `hub` and `cable`. These identifiers remain stable across a seek. The cassette's separate `userData.driver` value follows the transfer of ownership while the native mechanism runs.

## Fabric and secondary movement

Enable the jacket for the storm flap and shoulder tag. Under **Face & hands**, choose **Ponytail** for tied hair. A strand volume follows a simulated guide anchored to the head, independently of the jacket. The service platform has a flexible guard near a rigid pipe. The hoist carries a hanging flag. **Full** uses finer grids and seven constraint passes. **Light** uses coarser folds and three passes. **Off** keeps a coarse static surface attached to the relevant body or equipment and removes particle bones.

The solver advances at 60 Hz in the moving attachment frame. A fixed edge pins each grid. Separate warp, weft, diagonal and bend constraints preserve its pattern. Directional strain limiting, damping, gravity, wind and attachment acceleration drive the motion. Cloth vertices keep their rest UVs. Each moving control updates its local orientation from neighbouring samples so shading follows the folds.

Body panels project against curved back and sleeve envelopes. The ponytail uses a head-local clearance envelope at the nape. Check a deep head turn for collar contact. The flag and guard project against cylindrical equipment proxies. Thickness adds clearance and friction dissipates contact motion. These bounded proxies keep the small grids affordable. They do not model self-collision, seams colliding with one another or arbitrary objects passing through the garment. Very fast attachment changes and unconventional poses can expose the approximation. Inspect the actual shot in addition to the reported clearance.

**Pause** holds the simulation from the playhead. **Reset** starts there with no pre-roll. **Settle** runs one second of pre-roll on a stationary attachment. Set a simulation range up to 120 seconds. **Check** reports maximum extension and intrusion into the collision margin. Use **Bake fabric** for a portable recording. Cancellation leaves the previous recording intact. **Clear bake** restores live computation.

Each panel stores both attachment poses, positions, prior samples and velocities every half second. Moving linked equipment preserves the live history of an unaffected storm flap. For a shoulder tag, the solver keeps the history up to the first left-arm target influence and recomputes from the preceding checkpoint. Authored joint offsets and layered clips can couple several branches. The solver evaluates the whole pose in those cases. A ponytail also depends on the head's gaze.

A bake stores signed local positions at sixteenths of a millimetre. Playback interpolates samples. A dependency change invalidates only the affected solver. Recolouring the suit keeps its recording. Changing the pattern fit, wind, left arm motion or linked geometry can invalidate it. A damaged or stale recording falls back to live simulation. Beyond the recorded range playback computes the remaining motion locally. A mirrored shoulder tag follows the opposite authored grip, wrist, pole and FK controls. Recheck a moving external origin before relying on an interactive bake.

For large placement changes in a long scene, move the equipment at the start of the take and scrub back to the grip. The [linked-equipment measurements](living-nature.md#moving-linked-equipment) show how invalidation affects response time. In the repeated Field Station test, translating the mechanism at 30 s took 146.6 ms at the median and 152.6 ms at p95. The affected shoulder history still has to be replayed.

## Measured acceptance

### Primary contacts and transfer

[Contact and deformation probes](../src/living/people/acceptance.ts) evaluate the posed Three.js armature and equipment sockets independently of the displayed analytic gap. The operator sweep covers both endpoints at 60 Hz, with 1,921 poses through 32 seconds. Only the full lock counts toward an active grip. A boot is excluded during its documented swing and roll. The sweep probes 128 outsole vertices per sample for the reference adult and 178 for the shortest adult against the controlled deck and stair heights, including the 1.5 mm anti-slip pads.

| Test | Result |
|---|---|
| Left rail, 8.4–27.5 s | 1,147 locked samples, maximum gap below 0.000001 mm |
| Right rim, 12.8–24.8 s | 721 locked samples, maximum gap below 0.000001 mm |
| Left and right feet | 1,719 planted samples each, drift below 0.000001 mm |
| Orientation and sole | Maximum locked angular error below 0.000004°, maximum ground intrusion 1.50 mm |
| 1580, 1780 and 1950 mm bodies | All three pass the original anchor and sole limits |
| 1660 mm body and 80 mm extra valve offset | First miss at 20.08333 s, peak 22.47379 mm at 23.51667 s |
| Same body and offset, stance advanced 115 mm | Maximum gap below 0.000001 mm |
| Moving support | 241 poses with translation, pitch, roll and yaw. Maximum drift below 0.000001 mm in support coordinates |
| Field crew | 2,521 poses per actor over 42 seconds. All active socket gaps below 0.000001 mm |

An earlier support test showed 18.01 mm of drift. The swing was calculated from world down, then the platform tilt was applied again. The corrected solve starts from the tilted limb axis and includes the rolling hip offset in the pelvis height limit.

At each handoff, the probe evaluates both possible parents at the identical instant and measures their resulting world transforms. The largest position difference was below 0.000001 mm and the orientation difference was 0°. Velocity was estimated separately one 60 Hz interval before and after the switch. The first two transfers were stationary. The incoming landing speeds were 2.44 mm/s at 31 s and 4.77 mm/s at 27 s after retiming. Both outgoing speeds were zero.

The [docking sweep](../src/living/people/docking.ts) recovers connected components from the actual indexed meshes, then measures each moving part in world coordinates. It checks the load against the receiving station, fork, drive and tool with conservative bounding boxes. The lifting eye uses its measured aperture and shaft radius because the shaft passes inside the ring. These checks cover named contacts at 60 Hz. They cannot rule out every collision between frames or elsewhere in the scene.

| Check | Default lift and retimed lift |
|---|---|
| Full path | 2,521 samples over 42 s and 2,281 samples over 38 s |
| Clearance to unrelated docking components | At least 5.50 mm on a separating axis |
| Cross pin through load eye | 30 mm extension on each side under load. Maximum radial residual below 0.000007 mm |
| Base to both 14.5 mm support strips | Zero gap throughout 661 seated samples |
| Plunger to its receiving boss | Zero gap and alignment error after the second stroke |

### Glove and sole surfaces

Check the whole approach at 8 s and 12.1 s, the loaded pose at 14 s and the withdrawal at 25 s. A wrist can reach its target while the fingers pass through the hardware. This happened with the first round grip. At 14 s the right little finger entered the rim by 16.35 mm even though the wrist socket matched its target. The operator now turns the hand on approach, positions the thumb across the tube, and closes each finger along its own arc. The arc depends on hand size and on whether the surface curves away from the outer fingers. The fingers open as the wrist moves away from the tube. Existing wrist targets and full-lock times stay fixed.

[The surface test](../src/living/people/grip.test.ts) samples the actual bound glove and boot vertices at 60 Hz. Shot boundaries, midpoints, action keys and expression cues bring the total to 1,934 timestamps in the 32-second Operator project. At 62 key poses it also checks the other skinned layers against the rim, rail, spokes and hub. The broad sweep uses smooth tube envelopes with a 17 mm section radius on the rim and 19 mm on the rail.

| Maximum sampled overlap, 1780 mm operator | Original | Revised |
|---|---:|---:|
| Right glove at rim | 16.85 mm | 0.62 mm |
| Left glove at rail | 18.83 mm | 0.62 mm |
| Finger at spoke | 9.91 mm | 0 mm |
| Camera-facing glove at rim | 16.28 mm | 0.65 mm |
| Camera-facing glove at rail | 18.43 mm | 0.49 mm |
| Left boot at stair strips | 1.50 mm | 1.50 mm |
| Right boot at stair strips | 1.50 mm | 1.50 mm |

At 14 s the test takes the deepest sampled vertex on each digit and independently checks signed distance to the nearest triangle of the actual hardware. All ten digits contact the indexed surfaces. The small allowance for the leather measures 0.273–0.591 mm for the reference operator and 0.201–0.695 mm across the 1580, 1780 and 1950 mm bodies. The nearest non-hand vertex in the reference sweep belongs to the left sleeve and stays 42.89 mm clear of the tubes.

The camera check projects the actor alone at 1920 × 1080 with the active shot lens. It tests the nearest actor surface at each pixel centre for potential overlap. The original check used poses with intersecting glove vertices. The revised check includes all 62 key poses, with zero sampled camera-facing pixels more than 3 mm inside either tube. Equipment and scenery can obscure these pixels in the final shot. These measurements cover the default gloves and round grip. They cannot establish contact pressure, exclude intersections between samples or predict the result of a replacement glove, pose or handle. Recheck after edits. An operator shoulder-tag bake from before the approach correction needs a new recording.

### Wind, seeking and portable samples

Each row covers 1,801 samples over 30 s, a second complete clean run, 20 nonsequential time requests and a replay from a freshly decoded bake. Affected area is the time-integrated sample patch area at or within 0.25 mm of the proxy margin, divided by total sampled area. It includes ordinary contact. Cache bytes count numerical checkpoint payload only. Seek time is the single slowest reconstruction on this run. Timing is machine-dependent.

| Grid | Particles | Peak extension | Affected area | Checkpoint bytes | Bake text bytes | Slowest seek |
|---|---:|---:|---:|---:|---:|---:|
| Jacket and shoulder tag | 56 | 2.45% | 37.73% | 259,616 | 806,848 | 1.55 ms |
| Ponytail guide | 27 | 3.82% | 74.26% | 125,416 | 389,016 | 1.34 ms |
| Flag | 63 | 5.10% | 6.75% | 283,528 | 907,704 | 1.59 ms |
| Guard sheet | 56 | 1.52% | 5.60% | 252,784 | 806,848 | 1.87 ms |
| Light workwear | 30 | 1.55% | 37.76% | 145,424 | 432,240 | 0.52 ms |

The clean runs and nonsequential probes matched exactly. The largest reconstructed position difference after quantization was 0.05372 mm, below the 0.055 mm test limit. Maximum proxy-margin intrusion was below 0.000001 mm. The probe found no physical overlap area with the supported proxy shapes.

### Scale after GLB export

The [calibration test](../src/living/people/roundtrip.test.ts) combines an analytical 1 m cube with the 1780 mm adult in Rest and two reference markers. It preserves separate local transforms during static GLB export. An independent GLTFLoader decodes the GLB and measures actual vertices back in Studio coordinates. The largest cube and marker dimension error and centre displacement were zero at the reported precision. The reloaded adult measured 1780.0000000000005 mm from sole to crown. The marker-to-marker distance error was zero for centres at (381206.937, −918244.119, 26475.931) and (−812492.843, 870210.357, 4162.950) mm. This exercise measures decoded CPU transforms. GPU rasterization and downstream tools that flatten to single-precision coordinates can introduce other errors.

### Reloaded articulated GLB

[The interchange test](../src/living/people/roundtrip.test.ts) sends two six-second native takes through the application’s articulated exporter. A separate GLTFLoader decodes the resulting binary. It compares all joints in Studio coordinates and samples deformed positions across every wardrobe mesh. The Standard take includes a loaded valve approach and a fading face strip. Field combines walking, a carried case, a fading arm override and keyed mouth movement. Both include wind, cloth, morphs and placement away from the origin. The test decodes both the woven and complexion images, compares every RGBA byte with the originals and verifies repeating sRGB samplers.

For each rig and rate the audit visits 121 exported poses out of order, 151 seeded random times, 14 transition and grip probes and every half-frame. The 240 Hz audit includes 1,605 interpolated samples per rig. Across all rates the worst on-key joint, orientation and vertex errors stayed below 0.001 mm, 0.00011° and 0.001 mm. Off-grid maxima follow.

| Rig | Sample rate | Joint position | Joint orientation | Deformed vertex |
|---|---:|---:|---:|---:|
| Standard | 24 Hz | 1.9581 mm | 7.2753° | 1.9581 mm |
| Standard | 120 Hz | 0.0386 mm | 0.0898° | 0.0474 mm |
| Standard | 240 Hz | 0.0098 mm | 0.0238° | 0.0120 mm |
| Field | 24 Hz | 11.0647 mm | 1.9429° | 11.5165 mm |
| Field | 120 Hz | 0.7446 mm | 0.0962° | 0.7439 mm |
| Field | 240 Hz | 0.7077 mm | 0.0893° | 0.7096 mm |

Use **120 or 240 Hz** for precision exports of these motions. Both rates met the 1 mm, 0.25° and 2 mm targets. The 24 Hz interpolation missed the targets on a rapidly changing shoulder tag and knee bend. At 240 Hz the largest position and orientation residuals occurred on the left lower and upper leg at 1.81042 s. The worst sampled vertex was coverall vertex 9984 at 1.31042 s. These results measure export fidelity. Retargeting to a differently proportioned character is a separate operation.

### Reproduce the checks

From the repository root in PowerShell, run the focused suite. The audit switch adds the complete support, body-size, cloth and export-rate matrices. The optional report path writes the contact, transfer, docking and fabric measurements. The calibration and per-rate GLB results are emitted as JSON lines prefixed with `CALIBRATION` and `PEOPLE`.

```powershell
$env:KINETIC_LIVING_AUDIT = '1'
$env:KINETIC_PEOPLE_REPORT = 'people-acceptance.json'
npm test -- src/living/people --maxWorkers=2 --reporter=verbose --silent=false
```

For the camera check, place the unmodified Operator production project at the repository root as `operator.kinetic.json`. Its actor and service platform must share the original origin. The test reconstructs the rig from the project, uses the project camera and writes all sampled witnesses to the chosen JSON file.

```powershell
$env:KINETIC_GRIP_PROJECT = 'operator.kinetic.json'
$env:KINETIC_GRIP_LOG = 'operator-grip.json'
npm test -- src/living/people/grip.test.ts --maxWorkers=1
```

Omit `KINETIC_GRIP_PROJECT` to check the built-in operator geometry without a camera. Set `KINETIC_LIVING_AUDIT` to `1` for the complete three-height sweep without a project.

The regular tests also exercise arbitrary armature mapping, independent IK and FK matching, event reversal, hold and turn timing, cloth cancellation and recovery, bind-pose stature, finite normalized skin weights, changing wardrobe coverage and inspection-overlay disposal.
