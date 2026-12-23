# Unattended sessions

An unattended session lets a connected agent model several assets while you are away. You start it once in the editor. Without a session, the usual rules apply: you collect each file, and the agent cannot import from a URL.

## Start a session

1. Open Studio in a desktop browser that can save to a folder, such as Chrome or Edge.
2. Select **File and projects → Unattended session…**.
3. Choose an output folder. The browser asks for permission to change files there. Use a folder for this work only.
4. List the sites that the agent can import from, one per line. Leave the list empty to prevent imports.
5. Select **Start session**. **Stop session** stays in the toolbar while the session is active.

Keep the tab open. A reload ends the session, because the folder permission and the site list stay in memory. **Stop session**, **Disable tools** and a loss of folder access also end it. Stopping cancels a download or save in progress. Files that are already saved stay in the folder.

## A hidden plugin window

The [Claude plugin](../plugin/README.md) can run Studio in a hidden window, for example in a cloud container. Nobody can choose a folder there, so the plugin starts the session itself. `status` then gives `startedBy: "host"`.

- The plugin always uses its own folder, `~/.kinetic-studio/output`. The agent cannot choose another one.
- The list of import sites is empty, so `asset_import` with `action: "url"` is refused.
- The rules for names and existing files below apply. The plugin checks them again outside the page.
- The session continues after a reload. Studio writes the log only when there is something to record.

In a visible window, only you can start a session.

## What the agent can do

| Step           | Call                                                                               | Rules                                                                                                                               |
| -------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Check          | `project_session` with `action: "status"`                                          | Gives the folder name, sites, counts and recent entries.                                                                            |
| Save a file    | `project_export` with `action: "save"`, `format`, `options` and an optional `name` | Exports the current revision as `glb`, `animated`, `game` or `project`, then writes the file. The bytes do not go through the chat. |
| Import a file  | `asset_import` with `action: "url"`, `url`, `media` and `source`                   | Accepts GLB, PNG, JPEG, WebP, WAV and MP3 from a listed site. The usual [size and content checks](assets.md#limits) apply.          |
| Start the next | `project_session` with `action: "next"`, `name` and the current stamp              | Saves a local checkpoint, opens an empty project and releases the results of this session for the previous project.                 |

Every call that changes something needs the current `projectId` and `revision`. Each response supplies the next stamp.

```text
project_export  {"projectId":"…","revision":12,"action":"estimate","format":"game","options":{"profile":"bundle"}}
project_export  {"projectId":"…","revision":12,"action":"save","format":"game","options":{"profile":"bundle"},"name":"barrel"}
project_export  {"projectId":"…","revision":12,"action":"save","format":"project","name":"barrel"}
project_session {"projectId":"…","revision":12,"action":"next","name":"Crate"}
```

- **A long export continues.** One save call waits for up to 25 seconds. If the response has `saved: false`, the job still runs. Call `save` again with its `jobId` and the same name.
- **To inspect before you save,** use `start`, `status` and `result`, then `save` with the `jobId`.
- **Named actions need a selection.** Without `actionIds`, a game export has one take. The estimate and the save response list the actions that are missing.
- **An existing file is never replaced.** If a file has the same name, Studio adds a number, such as `barrel 2.glb`. If the agent repeats a save after a lost response, Studio returns the first result and writes nothing.
- **A name is only a name.** Studio refuses folders and reserved names, and it keeps the correct file type.
- `next` fails while a job is active or a finished file from this session is not saved. Save the file, or release its job.
- `review` and `choose` are refused, because nobody is present to close the dialog.

## Imports

Studio contacts only the exact sites on the list, over HTTPS, with no cookies or referrer. It refuses redirects, so use the final address of the file. The site must also permit downloads from a browser (CORS). Many sites do not. For those, save the files yourself and import them in the editor.

`source` holds `license` (`CC0-1.0`, `CC-BY-4.0` or `unknown`), `evidence`, `creator`, `title` and `attribution`. A named licence needs an evidence page. CC BY 4.0 also needs a creator and attribution. An imported model with an unknown licence blocks GLB and game exports.

The built-in walnut texture is GPL-3.0-or-later. The material library and the agent guide show this before use. For wood without a packaged image, use the oak finish.

**The agent declares the licence. Studio cannot verify it.** Check the log and the evidence pages before you publish the assets.

## The log

Studio writes `kinetic-session-<time>.json` in the output folder and updates it after each step. It lists each save, import and new project with its time. Files have a size and SHA-256. An import also has the address and the declared licence. Studio removes query strings from addresses, because they can hold access tokens. The dialog shows the same entries.

## Host approvals

A browser host can ask for its own approval before each tool call. Studio cannot see or change that setting. For an unattended run, the host must permit the Studio tools on this site without a prompt.
