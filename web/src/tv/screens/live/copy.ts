// What the live screen says (DESIGN.md section 9, "TV live"). Sentences more than one screen says
// are in web/src/shared/copy.ts.
export const liveCopy = {
  favorites: 'Favoriler',
  recent: 'Son izlenenler',
  abroad: 'Yurt dışı',
  /** Only behind the `?group=all` switch. */
  all: 'Tüm kanallar',
  favoritesEmpty: 'Henüz favori yok. Bir kanalın üstünde Tamam\'a uzun bas.',
  recentEmpty: 'Henüz bir şey izlenmedi.',
  groupEmpty: 'Bu grupta kanal yok.',
  countries: (n: number) => `${n} ülke`,
  starAdd: 'Favorilere ekle',
  starRemove: 'Favorilerden çıkar',
  starLabelOff: 'Favorilerde değil',
  starLabelOn: 'Favorilerde',
  // Hints: what the key does on the focused element.
  open: 'aç',
  addFavorite: 'favorilere ekle',
  removeFavorite: 'favorilerden çıkar',
  versions: 'sürümler',
  channels: 'kanallar',
  countriesHint: 'ülkeler',
  groups: 'gruplar',
  onAirNote: 'açık',
}
