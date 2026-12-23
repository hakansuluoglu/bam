// The player screen's own sentences, in the voice of DESIGN.md section 9. Shared ones are in
// web/src/shared/copy.ts.
export const playerCopy = {
  versions: 'sürümler',
  open: 'aç',
  close: 'kapat',
  channels: 'kanallar',
  continueHere: 'burada devam et',
  /** The taken state's one action names what Tamam opens again here: "TRT 1 ile burada devam et". */
  continueHereWith: (name: string) => `${name} ile burada devam et`,
  /** The taken state when nothing tells which screen has the stream now. */
  takenSomewhere: 'Yayın başka ekrana geçti',
  rewind: 'geri sar',
  forward: 'ileri sar',
  pause: 'duraklat',
  resume: 'devam et',
  paused: 'Duraklatıldı',
  favoritesEmpty: 'Henüz favori yok. Bir kanalın üstünde Tamam\'a uzun bas.',
  recentEmpty: 'Henüz bir şey izlenmedi.',
  groupEmpty: 'Bu grupta kanal yok.',
  details: (engine: string, reloads: number) => (reloads > 0 ? `${engine}, ${reloads} kez yeniden bağlandı` : engine),
}
