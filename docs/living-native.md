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
