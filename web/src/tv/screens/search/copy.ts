// What the television's search screen says (DESIGN.md section 9; the phone's search sentences where
// the two screens say the same thing).
export const searchCopy = {
  placeholder: 'Kanal, film ya da dizi ara',
  sections: { channel: 'Kanallar', movie: 'Filmler', series: 'Diziler' } as const,
  results: (n: number) => `${n} sonuç`,
  /** The query, as it reads in the row above a result on the band. */
  quoted: (q: string) => `“${q}”`,
  /** Under the band while fewer than two letters are typed. */
  help: ['Birkaç harf yeter; sonuçlar sen yazarken aşağıda belirir.', 'Türkçe harf gerekmez, sürüm de yazılabilir: “bein spor 1 raw”.'],
  noResults: (q: string) => `“${q}” için sonuç yok`,
  noResultsHint: 'Daha kısa ya da başka bir yazımla dene.',
  retryLater: 'Yazmaya devam edince yeniden denenir.',
  resumeAt: (at: string) => `Kaldığın yer ${at}`,
  unreachableBody: 'Bağlantı gelince arama kendiliğinden döner.',
  // Hints: what the key does on the focused element.
  type: 'yaz',
  results_: 'sonuçlar',
  closeKeyboard: 'klavyeyi kapat',
  open: 'aç',
  watch: 'izle',
  episodes: 'bölümler',
  backToField: 'arama',
  retry: 'yeniden dene',
}
