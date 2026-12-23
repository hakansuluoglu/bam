// What the film and series screens say (DESIGN.md section 9, "TV films"; new lines in its voice).
// Sentences more than one screen says are in web/src/shared/copy.ts.
import { decimal, runningTime } from '../../../shared/format'

export const libraryCopy = {
  // The pinned categories, before the server's own groups.
  continue: 'Kaldığın yerden',
  list: 'Listem',
  added: 'Yeni eklenenler',

  // Hints: what the key does on the focused element.
  watch: 'izle',
  resume: 'devam et',
  addToList: 'listeme ekle',
  removeFromList: 'listemden çıkar',
  films: 'filmler',
  series: 'diziler',
  /** Geri on a series page opened from Ara. */
  search: 'arama',
  episodes: 'bölümler',
  toSeasons: 'sezonlar',
  watchNow: 'şimdi izle',
  cancel: 'vazgeç',

  // A sentence on the band where the posters would be.
  loading: 'Yükleniyor',
  empty: (kind: 'movie' | 'series') => (kind === 'movie' ? 'Bu listede film yok.' : 'Bu listede dizi yok.'),
  listEmpty: (kind: 'movie' | 'series') =>
    kind === 'movie' ? 'Listem boş. Bir filmin üstünde Tamam\'a uzun bas.' : 'Listem boş. Bir dizinin üstünde Tamam\'a uzun bas.',
  continueEmpty: (kind: 'movie' | 'series') => (kind === 'movie' ? 'Yarım kalan film yok.' : 'Yarım kalan dizi yok.'),

  // Facts.
  rating: (value: number) => `${decimal(value)} puan`,
  left: (seconds: number) => `${runningTime(seconds) || '1 dk'} kaldı`,
  seasons: (n: number) => `${n} sezon`,
  season: (n: number) => `${n}. sezon`,
  episodeCount: (n: number) => `${n} bölüm`,

  // The series page.
  episodeFallback: (n: number) => `${n}. bölüm`,
  episodeTitle: (n: number, title: string) => `${n}. ${title}`,
  /** A row's progress mark and its length side by side; an em space keeps them apart as the facts are. */
  markAndLength: (mark: string, length: string) => `${mark}\u2003${length}`,
  episodeMark: (n: number) => `Bölüm ${n}`,
  watched: 'İzlendi',
  episodesLoading: 'Bölümler yükleniyor',
  noEpisodes: 'Bu dizinin bölümü yok.',
  startsIn: (s: number) => `${s} sn sonra başlıyor`,
}
