# Proposed Ternlet handoff for a generated image

**Status** · Optional host proposal. Kinetic Studio 2.0 works without it. No change to Ternlet is part of this release.

## What exists today

The Windows 1.22.1 bridge can discover the studio's `asset_import` tool and transport bounded chunks supplied by an authorized external client. The [Node adapter](../scripts/transfer-image.mjs) and [host journey](../tests/host/phase2.mjs) exercised that route with the bundled 2,668,520-byte PNG. A file-capable client performed the reads and encoding. The model received no image strings.

The installed app also has private chat attachments and generated-file receipts. The reviewed 1.22.1 source (local `mcpbrowser` checkout at `c6aa4ee`, `docs/agent-files.md` and `docs/agent-file-security.md`) distinguishes attachment snapshots, user-granted workspaces, generated artifacts and files opened for viewing. Those chat grants are private. The public native bridge inventory did not expose a way to send a generated receipt to a page. An outbound MCP image block from `scene_capture` does not supply that capability.

## One proposed host command

Expose `deliver_generated_image` to **the originating chat only**. Implement it as a native, user-mediated action against a captured top-level document. It has no path, URL, script, arbitrary tool, selector or user-supplied argument template.

```json
{
  "artifactReceipt": "opaque-current-chat-output",
  "tabId": "active-tab",
  "documentId": "document-epoch",
  "origin": "https://thomasrohde.github.io",
  "path": "/kinetic-studio/",
  "projectId": "from-scene-inspect",
  "revision": 8
}
```

1. Resolve a still-current immutable output of this conversation in the host's private artifact store. Check file identity and recorded version at the time of capture. Reject stale, revoked, cross-chat, unavailable, linked or unapproved files. Snapshot bytes once. Verify PNG, JPEG or WebP, actual byte count (1 byte to 8 MiB), decoded dimensions (at most 4,096 per side), digest and type. Strip local directory components. Never silently alter the original.
2. Require the exact active secure document, site-tool permission, origin, path, tab identity and document epoch. Restrict the initial implementation to this registered integration. GitHub Pages repository paths share an origin. Seeing a tool called `asset_import` on a different document grants nothing. Read the site inventory and compare the project stamp.
3. Present a native sheet with a thumbnail, basename, format, size, destination hostname and path, project title and a warning that original metadata travels too. Offer **Send once** or **Cancel**. State explicitly that a copy becomes visible to that site and can persist after the chat grant ends. Do not rely on the page to render consent.
4. Bind the grant to the selected bytes and document. Call only the fixed site protocol `asset_import` → `begin`, ordered `append` and `finish` with that exact project stamp. Clamp the host send size to 49,152 raw bytes per call and check every offset. Keep all intermediate data in the host transport, outside model context, transcript, diagnostics and tool-history argument previews. Show byte progress and cancellation in the native sheet.
5. Before each call verify tab, document, active origin/path and grant. Abort on navigation, focus change, permission loss, expiry, project conflict, size mismatch, unsupported shape or user cancellation. If it is still the identical authorized document, cancel an unfinished transfer. Otherwise allow its transient buffer to expire. Never redirect a grant to a new tab or project. An ambiguous timeout after finish must prompt a read-only digest check before retry.
6. Compare the returned size and digest to the snapshot. Report a minimal receipt. Leave subsequent edits to an ordinary `material_apply` call after checking the original selection and the new revision. Do not release private handles, local paths or bytes in the result. A reported digest cannot prove that a website discarded or stored a file.

```json
{
  "ok": true,
  "projectId": "inspected-project",
  "revision": 9,
  "assetId": "registered-image",
  "size": 2668520,
  "hash": "080b6dcee6b1571bcc7cf4bae40eb40f0a22556af2077367331ef9865dd8b820",
  "reused": false
}
```

Suggested errors are `denied`, `stale_receipt`, `wrong_document`, `stale_project`, `unsupported_image`, `budget`, `cancelled`, `ambiguous_commit` and `digest_mismatch`. There is no implicit retry, persistent allowlist or automatic replacement of existing images.

## Acceptance checks

Check denial before any bytes cross the boundary, permission loss midstream, another repository on the same origin, tab reuse, modified outputs, MIME spoofing, a forged path instead of a receipt, stale project revisions, same-file deduplication and another selection during delivery. An attempted material change against the old selection must fail. Confirm the original hash in a fresh-profile package import. Inspect logs and model traces for paths and payloads.

Until such a feature exists, save a copy of the output and use **M → Images → Import images**, or drag the image onto the studio. A directly authorized external client can use the adapter. The built-in walnut preset needs neither a client filesystem nor a new grant.
