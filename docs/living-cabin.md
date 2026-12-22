# Mica · seated cabin study

A steering wheel can be within reach and still hide an instrument. In this cutaway cabin all three drivers grip the same wheel with both hands. The rim hides the centre of the lower amber marker for the 1580 mm driver. The other two drivers see that point above the rim. The upper aqua marker clears the wheel for everyone.

The cabin is an original Studio assembly of editable solids. It accompanies the [standing chart and service platform comparison](living-people.md#reproduce-the-scale-comparison). The same three adult definitions keep their individual skeleton dimensions, faces, hair and workwear. They share the Standard rig, storm jacket, gloves and boots. All three are seated without a helmet. Automatic variation and fabric simulation are off to hold the measurement pose.

![Three statures at the same wheel](images/living-cabin.webp)

## Read the views

Open [cabin.kinetic.json](examples/cabin.kinetic.json) at 0 s for an orthographic comparison. Read the illuminated figures below each cabin in millimetres. The person symbol marks standing stature. The eye symbol marks seated eye height above the cabin floor. The rear ruler has 25 mm divisions. A capped white line shows the vertical gap above the hair. Follow the solid aqua line to the upper target and the broken yellow line to the lower one. An orange ring marks a blocked ray.

Open the [1580 mm](examples/cabin-short.kinetic.json), [1780 mm](examples/cabin-medium.kinetic.json) or [1950 mm](examples/cabin-tall.kinetic.json) project to compare the same machine and lighting at a larger scale.

| Time | What to inspect |
|---|---|
| 0 s | Three-quarter cutaway, seating position, headroom and foot plates |
| 3 s | Side elevation with the static sight diagram in register |
| 5 s | Steering reach, wrist angles and the two glove contacts |
| 7 s | Line to the lower marker, with the camera 85 mm forward from the eye midpoint on that ray |

The first three cameras match across files. The fourth follows each driver's eye position. The short forward offset clears the face mesh while preserving the line to the lower target centre. The two extra bookmarks cover the footwell and the hands. Hide the **05 / Sight and scale** group for an unobstructed look at the cabin. The sight diagram appears only in the orthographic views. Stepped position keys park the diagram inside the far-side lining during the other shots, keeping the perspective views clear.

![Seated views from left to right at 1580, 1780 and 1950 mm](images/living-sightline.webp)

## Dimensions and observations

The loaded cushion is 370 mm above the floor. The raised foot strips are at 10 mm. The ceiling datum is 1512 mm. The steering hub is at (0, 563, 852) mm with a 374 mm outside diameter, a 34 mm grip section and a 4° tilt from vertical. The two grip centres are 170 mm either side of the hub. The upper and lower targets share the centre plane 847 mm forward of the seat origin, at 1110 and 974 mm above the floor.

| Measurement | 1580 mm | 1780 mm | 1950 mm |
|---|---:|---:|---:|
| Seated eye height | 1112.3 mm | 1181.9 mm | 1247.3 mm |
| Height to top of hair | 1236.8 mm | 1320.3 mm | 1398.9 mm |
| Headroom to ceiling datum | 275.2 mm | 191.7 mm | 113.1 mm |
| Minimum margin of sole contact points inside plate edges | 55.9 mm | 48.7 mm | 32.8 mm |
| Clearance to the backrest plane | 39.0 mm | 20.4 mm | 4.6 mm |
| Shoulder to wrist | 450.2 mm | 450.5 mm | 459.9 mm |
| Remaining straight-arm length | 41.2 mm | 103.0 mm | 146.5 mm |
| Elbow flexion | 47.4° | 71.4° | 81.7° |
| Knee flexion | 67.7° | 88.1° | 99.2° |
| Upper ray above rim crown | 72.2 mm | 98.2 mm | 123.6 mm |
| Lower ray above rim crown | −14.2 mm | 12.8 mm | 39.3 mm |
| Hand gap after moving both grip targets 60 mm forward | 18.07 mm | <0.001 mm | <0.001 mm |

The straight-arm figure subtracts shoulder-to-wrist distance from the combined upper and lower arm lengths. The table uses the left arm and leg in this symmetric pose. Ray heights are vertical differences at the upper rim section. The actual visibility check casts rays against the cabin triangles, so it also catches a line that passes through a sloping section of the wheel.

## Change the fit

1. In a copy of the short project, select **04 / Steering wheel and shaft**. Change its Y position from 563 to 623 mm. The entire shaft and wheel assembly moves together.
2. Select the driver and open **Pins & gaze**. On both sides set **Grip** Y to 623 mm. Keep X at −170 and +170 mm and Z at 852 mm. The pins are independent of the static wheel. **Contact check** should now show a hand gap of about 18 mm. Reset the wheel and both targets to Y 563 to restore the pose.
3. For a seat experiment, inspect **Pose presets → Seat position**. The pose solver uses a nominal pelvic offset. Calibrating the actual trouser surface on the same loaded cushion yields seat input Z values of 409.53, 395.70 and 391.45 mm. Each body has a different offset while the physical cushion stays fixed.
4. Recheck the surfaces after changing height, arm length, finger offsets, posture or equipment. The gauge marks, readouts and sight camera are generated snapshots. Hide them while editing or regenerate the study to update them.

## Reproduce the measurements

Run the [cabin recipe](../scripts/production/sets/cabin.mjs) from the repository root with the development dependencies installed.

```powershell
node scripts/production/sets/cabin.mjs .test/cabin
```

The folder receives four editable projects and **cabin-measurements.json**. A second argument overrides the measurement file path. The recipe compiles all 106 distinct shapes through Studio's solid modeller and reopens the projects. It checks the fixed machine nodes, lighting and three common shots for equality. It also checks that the pose stays fixed at every cut.

The [measurement file](evidence/cabin-measurements.json) contains the raw tests. The script samples 41,947 active skinned vertices on the short adult and 41,044 on each of the others. It fits the trouser underside to within 0.002 mm of a 0.4 mm allowance into the cushion. It verifies both soles against the raised strips. The largest hand or sole socket discrepancy was below 0.000001 mm. The round grip transfers local finger rotations from the service wheel and applies a 0.5° adjustment at each left finger base. The probe selects the deepest vertex on each digit against a smooth reference tube, then finds its signed distance from the closest face on the 9,216-triangle steering ring. All 30 witnesses touched the rim, with overlap from 0.44 to 0.80 mm at the reported precision.

The script reloads the compiled solids, applies each node's world transform and casts from both eye joints and their midpoint to each target centre. All three origins agree on the first surface hit in each of the six comparisons. The guide check independently transforms both ends of every solid stroke and dash in the three-up and individual projects. The greatest deviation from the projected ray was below 0.000001 mm. It also checks that a blocked line ends at the intersection with the rim. A second check tests sampled wardrobe and body vertices inside other cabin solids. It uses bounding boxes to reject distant points and counts ray crossings for the remaining candidates. No sampled point was inside an unintended cabin solid.

This is a static geometric comparison for these poses. It cannot rule out every triangle crossing or establish a driver's full field of view, comfort, pressure, steering effort, entry clearance or safety. The controls are fixed references. The example makes no claim about operating a real machine.
