// SPDX-License-Identifier: GPL-3.0-or-later
// Studio keeps projects in the browser profile. The profile lives in the home
// folder, not in the plugin's data folder, because Claude deletes the latter
// when the plugin is uninstalled.
import { mkdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'

export const home = (env = process.env) => env.KINETIC_HOME || path.join(homedir(), '.kinetic-studio')

function alive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}

// A crashed session leaves its lock behind, and the system can give its process
// number to another program. A live session therefore also touches its lock.
const beat = 30_000
function held(lock) {
  try {
    const owner = Number(readFileSync(lock, 'utf8'))
    return owner !== process.pid && alive(owner) && Date.now() - statSync(lock).mtimeMs < beat * 4
  } catch {
    return false
  }
}

/** Two browsers cannot share a profile. A second Claude session gets its own. */
export function claimProfile(root) {
  for (let slot = 1; slot <= 8; slot++) {
    const folder = path.join(root, slot === 1 ? 'profile' : 'profile-' + slot)
    const lock = folder + '.lock'
    mkdirSync(folder, { recursive: true })
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        writeFileSync(lock, String(process.pid), { flag: 'wx' })
        const timer = setInterval(() => {
          try {
            utimesSync(lock, new Date(), new Date())
          } catch {
            // The lock is gone. The browser still guards its own profile.
          }
        }, beat).unref()
        let released = false
        const release = () => {
          // Another session can own the lock after the first release.
          if (released) return
          released = true
          clearInterval(timer)
          rmSync(lock, { force: true })
        }
        return { folder, slot, release }
      } catch (error) {
        if (error.code !== 'EEXIST') throw error
        if (held(lock)) break
        rmSync(lock, { force: true })
      }
    }
  }
  throw Error('Eight Studio windows are already open. Close one of the other Claude sessions.')
}
