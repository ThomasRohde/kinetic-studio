// SPDX-License-Identifier: GPL-3.0-or-later
// Studio keeps projects in the browser profile. The profile lives in the home
// folder, not in the plugin's data folder, because Claude deletes the latter
// when the plugin is uninstalled.
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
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

/** Remove a dead session's lock. Only one session at a time can do this, so that
 * it cannot remove the lock of a session that was faster. */
function reclaim(lock) {
  const guard = lock + '.reclaim'
  try {
    mkdirSync(guard)
  } catch (error) {
    // Windows reports the last two while another session removes the folder.
    if (!['EEXIST', 'EPERM', 'EBUSY'].includes(error.code)) throw error
    // Another session takes this profile now, or stopped at this exact point.
    if (Date.now() - (statSync(guard, { throwIfNoEntry: false })?.mtimeMs ?? Infinity) > 10_000)
      rmSync(guard, { recursive: true, force: true })
    return false
  }
  try {
    // If the lock is already gone, a faster session can create its own now.
    if (existsSync(lock)) {
      if (held(lock)) return false
      rmSync(lock, { force: true })
    }
    return true
  } finally {
    rmSync(guard, { recursive: true, force: true })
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
        if (held(lock) || !reclaim(lock)) break
      }
    }
  }
  throw Error('Eight Studio windows are already open. Close one of the other Claude sessions.')
}
