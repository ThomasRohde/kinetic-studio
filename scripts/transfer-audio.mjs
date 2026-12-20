// The operator grants a local adapter access to one file and one site tab.
// Only the bounded transfer crosses the site-tool boundary.
import { transferAsset } from './transfer-image.mjs'

export const transferAudio = (options) => transferAsset(options, 'audio')
