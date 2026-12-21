# Camera shots

Open **Shot editor** on the timeline or choose **File → Shot editor…**. Opening the editor leaves playback alone. The playhead, animation, mechanical constraints, simulation sample and sound all use Studio’s existing transport.

## Build a sequence

1. Scrub to the opening frame, choose **Add shot** and name the take. It starts with the displayed camera. A new shot uses up to four seconds of the next open interval at or after the playhead.
2. Select **Start view**. Drag the paused preview to orbit, hold Shift and drag to pan, or use the hand button. Dolly changes camera distance. **Frame all** fits visible solids at that endpoint. **Set view from…** also offers the current selection, standard angles, free camera, underlying camera track and adjacent shot views.
3. Choose **Cut** for a fixed view, **Linear** for constant interpolation or **Smooth** for an eased move. A new move starts with a gentle push toward the target. Select **End view** to compose the final frame. Returning to **Cut** removes the end view. Undo restores it.
4. For a continuous camera handoff, set an end view from **Next shot start** or begin a shot at **Previous shot end**. These copy the lens once. You can then change either take independently.
5. Use **Play shot** beside the name to review just that take. It holds the outgoing lens at the end. Use **Play preview** under the picture for continuous playback. Continuous playback respects the timeline loop. To review a take beyond the loop, first expand or disable the loop on the timeline.

**Eye** and **Aim** are world coordinates in millimetres. **FOV** is the field of view in degrees on the shorter picture dimension. Projection applies to both endpoints. Use separate shots to cut between perspective and orthographic views. If the eye would pass through its target, offset one endpoint or add an intermediate view.

## Edit timing

- Select a thumbnail or a segment to jump to its start. Drag the playhead above the segments, enter seconds or step one frame at a time.
- Enter **In** and **Out** times in seconds or drag the mint trim handles. Dragging snaps to timeline frames. Hold Shift for milliseconds. A focused handle also accepts the left and right arrow keys. Trimming retimes the move and stops at neighboring cuts.
- **Split** divides the shot under the playhead at the current pose. A linear move keeps its speed. Each half of a smooth move eases individually at the new cut.
- **Duplicate** copies the selected take into the next space that fits its duration. **Extend and add shot** and **Extend and duplicate** lengthen the timeline in the same edit when needed.
- **Move shot earlier** and **Move shot later** swap adjacent takes with their durations, keeping the intervening gap. Deleting a shot reveals the underlying camera in that interval.
- Undo and redo use the project history. A drag, reorder, split or insertion with a timeline extension is one undo step. Playing, scrubbing and changing guides leave the project unchanged.

The selected take and the playhead can differ during playback. The monitor title follows the preview. The inspector edits the selected take. A shot covers its start up to, but excluding, its end. At a shared boundary continuous playback uses the incoming shot. At the final timeline instant Studio includes the last lens. Gaps follow the existing camera rig. No shot edit rewrites camera keys.

## Framing and reuse

**Save view** stores the lens at the playhead, including an explicitly previewed endpoint. Select a camera bookmark and choose **Apply** to copy it to the selected endpoint. Use **Rename** to label a view for later. The project can hold 256 shots and 128 bookmarks.

Choose a preview aspect, then toggle **Rule of thirds** or **Safe areas** for the 5% and 10% insets. The editor remembers these guides until you open another project or reload. **Animation** and **Still image** in Export start with the same framing and safe areas. For example, 4:3 starts at 1440 × 1080 and 9:16 at 1080 × 1920. Choose a different resolution or enter custom dimensions for an individual delivery. Leave the camera override unset to render the sequence with its existing track in the gaps. Guides stay out of the picture. They never change the saved project or override a WebMCP request.

The moving preview samples the transport at draft quality. Its small timestamp shows the actual frame on screen, which may trail the playhead on a complex scene. Pausing requests a sharper frame. One photographer serves the monitor and visible thumbnails in sequence. New scrubs replace waiting previews. Offscreen thumbnails release their pixel buffers.

## Declarative editing

Inspect `scene_inspect` with `{"detail":"shots"}` to read paged shots and bookmarks plus timeline duration. Read current `projectId` and `revision` before using `scene_apply`. The following commands create a two-second move and a reusable starting view on a timeline with an open first two seconds.

```json
[
  {
    "op": "shot",
    "shot": {
      "id": "entry",
      "name": "Approach",
      "start": 0,
      "end": 2,
      "transition": "smooth",
      "from": { "projection": "perspective", "position": [110, -155, 110], "target": [0, 0, 0], "fov": 36 },
      "to": { "projection": "perspective", "position": [85, -124, 90], "target": [0, 0, 0], "fov": 32 }
    }
  },
  {
    "op": "bookmark",
    "bookmark": {
      "id": "wide",
      "name": "Wide",
      "camera": { "projection": "perspective", "position": [110, -155, 110], "target": [0, 0, 0], "fov": 36 }
    }
  }
]
```

Include the complete shot or bookmark with the same ID to replace it. Send both updated intervals in one batch when swapping adjacent takes. Remove entries by ID with `removeShot` or `removeBookmark`. Use a minimum duration of 0.001 seconds, non-overlapping intervals and endpoints within the project timeline. A shot with a destination and no explicit transition defaults to smooth interpolation.
