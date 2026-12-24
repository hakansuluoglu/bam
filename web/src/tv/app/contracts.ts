// The contracts of the television app: what a screen may rely on from the shell, the player and
// the UI kit. Types only. Implementations: the shell in this directory, the player in ../player
// (tv-player), the kit in ../ui (tv-core). A screen imports what it needs from '../../app' and
// '../../ui' and never from another screen.
import type { ReactNode } from 'react'
import type { TvPlayer } from '../player'

// --- navigation --------------------------------------------------------------------------

export type ScreenName = 'live' | 'player' | 'films' | 'series' | 'search' | 'settings' | 'setup'

/** The five screens of the header's nav row, in its order. */
export type BrowseScreen = 'live' | 'films' | 'series' | 'search' | 'settings'

/** What each screen can be opened with. Everything is optional: a screen opened bare picks its own start. */
export interface ScreenParams {
  live: { groupId?: string; channelId?: string }
  /** `switcher`: open with the quick switcher showing. */
  player: { switcher?: boolean }
  films: { groupId?: string; movieId?: number }
  /** `query`: the series was opened from Ara with this query; Geri on its page returns to those results. */
  series: { groupId?: string; seriesId?: number; season?: number; episodeId?: string; query?: string }
  search: { query?: string }
  settings: { section?: string }
  setup: Record<string, never>
}

export interface Route<N extends ScreenName = ScreenName> {
  name: N
  params: ScreenParams[N]
}

export interface Navigation {
  /** The screen that is showing. */
  current(): Route
  /**
   * Goes to a screen.
   *  - A browse screen (live, films, series, search, settings) replaces whatever was showing: there is
   *    one browse screen at a time and nothing above it.
   *  - `player` is put on top of the current screen; Geri returns to it.
   *  - `setup` replaces everything.
   */
  go<N extends ScreenName>(name: N, params?: ScreenParams[N]): void
  /** Leaves the screen on top (the player). false when there is nothing to go back to. */
  back(): boolean
  /**
   * Stores where the current screen is (its group, its focused item) in its own route, so the screen
   * gets it back as `params` when the viewer returns from the player. Does not re-render anything.
   */
  remember<N extends ScreenName>(name: N, params: ScreenParams[N]): void
  subscribe(listener: () => void): () => void
}

/** Every screen component gets its params; the component is re-created when the screen is entered. */
export interface ScreenProps<N extends ScreenName> {
  params: ScreenParams[N]
}

// --- keys ----------------------------------------------------------------------------------

export type TvKey =
  | 'up' | 'down' | 'left' | 'right'
  /** Tamam. With `longOk` it arrives on release; without, on press. */
  | 'ok'
  /** Tamam held for 600 ms. Only for handlers registered with `longOk`. */
  | 'okLong'
  /** Geri (461 on the television; Escape or Backspace in a desktop browser). */
  | 'back'
  | 'red' | 'green' | 'yellow' | 'blue'
  /** Channel up / down (keyCodes 33 / 34): optional accelerators, "five rows up / down". */
  | 'pageUp' | 'pageDown'
  /** 0 to 9: see `digit`. Optional: the owner's remote may not send them. */
  | 'digit'
  | 'play' | 'pause' | 'playPause' | 'stop' | 'rewind' | 'forward'

export interface TvKeyEvent {
  key: TvKey
  /** For `digit`: 0 to 9. */
  digit: number
  /**
   * 0 for the first press; 1, 2, 3... while the key is held. From the fourth repeat on, repeats are
   * delivered at most every 90 ms and must be drawn without a transition (DESIGN.md 5.4).
   */
  repeat: number
  /** The browser event, for the rare handler that needs it. */
  native: KeyboardEvent
}

/** Returns true when the key was used. false lets the next handler (and finally the shell) have it. */
export type KeyHandler = (event: TvKeyEvent) => boolean

export interface KeyOptions {
  /** This handler tells a short Tamam from a held one: `ok` then arrives on release, `okLong` after 600 ms. */
  longOk?: boolean
  /** false: the handler stays registered but is skipped (a closed overlay). Default true. */
  active?: boolean
}

// --- the shell ------------------------------------------------------------------------------

/** Where the remote's focus is: in the screen, or in the header's nav row (after Geri at the screen's root). */
export type ShellFocus = 'screen' | 'nav'

export interface ShellState {
  focus: ShellFocus
  /** The nav item the plate is on while `focus` is "nav". */
  navItem: BrowseScreen
  /** Pointer mode (Magic Remote or mouse moved); left on any arrow key. DESIGN.md 5.3. */
  pointer: boolean
  /** The remote has sent a digit in this session: digits may now be drawn (DESIGN.md 5.4). */
  digitsSeen: boolean
}

// --- the player -----------------------------------------------------------------------------

/** The television's player: the shared contract (and `serverBack` for the shell), implemented in ../player by tv-player. */
export type TvPlayerApi = TvPlayer

// --- the UI kit (../ui, DESIGN.md section 6) --------------------------------------------------

export type DrumKind =
  /** x 132, 72 pitch, 30 px rows, 5 above and 5 below the band. */
  | 'group'
  /** x 455 to 1067, 72 pitch, 34 px rows. */
  | 'channel'
  /** x 1128 to 1824 on the versions block, 56 pitch, 2 above and 5 below. */
  | 'version'
  /** As `group`; the film and series category list. */
  | 'category'
  /** The quick switcher's channel list: x 1424 to 1824, 5 above and 4 below. */
  | 'switcher'

export interface DrumRow {
  /** Stable id of the item (React key). */
  key: string
  label: string
  /** Right-aligned note in sis: "3 sürüm", "açık", the version Tamam opens. */
  note?: string
  /** A 16 px lamp before the row: this channel, or a channel of this group, is on air. */
  lamp?: boolean
  /** Glyph in the gutter of the group drum. */
  glyph?: 'star' | 'clock'
  /** Favourite number shown in the gutter once the remote has sent a digit. */
  digit?: number
  /** Version rows: resolution, codec, bitrate at their fixed columns. */
  figures?: [string, string, string]
  /** Version rows: one sentence in place of the figures ("Henüz ölçülmedi", "Şu an açılmıyor"). */
  figuresNote?: string
}

export interface DrumProps {
  kind: DrumKind
  /** Length of the whole list. */
  count: number
  /** The row at `index`; null while that part of the list is still loading (drawn as an empty row). */
  row: (index: number) => DrumRow | null
  /** The item on the band. */
  index: number
  /**
   * true while the plate sits on this drum: the drum then draws nothing on the band, the Plate does.
   * false: the item on the band is drawn as "selected" (bold fildisi text on the band).
   */
  plateHere: boolean
  /** Draw the next change of `index` without a transition (held key, wheel, pointer). */
  still?: boolean
  /**
   * Identity of the list (a group id, a channel id for its versions). When it changes the drum
   * shows the new list at `index` at once: a new list is not a turn and never slides.
   */
  listKey?: string
  /**
   * Pointer mode: the row under the pointer changed (mousemove with new coordinates only), null
   * when the pointer left the drum. While a row is pointed the drum draws the row plate on it and
   * every band plate hides (DESIGN.md 5.3): there is still exactly one plate.
   */
  onPoint?: (index: number | null) => void
  /** Pointer mode: a row was clicked (Tamam on that row). */
  onPick?: (index: number) => void
  /** Pointer mode: the wheel turned over this drum; `rows` is +3 or -3. Apply it with `still`. */
  onTurn?: (rows: number) => void
}

export type PlateKind =
  /** left 431, 660 wide: mark, name (ladder from 62), sub-line, counter. */
  | 'channel'
  /** left 108, 312 wide: name 38 / 800, no mark. Groups and categories. */
  | 'group'
  /** left 1104, 652 wide: label 50 / 800, figures under it. */
  | 'version'
  /** left 1432, 392 wide: star glyph and "Favorilere ekle" / "Favorilerden çıkar". */
  | 'star'
  /** left 1288, 536 wide: the quick switcher's plate. */
  | 'switcher'
  /** left 431, 1393 wide: the search field. */
  | 'search'

export interface PlateProps {
  kind: PlateKind
  /** The name, label or text on the plate. */
  name: string
  /** `channel` and `switcher`: the channel whose mark is drawn. */
  mark?: { name: string; logo?: string }
  /** Sub-line text (a programme title, the provider's remark). Ignored while `onAir` is set. */
  sub?: string
  /** This is the channel (or version) that is on air: lamp socket and "Açık". */
  onAir?: boolean
  /** Right-aligned at the bottom: "2 / 12", or in the switcher the version Tamam opens. */
  counter?: string
  /** `version`: resolution, codec, bitrate. */
  figures?: [string, string, string]
  /** `version`: one sentence in place of the figures. */
  figuresNote?: string
  /** `star`: whether the channel is a favourite now (chooses glyph and text). */
  starred?: boolean
  /** false hides the plate with a 100 ms fade (two pre-sized plates cross-fade when the column changes). Default true. */
  shown?: boolean
  /** Change this number to play the press ("bam"): scale 1, .97, 1 in 90 ms. */
  pressed?: number
  /**
   * Draw the next change of content without the 100 ms cross-fade (held key, wheel, pointer).
   * The plate's content cross-fades when its name changes; the slab itself never moves.
   */
  still?: boolean
  /** Pointer mode: the plate was clicked (Tamam on its item). */
  onClick?: () => void
}

export interface BandProps {
  /** Default 0. */
  left?: number
  /** Default 1920. */
  width?: number
  children?: ReactNode
}

export interface HeaderProps {
  /** The nav item shown as selected (bar under it); null on screens outside the nav row. */
  current: BrowseScreen | null
  /** The nav item the plate is on, while focus is in the nav row; null otherwise. */
  focused: BrowseScreen | null
}

export type KeyCapName = 'Tamam' | 'Geri' | 'Sol' | 'Sağ' | 'Yukarı' | 'Aşağı' | 'Uzun bas'

export interface KeyCapProps {
  children: KeyCapName
}

export interface Hint {
  cap: KeyCapName
  /** What the key does on the focused element: "aç", "favorilere ekle". */
  text: string
}

export interface HintRowProps {
  /** At most three. */
  hints: Hint[]
  left: number
  top: number
}

export interface ChannelMarkProps {
  /** The channel name as received; the mark derives its two lines from it. */
  name: string
  /** "/img?..." from the API; drawn inside the block when it loads, replacing the two lines. */
  logo?: string
  /** 112 on the plate, 96 in the banner and the picture-window card. */
  size: 112 | 96
  /** Block colour: murekkep on the plate and the card, bant in the banner. */
  tone: 'murekkep' | 'bant'
}

export interface LampProps {
  /** 16: bare disc (header chip, drum rows). 30: murekkep socket with a 16 px disc (on the plate). */
  size: 16 | 30
}

export interface ToastOptions {
  /** A 16 px lamp before the text: the message is about what is on air. */
  lamp?: boolean
}

export interface ToastHostProps {
  /** Browse screens: left 455, top 954. Player: left 96, top 54. */
  place: 'browse' | 'player'
}
