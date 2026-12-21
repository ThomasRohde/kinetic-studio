# Production & Precision • engineering ledger

Local work on `codex/kinetic-studio-2.3`. The 2.2 baseline is `7456b2efde6095d062e7d798208f59ca897894b3`, identical to the release tag and upstream main at intake. No publication or changes to reference projects. Private fixtures, films, browser profiles and large outputs stay under ignored `.test/p23`. See [field evidence](production-evidence.md).

## Design and finish criteria

Keep one immutable, Z-up millimetre document, one graph evaluator, one staged commit path and the existing 18 public tools. Extend the strict stored format only when new data is authored. UI and agent operations enter the same typed services. No host permission simulation. No alternate modelling server. A new inspection must leave playback, free camera, revision and selection intact.

| Work | Completion evidence | Progress |
|---|---|---|
| Baseline | Original reports, hashes, deployed UI, frozen build and measured failures | 2.2 recorded |
| Execution | Bound queued and dispatched calls and entire transactions, classify phase, abort, recycle and prove recovery | In development |
| Production | Shared resource estimates, revision-bound background jobs, page results, retain and redeliver completed outputs | Planned |
| Inspection | Bounded interference partitioning, explicit sampled coverage and resumable 1,241 + 184 replay, inspect a problem visually | Planned |
| Authoring | Nested masters, linked expansion and safe overrides, dependencies and small source patches, save/undo/reopen | Planned |
| Mechanics | Deterministic attachments, aim, IK, tethers, pulleys, winch, moving lines, diagnostic graph and Rigger | In development |
| Fabrication | Safe profiles, diagnostics, render normals, shared region shading, seeded materials, weathering, occlusion and Foundry | Planned |
| Photography | Isolated fixed-frame diagnostic sheets, sections, ghost context and issue comparison | Planned |
| Interchange | Sparse 78 s GLB and clip, batch and preserve identity, LOD, collision, semantic data, independent viewer and numeric parity | In development |
| Film and sound | Shot list, independent gate, streamed movie and stateful audio, eleven voices, friction, 1,872 decoded frames and sync | In development |
| Field Unit | Build and correct an original robot in Codex through the live public tools, export and reopen | Planned |
| Release | Integrated UI and benchmarks, old and new tests, films, notices, format migration, docs, critical review and local running preview | Pending |

## Run record

- Read repository guides and current implementation. No applicable repository-specific agent instructions found. Reviewed both field reports, visual plates, archived inputs, authoring batches and independent derivation. Copied and checked reference master, validation sets and original GLBs. The original SALVAGE thread had follow-up housekeeping in progress. Left it alone.
- Codex in-app browser, published application. Native discovery found 18 tools. Read-only overview showed restored R45, 3,996 nodes and 169 motions. Local frozen source uses saved R44. The character report directory contained the report alone.
- `npm run check`, `npm test` (257/257) and `npm run build` passed before edits. Standard Playwright cache lacked headless shell 1260. Installed Chrome with a fresh disposable context and FFmpeg on the isolated 2.2 loopback build is the comparison host. A sandbox listener was unreachable outside its container. Use the same host for browser and server.
- Reproduce the baseline with `STUDIO_URL` pointing to the **frozen** 2.2 production site (including the trailing slash), `BASELINE_22=1`, `LEVIATHAN` pointing to the matching private master and `node scripts/production/baseline.mjs`. For the candidate set a new `OUT` and omit `BASELINE_22`. Measures file-chooser to visible saved state, public tool round trips, editor frame callbacks and reads GPU info. Run with machine load recorded. A browser callback alone does not measure GPU completion.
