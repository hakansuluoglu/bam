// Settings. Two kinds: the household's (kept by the server, the same on every screen) and this
// screen's own (kept in this browser).
import { api } from './api'
import { readStored, writeStored } from './device'
import { createStore, type Store } from './store'
import type { ServerSettings } from './types'

/** Household settings: read them from `api.status().settings`; change them here. */
export function saveServerSettings(patch: Partial<ServerSettings>): Promise<ServerSettings> {
  return api.saveSettings(patch).then((r) => r.settings)
}

/** What this one screen remembers. Add a key here (with its default) when a screen needs one. */
export interface LocalSettings {
  /** Television: which playback engine to use. "auto" follows the research order (native first). */
  engine: 'auto' | 'native' | 'mse'
  /** Television: show the live picture in the picture window instead of the card (DESIGN.md 6.6). Off until tested on the set. */
  pictureWindow: boolean
}

const DEFAULTS: LocalSettings = { engine: 'auto', pictureWindow: false }
const KEY = 'bam.settings'

function load(): LocalSettings {
  const out: LocalSettings = Object.assign({}, DEFAULTS)
  try {
    const saved = JSON.parse(readStored(KEY) || '{}') as Partial<LocalSettings>
    if (saved.engine === 'native' || saved.engine === 'mse' || saved.engine === 'auto') out.engine = saved.engine
    if (typeof saved.pictureWindow === 'boolean') out.pictureWindow = saved.pictureWindow
  } catch {
    // Unreadable settings count as none.
  }
  return out
}

export const localSettings: Store<LocalSettings> = createStore(load())

/** Changes this screen's own settings and keeps them for the next start. */
export function saveLocalSettings(patch: Partial<LocalSettings>): void {
  localSettings.patch(patch)
  writeStored(KEY, JSON.stringify(localSettings.get()))
}
