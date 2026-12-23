// The playlist link field keeps the real link in memory and shows the account parts as bullets
// (DESIGN.md 6.12). The visible text and the real link differ, so an edit to the visible text has
// to be carried over to the real one. The visible parts before the first bullet and after the last
// one are the real link itself, so an edit there maps exactly; so does typing on or deleting at the
// very end. An edit that touches the bullets cannot be mapped (they stand for text nobody sees), so
// it starts a new link with whatever was typed. So does an edit elsewhere that would bring a hidden
// part into view (the word "username" changed, a "/" added before the account parts).
import { DOTS, maskPlaylistLink, playlistLinkIn } from '../../../shared/format'

/** What the field shows for a real link. */
export function shownLink(real: string): string {
  return maskPlaylistLink(real)
}

/**
 * What the field keeps of a text that reached it by any way (a paste, the Yapıştır button, a
 * keyboard suggestion, a drop): a text of several words that holds a link, such as a provider's
 * whole message, or a link glued to its label ("M3U:http://…"), is reduced to that link. A link,
 * and a word with no link in it, stay exactly as they are: typing passes here too.
 */
export function linkOf(text: string): string {
  if (!/\s/.test(text.trim()) && (/^\s*[a-z][a-z0-9+.-]*:\/\//i.test(text) || !/https?:\/\//i.test(text))) return text
  return playlistLinkIn(text) ?? text
}

/** The texts the bullets of `shown` (maskPlaylistLink of `real`) stand for. */
function hiddenIn(real: string, shown: string): string[] {
  const visible = shown.split(DOTS)
  const hidden: string[] = []
  let at = visible[0].length
  for (let i = 1; i < visible.length; i += 1) {
    const end = i === visible.length - 1 ? real.length - visible[i].length : real.indexOf(visible[i], at)
    if (end < at) break
    hidden.push(real.slice(at, end))
    at = end + visible[i].length
  }
  return hidden
}

function occurrences(text: string, part: string): number {
  let n = 0
  for (let i = text.indexOf(part); i >= 0; i = text.indexOf(part, i + part.length)) n += 1
  return n
}

/** Whether `next` would show on screen a text that the bullets hide in `real`. */
function revealsHidden(real: string, next: string): boolean {
  const before = maskPlaylistLink(real)
  const after = maskPlaylistLink(next)
  return hiddenIn(real, before).some((part) => part.length > 1 && occurrences(after, part) > occurrences(before, part))
}

/** How many characters `a` and `b` share at the start. */
function sharedStart(a: string, b: string): number {
  let n = 0
  while (n < a.length && n < b.length && a.charAt(n) === b.charAt(n)) n += 1
  return n
}

/** How many characters `a` and `b` share at the end, at most `limit`. */
function sharedEnd(a: string, b: string, limit: number): number {
  let n = 0
  while (n < limit && a.charAt(a.length - 1 - n) === b.charAt(b.length - 1 - n)) n += 1
  return n
}

/** The real link after a paste of `text` over the visible range [start, end). */
export function pasteInto(real: string, text: string, start: number, end: number): string {
  // A whole link pasted anywhere replaces what is there: nobody means to put a link inside another,
  // and on a phone the caret often sits at the end of the old one. So does a message holding one.
  const link = linkOf(text)
  if (link !== text) return link
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return text
  return spliceInto(real, start, end, text)
}

/**
 * The real link after the visible text changed to `after` by typing. `start` and `end` are the
 * visible selection just before the edit.
 */
export function typeInto(real: string, after: string, start: number, end: number): string {
  const before = maskPlaylistLink(real)
  if (before === real) return after
  const kept = before.length - end
  const selectionFits =
    start < end &&
    end <= before.length &&
    after.length >= start + kept &&
    after.slice(0, start) === before.slice(0, start) &&
    after.slice(after.length - kept) === before.slice(end)
  if (selectionFits) return spliceInto(real, start, end, after.slice(start, after.length - kept))
  // No selection was replaced: the edit is where the old and new text stop agreeing.
  const from = sharedStart(before, after)
  const tail = sharedEnd(before, after, Math.min(before.length, after.length) - from)
  const to = before.length - tail
  const inserted = after.slice(from, after.length - tail)
  // Backspace at the very end of a link that ends in a hidden part takes that part's last character.
  if (inserted === '' && start === end && end === before.length && to === before.length) {
    return real.slice(0, Math.max(0, real.length - (to - from)))
  }
  return spliceInto(real, from, to, inserted)
}

/** Replaces the visible range [from, to) with `inserted` in the real link, where that can be mapped. */
function spliceInto(real: string, from: number, to: number, inserted: string): string {
  const before = maskPlaylistLink(real)
  if (before === real) return before.slice(0, from) + inserted + before.slice(to)
  const head = sharedStart(before, real)
  const foot = sharedEnd(before, real, Math.min(before.length, real.length) - head)
  let next: string
  if (to <= head) next = real.slice(0, from) + inserted + real.slice(to)
  else if (from >= before.length - foot) {
    const fromEnd = before.length - from
    const toEnd = before.length - to
    next = real.slice(0, real.length - fromEnd) + inserted + real.slice(real.length - toEnd)
  } else return inserted
  // Typing on at the very end is how a link is typed in, and never undone.
  return from === before.length || !revealsHidden(real, next) ? next : inserted
}
