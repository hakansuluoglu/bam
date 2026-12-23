// What the television's setup screen says. The voice follows DESIGN.md section 9 ("Setup"): plain,
// calm, one thing to do. The link itself is entered on a phone or a computer, never here.
// Body texts are lists of lines: each sentence gets its own line, so none breaks into a lone word.
export const setupCopy = {
  head: 'Kanal listesini telefondan ekle',
  /** Opened from Ayarlar, when a list is already there. */
  headChange: 'Kanal listesini değiştir',
  lead: 'Sağdaki kodu telefonun kamerasıyla okut ya da bu adresi tarayıcıya yaz.',
  body: ['Açılan sayfaya kanal listenin bağlantısını yapıştır.', 'Kanallar hazır olunca Canlı ekranı kendiliğinden açılır.'],
  bodyChange: ['Açılan sayfaya yeni bağlantıyı yapıştır.', 'Yeni kanallar hazır olunca Canlı ekranı kendiliğinden açılır.'],
  note: 'Bağlantı yalnızca evdeki sunucuda saklanır; kullanıcı adı ve parola hiçbir ekranda görünmez.',

  syncHead: 'Bağlantı alındı',
  syncLine: 'Kanallar indiriliyor',
  syncBody: ['Kanallar, filmler ve diziler evdeki sunucuya iniyor.', 'Bir dakikadan kısa sürer; bitince Canlı ekranı kendiliğinden açılır.'],
  elapsed: (s: number) => `${s} sn`,

  unreachableBody: ['Evdeki sunucu kapalı ya da ağa bağlı değil.', 'Birkaç saniyede bir kendiliğinden yeniden deneniyor.'],
  retry: 'yeniden dene',
  backToSettings: 'ayarlar',
  /**
   * A download that failed before this screen was opened. The server's own text is not shown: it is
   * not written for the household, and the phone page that sent the link already gave the reason.
   */
  lastError: 'Son deneme olmadı. Bağlantıyı telefonda yeniden gir.',
}
