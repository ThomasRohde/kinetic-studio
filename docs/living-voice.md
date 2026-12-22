# Cue · one recorded word

**Cue** is a three-second portrait at 60 fps. Nico, an original Studio character, looks up, says “Blender” and relaxes into a smile. The reader’s appearance and gestures were designed independently of the person who recorded the word. The project embeds the human recording, 14 hand-authored mouth keys and independent blink, gaze and smile keys. The sound plays once, at its original pitch and speed.

## Open and edit

1. Open [cue.kinetic](examples/cue.kinetic) in Studio. The WAV travels inside the file. The project works offline.
2. Open **Sound** and select **Enable sound**, then return to the start and play. The shot moves in slowly. Pause near 1.080 s, then compare the narrower opening at 1.305 s. Use the **Review / Lips** and **Review / Profile** camera bookmarks for a closer look.
3. Select **Nico / Read 01** and expand **Face & grip keys**. In the time selector choose **1.080 s · mouth**. Reduce **Mouth** from 0.91 to 0.55 and replay the line. Undo restores the original key. Each channel interpolates between its own keys in scene seconds.
4. In **Sound → Recordings**, use **Preview original recording** to hear the unprocessed word. **Loop recording** and **Layer with synthesis** are off. In **Motion & triggers**, the **Timed pulse** has **Phase** 0.750 s and **Every** 8 s. The second pulse falls outside the three-second take. Moving the trigger changes sound timing independently of the face.
5. For a different recording, use **Replace recording** with a file you have permission to edit. Re-author the mouth track to suit the new words. Save as a portable `.kinetic` file to retain the sample bytes.

## Timing the read

The first 238 ms of the sample include the lead into the initial lip closure. The first vowel is more open than the second. The mouth narrows in the middle while the recording still carries energy. This is a choice made by the animator. There is no automatic transcription, speech recognition or template match. The character has a continuous mouth and jaw opening control, with a shaded incisor band. It cannot form an independent tongue or lip-rounding pose for every phoneme.

| Beat | Source time | Scene time | Mouth | Measured inner lip separation |
|---|---:|---:|---:|---:|
| Initial closure | 0.238 s | 0.988 s | 0.00 | 0.68 mm |
| First vowel | 0.330 s | 1.080 s | 0.91 | 9.60 mm |
| Narrow transition | 0.555 s | 1.305 s | 0.10 | 1.66 mm |
| Second vowel | 0.625 s | 1.375 s | 0.57 | 6.27 mm |
| Release | 0.796 s | 1.546 s | 0.00 | 0.68 mm |

The 0.68 mm at rest is the visible lip seam. The [recipe](../scripts/production/sets/cue.mjs) keeps the source-relative times and openings in a separate two-column array. It adds the pulse phase when writing scene keys. To retime the recording, move the mouth keys by the same amount. A future alignment tool could supply the same time and opening pairs for an animator to review. With trimming and constant playback speed, the scene time would be `phase + (sourceTime − trimStart) / playbackRate`.

## Recording and rights

[Status 401’s original file page on Wikimedia Commons](https://commons.wikimedia.org/wiki/File:LL-Q1860_%28eng%29-Status_401-Blender.wav) identifies the speaker, recorder and uploader as **Status 401**, dates the recording to **21 January 2026**, transcribes the English word and marks the source as the contributor’s own work for **Lingua Libre**. The file carries the [CC0 1.0 Universal dedication](https://creativecommons.org/publicdomain/zero/1.0/). The contributor has no implied connection with Studio or this character. The project uses the recording directly without generating, cloning or transforming a voice.

The [original WAV](https://upload.wikimedia.org/wikipedia/commons/0/0b/LL-Q1860_%28eng%29-Status_401-Blender.wav) contains 48,384 mono 16-bit samples at 48 kHz, lasting 1.008 s. Its RIFF length field is four bytes short. The recipe checks the original hash, changes that field in memory from 96,800 to 96,804, and verifies that the entire PCM payload is byte-identical after packaging. The original download stays intact. The recipe stores media in the local output folder and embeds the corrected WAV in the project.

| SHA-256 reference | Digest |
|---|---|
| Original download | `da01f63d3e5bcb71d84498f73bd96ed38297bbf073cee738a434dea727553c63` |
| Embedded WAV with corrected header | `6c5bc4e9e14543eb277bc2e5f0f9b2b18130abfdeddf2c2a795deb31eaaf2136` |
| PCM payload in both | `d3f94ded114bf71c2a5cc26e6d593c8f4b9cf6ceb0e9cf9d39535fb707cf7110` |

## Rebuild and verify

Run from the repository root in PowerShell with development dependencies installed. Only the download requires a network connection. The upper limit is 120,000 bytes. The local recipe accepts the exact reference file and exits on a checksum mismatch. The output folder below is ignored by Git.

```powershell
New-Item -ItemType Directory -Force -Path .test/voice | Out-Null
curl.exe --fail --show-error --proto '=https' --max-filesize 120000 --max-time 20 --output .test/voice/Blender.wav 'https://upload.wikimedia.org/wikipedia/commons/0/0b/LL-Q1860_%28eng%29-Status_401-Blender.wav'
if ($LASTEXITCODE -ne 0) { throw 'Could not retrieve the reference WAV.' }
node scripts/production/sets/cue.mjs .test/voice/Blender.wav .test/voice
```

The recipe writes the portable **projects/cue.kinetic**, the full three-second stereo **cue.wav** and **review.json** with unrounded measurements. It uses Studio’s asset pool, project writer, reader, sound planner, sample player and mixer. A small Node adapter decodes only this verified PCM file in place of browser Web Audio. After reopening into a fresh pool, the test checks the pulse at audio frame 36,000, the silent lead, the decoded sample count and the render. It measures the distance between the bound centre lip vertices at each key and checks those vertices and mouth weights again in reverse order. Audio energy at each probe is the left channel RMS over a 20 ms window.

Two runs produced the same 107,124-byte package and identical stereo WAV. The mixer measured a peak of 0.6093 and an RMS of 0.0535, with zero limited frames. All 14 reverse probes matched. These are CPU checks. Listen to the take at normal speed and step through the vowel changes to judge the result in the shot.

## Native playback

The same package opened through the file picker in a fresh offline Chrome 159 profile. Studio delivered a three-second 1080p60 MP4 and a separate 24-bit 48 kHz stereo WAV. The decoded MP4 contains 180 distinct video frames. All five audible windows and the pulse had zero measured lag against the WAV. The other eight windows were quieter than −90 dBFS in both files, including a −104.67 dBFS room tail that AAC encoded as silence. The AAC track ended 7.98 ms after picture and peaked at −4.28 dBFS. Chrome reached the end at normal speed with zero dropped frames. The untrimmed lead is audible as room tone before the word.
