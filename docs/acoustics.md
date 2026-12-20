# Designing an acoustic material

[Try Aria](https://thomasrohde.github.io/kinetic-studio/?example=aria) · [Compare five materials](https://thomasrohde.github.io/kinetic-studio/listen/) · [WAV sequence](https://thomasrohde.github.io/kinetic-studio/listen/materials.wav)

Select a part and open **Sound**. Click **Assign sound** if the part is silent. Choose a material, click **Enable sound**, then click **Strike**. A strike is an audition of the selected voice. To hear it on the timeline the part needs a physical contact, a motion binding or a continuous source.

A finish describes how a part looks. A collider describes how it moves. An acoustic material describes what you hear. You can make a walnut case sound like glass, or keep it quiet. A visual material change leaves sound settings alone.

![Glass striking G4 in the laptop inspector](images/aria-contact.png)

## Choose by ear

| Voice | Listen for | Try it on |
| --- | --- | --- |
| Brass | Broad, split metallic ring | Bell, bar or clock plate |
| Steel | Firm attack and long high partials | Steel stop or shaft |
| Aluminum | Higher, lighter ping | Thin guard |
| Copper | Rounded, lower metallic bell | Pipe or trim |
| Cast iron | Short, dense clack | Housing, latch or foot |
| Glass | Bright onset and delicate beating | Bead or chime |
| Ceramic | Hard onset and faster settling | Tile or porcelain button |
| Hardwood | Warm knock with a hollow middle | Walnut case or wheel |
| Softwood | Softer and lower wooden thud | Rail or plinth |
| Rubber | Dull, short impact | Bumper |
| Plastic | Small bright click | Switch or cam |
| Stone | Rough texture and a heavy knock | Track |
| Felt | Short, damped contact | Return stop or damper |

The [preset tables](../src/sound/materials.ts) define relative mode frequencies, strengths, decay ratios and nominal densities. The frequency marked **Auto** reflects Sculta bounds and volume when available, scale, shape, approximate fill, tube wall ratio and optional dynamic mass. Length tends to lower pitch. Thin plates and hollow pipes respond differently to solid blocks. A sphere gets a brighter fundamental. The mass estimate uses the bounding volume, fill fraction and nominal density. A primitive-size estimate covers geometry without diagnostics.

These are artistic approximations. A simulated contact point influences how strongly the modes are excited. Explicit pitch selects a tuned family of modes for a legible fundamental. There is no mesh vibration solve or prediction of a fabricated part's exact frequency.

## Shape the response

- **Note or Hz** accepts a letter, optional sharp or flat and octave 1–8, or 24–9,500 Hz. A4 is 440 Hz. Reset to hear the size-dependent pitch. **Pitch** adds up to 36 semitones in either direction.
- **Decay** sets a nominal time to lose 60 dB from 14 ms to seven seconds. **Damping** shortens it further, to one eighth at the maximum. **Brightness** changes the balance of upper modes. **Hardness** changes the contact and interacts with the partner material.
- **Harmonicity** draws the modes toward integer ratios. **Strike** changes the pickup position. **Velocity** controls how strongly a change of impact energy affects volume. Lower it to even out a melody.
- **Contact response** sets the impact, roll and slide amounts independently. Increase the threshold to suppress soft returns. A collision binding with a named partner supplies a specific accent for that pair. The ordinary impact amount controls other contacts.
- **Motion & triggers** works without a physics world. For a clock use a tick at a fixed angular interval. For a gearbox pair a gear binding with a motor and choose a reference speed. Use a reversal for a piston, or a distance crossing for a passing object. A held drive is quiet. For a steady bed choose **Continuous**.
- **Recordings** accepts WAV and MP3. Choose a trim, playback rate, loop and whether to layer the clip. Stereo sources are mixed to a spatial mono voice. [Import and portability](assets.md#working-with-recordings) explains replacement and asset ownership.

## Work on a family of parts

Shift-select in pitch order. Use **Tune selection** for major, minor or pentatonic intervals. Tapering shortens the upper notes. One undo restores the entire selection. **Copy sound** and **Paste sound** transfer a complete setup, including bindings. **Reset sound to preset** clears local customisation and bindings. **Remove sound** returns the part to silence.

For common resonance across several parts, enter a **Voice ID** under **Shared voice** and share the current settings. Assign that voice to the other parts. Edit a note locally to override it. Update the shared voice to change its users, or detach to keep one part independent. Level, routing and triggers remain per object.

## Find a sound in a busy scene

Click a timeline strike. A gold marker is tuned. Mint marks other attacks, and low lines show sustained sources. Use the previous and next event arrows to move between contacts. The inspector shows the participants, tick, closing speed, impulse and world location where available. Select either participant to inspect it. Use **Solo** to isolate a part, or **Mute** to remove a noisy wheel. Look at its channel peak while adjusting gain. A source at 0 dB is at unity.

![Listening to the sources in Aria](images/mixer.png)

The speaker button controls monitoring for this session. **Mute mix, including exports** lives in the project. The mixer also controls gain, room reflections and stereo width. A red flag for peaks above full scale means the limiter is working hard. Reduce source gain or master level. The [architecture](sound.md) explains where the meters are sampled.
