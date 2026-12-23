# Production jobs and delivery

Open **Export**. Choose what you want to make and review its range, dimensions, inclusions, expected conversions and cost. Change any setting to update the estimate. A feasible estimate means Studio can accept this plan. Codec negotiation, GPU allocation, quota, adaptive animation sampling and compression can still change the result.

## Make a first movie

1. Open **FIELD UNIT** from Examples. Check the composition with the **Shot editor**. Choose a 4∶3 frame, preview the cut and turn on safe areas. Guides stay out of rendered pixels. See [shot editing](shots.md).
2. In **Export** choose the movie. Use 1,440 × 1,080 at 30 fps. Include the project's sound. For a test, set a short range spanning a shot boundary. Leave the camera on the authored sequence. An explicit fixed camera overrides shots and tracks for the output.
3. Choose **Queue** to work in the background. **Download** starts production and requests the file on completion while the dialog remains open. **Continue in background** leaves it for manual collection. A study offers **Run study**. Keep the tab open. Inspecting the model is safe. Changing the project revision or switching projects stops outstanding work.
4. Return to **Export → Jobs**. Check status and the source revision. **Cancel job** stops queued or running work. A completed file can be downloaded again. For a study, check the coverage and unresolved work before drawing conclusions. Use **Download report** to keep a copy.
5. Check the actual file before choosing **Release**. This discards the retained output and any saved checkpoint for that job. **Other projects** lets you recover or release results from another project in this tab.

An ordinary download records a browser request only. Studio cannot see the final path, completion or a cancellation in the browser's download manager. If the file never arrives, try **Download again** or use **Save as…** on a supporting host. The latter asks for a destination and checks the resulting byte count. Cancelling the picker or encountering a write failure leaves the result available. Keep your portable project, important reports and final files outside browser storage.

## Choose a format

| `format`     | Result                                                    | Options and limits                                                                                                                                                        |
| ------------ | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `project`    | Editable Kinetic project including original assets        | Original media can include location or other metadata. Export before sharing or upgrading and review the contents.                                                        |
| `glb`        | Full hierarchy in the current pose                        | Optional `aspect`. Inspect the explode setting before starting.                                                                                                           |
| `animated`   | Full animated model and camera                            | `aspect` and integer `fps`. Requires visible motion. [Sampling, tolerances and lens metadata](interchange.md).                                                            |
| `game`       | Optimized, static, articulated, clip, bundle or collision | Choose `profile`, detail, collision, batching and part rules. [Runtime walkthrough](runtime.md).                                                                          |
| `png`        | One still                                                 | `width` and `height` from 2 to 4,096. `time`, `camera`, `quality` and `background` are optional. An explicit time follows the project camera unless you specify a camera. |
| `video`      | MP4 or WebM, optionally with sound                        | Explicit size, `fps`, `start`, `duration`, `quality`, `background`, full `camera`, `compact`, `includeSound`, `container`.                                                |
| `wav`        | Stereo PCM                                                | `rate` 44,100 or 48,000 Hz, `bits` 16 or 24, optional `start`, `duration` and listener `camera`. [Sound and continuity](audio-production.md).                             |
| `sculta`     | Solid recipes at the current pose                         | Optional `ids`. Check portability of complex scripts and region materials. Preserve Studio data in the project.                                                           |
| `validation` | Clearance readings and coverage                           | Group named `cases` in one study. [Inspection and repair](inspection.md).                                                                                                 |

A live physics preview can be captured in a still. Bake or reset it first for other deliverables. For a moving mechanism, preview an intermediate frame and the last frame in the [independent player](runtime.md) as well as Studio.

## WebMCP

Start with `studio_describe` and `{"topic":"production"}`. Its examples contain real stamps for the open project. Use `project_export` throughout this sequence. Include the current `projectId` and `revision` on **every** call. The following example describes a two-second test on a project with an authored mix and at least 11 seconds on the timeline.

```json
{
  "action": "estimate",
  "format": "video",
  "options": {
    "width": 3840,
    "height": 2160,
    "fps": 24,
    "start": 9,
    "duration": 2,
    "quality": "high",
    "includeSound": true,
    "container": "auto"
  }
}
```

- Inspect `estimate.feasible`, `blockers`, `warnings`, bytes and any conversion advice. To open the settings for a human decision, change `action` to `review`. To produce the file within the tab, use `start` and record `jobId`.
- Poll `{"action":"status","jobId":"…"}` at a modest interval. Omit format and options once the job exists. On a lost response use `{"action":"list"}` before retrying. This returns the current project's jobs, matching saved studies and tab storage totals. A host permission delay before dispatch is invisible to Studio.
- For `complete` or `partial` read `{"action":"result","jobId":"…","offset":0,"limit":20}`. Inspect `source`, `stale`, `summary`, `coverage` and `downloadReady`. Page readings and unresolved items separately through their counts with limits from 1 to 100. A file result is metadata. Use `review` with the job ID for the user to collect it. The tool never starts a download or picks a destination. In an [unattended session](unattended.md), `save` with the job ID writes the file to the session's folder.
- Use `cancel`, `resume` or `release` with just stamps and `jobId`. A stale result remains evidence for its own revision. Refresh stamps after edits and start a fresh measurement. Only the owning project can manage its job through the agent interface.

## Inspect and collect

For a completed game job, `project_export` action `inspect` reads the encoded result. Choose a level and request a page of owners, surfaces, actions, colliders or diagnostics. Use the same job ID, digest and source revision across pages. See the [native requests](webmcp.md#game-jobs).

Interactive review and ordinary downloads work without a grant. For an eligible completed `game`, `wav` or `project` file up to 128 MiB, `result.artifact` gives the version, result ID, media type, byte count, SHA-256 and read limit. Possession of this metadata grants no access. The [authorized local runner](game-ready.md#3--collect-the-approved-job) supports a separate recipient, time, format and byte allowance. The published editor has no runner bootstrap. The Jobs panel can authorize or revoke an exact file. Authorize the editable project separately from its rendered output.

Read one chunk at a time through the host adapter. Each response is bound to the same job and artifact. Continue from `nextByteOffset` or repeat an earlier range after a lost response. Verify all metadata, final length and SHA-256 before making a file visible. A stale revision needs explicit pinned permission and `pinned: true` on the read. A scope change, different identity, expiration, release or revocation requires stopping. Start from zero after rebuilding. No grant survives reload. Failed, partial, running and cancelled jobs cannot be collected. Byte retries and study checkpoints are independent.

## Recovery and capacity

One heavy job executes per tab. Four requests can be active, including queued jobs. The tab keeps up to twelve entries, budgeting 512 MiB of memory results and 6 GiB of private files across projects. Active requests reserve their estimates. Studio checks the actual size again on completion. Finished entries expire after two hours. An open delivery or release transaction pins its entry until that operation returns. Reloading closes the in-memory queue.

**Clearance studies** checkpoint completed chunks to separate origin-local IndexedDB storage where supported. Reopen the same saved project at the same revision and select **Jobs**. Resume a cancelled or interrupted study only if its geometry fingerprint still matches. The free lens and selection can change. One origin keeps up to six studies, 128 MiB total, eligible for recovery for 24 hours. Look for a storage warning if a study is tab-only. Browser eviction and clearing site data can remove checkpoints. Completed readings survive cancellation. A partial report can contain unresolved work. Measurements are sampled at the requested times.

**Movie, image, model and sound** output must restart after cancellation or encoding failure. A completed artifact can be delivered repeatedly until release or expiry. For movies, Studio generates frames at `start + i/fps` before the end of the range, applies backpressure to the encoders and advances audio by samples. Output dimensions must be even, up to 4,096 on each side and at most 4,096 × 2,160 total pixels. Rates range from 1 to 240 fps. Resolution and codec support vary by device. Compact lowers the target bitrate. A separate 96 MiB media-index budget bounds long encodes.

Where available, compressed movies estimated at 24 MiB or more stream into origin-private temporary files, up to 4 GiB each. Smaller movies and compatible fallbacks use a 160 MiB memory limit per movie. The quota check reserves a margin, yet storage can still fill during encoding. Release finished jobs, free space, use Compact or shorten the range. On a subsequent file-backed render Studio also sweeps its interrupted movie files older than 24 hours. A private window can impose tighter limits.

**Auto** negotiates MP4 with AVC and optional AAC, or WebM with VP9 or VP8 and optional Opus. A specific container can fail if its codec pair is unavailable. If WebCodecs lacks an audio encoder, save the soundtrack separately and clear sound for the movie. If video encoding is unavailable, use animated GLB and WAV. The [quality guide](render-quality.md) covers GPU and shadow costs.

For executable acceptance runs see [movie production](../scripts/production/reel.mjs), [independent decoding](../scripts/production/inspect-reel.mjs), [checkpoint recovery](../scripts/production/clearance.mjs) and [job delivery tests](../tests/browser/jobs-23.spec.mjs).
