// The settings screen's sentences. Values and labels are short enough to share one line of the
// plate; the explanations on the band are at most two lines of about fifty characters.
import { count } from '../../../shared/format'

const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık']

const two = (n: number) => (n < 10 ? `0${n}` : String(n))

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

/** "12 Ocak 2027" */
export function longDate(ms: number): string {
  const d = new Date(ms)
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`
}

/** "Bugün 14:32", "Dün 09:10", "21 Aralık 14:32", a past year written out. */
export function whenText(ms: number, now: number = Date.now()): string {
  const d = new Date(ms)
  const today = new Date(now)
  const time = `${two(d.getHours())}:${two(d.getMinutes())}`
  if (sameDay(d, today)) return `Bugün ${time}`
  if (sameDay(d, new Date(now - 86400000))) return `Dün ${time}`
  if (d.getFullYear() === today.getFullYear()) return `${d.getDate()} ${MONTHS[d.getMonth()]} ${time}`
  return longDate(ms)
}

/**
 * The server's reason for a failed refresh, when it is one of its Turkish sentences. Anything else
 * (an English message, or text with address or account parts in it) becomes a fixed sentence: the
 * link, the user name and the password never reach the screen.
 */
export function refreshReason(text: string): string {
  const turkishSentence = /[çğıöşüÇĞİÖŞÜ]/.test(text)
  const addressLike = /:\/\/|[@=&?/\\]|user|pass/i.test(text)
  return turkishSentence && !addressLike ? text : settingsCopy.refreshFailed
}

export const settingsCopy = {
  sections: {
    play: 'Oynatma',
    tv: 'Bu televizyon',
    list: 'Kanal listesi',
    account: 'Hesap',
    support: 'Destek',
    details: 'Ayrıntılar',
  },

  cushion: 'Tampon',
  seconds: (n: number) => `${n} sn`,
  cushionExplain: ['Canlı yayın bu kadar saniye geriden başlar.', 'Artırırsan takılma azalır, gecikme artar.'],
  cushionSub: 'Evdeki bütün ekranlarda geçerli',

  adult: 'Yetişkin grubu',
  adultHidden: 'Gizli',
  adultShown: 'Görünür',
  adultExplain: ['Görünür olunca Canlı ekranda grupların sonunda,', '“Yetişkin” adıyla durur.'],
  adultSub: 'Evdeki bütün ekranlarda geçerli',

  // Named by whose player opens the channels, never by the library behind it.
  engine: 'Oynatıcı',
  engines: { auto: 'Otomatik', native: 'Televizyonun', mse: 'Bam’ın' },
  engineExplain: {
    auto: ['Önce televizyonun kendi oynatıcısı denenir,', 'açamazsa Bam’ın oynatıcısı devreye girer.'],
    native: ['Yayınları hep televizyonun kendi oynatıcısı açar.', 'Bir sonraki açılışta geçerli olur.'],
    mse: ['Yayınları hep Bam’ın oynatıcısı açar.', 'Bir sonraki açılışta geçerli olur.'],
  },
  /** The address of this start chose the player (`?engine=`). */
  engineForced: { native: 'Bu açılışta televizyonun oynatıcısı seçili', mse: 'Bu açılışta Bam’ın oynatıcısı seçili' },
  tvSub: 'Yalnızca bu televizyonda geçerli',

  // The webOS 26 transport of the television's own player, named by what it fixes.
  transport: 'Kesinti önleme',
  transports: { uri: 'Kapalı', plex: 'Açık' },
  transportExplain: ['Televizyonun oynatıcısı kanalları bir dakika içinde', 'kesiyorsa aç. Bir sonraki açılışta geçerli olur.'],

  picture: 'Canlı ekranda görüntü',
  pictures: { card: 'Kart', window: 'Pencere' },
  pictureExplain: ['Kart açık kanalın adını gösterir, pencere görüntüyü.', 'Pencere bu televizyonda henüz denenmedi.'],

  refresh: 'Yenile',
  refreshing: 'Yenileniyor',
  neverSynced: 'Henüz yenilenmedi',
  catalogCounts: (channels: number, movies: number, series: number) =>
    `${count(channels)} kanal, ${count(movies)} film, ${count(series)} dizi`,
  elapsed: (s: number) => `Kanallar indiriliyor, ${s} sn`,
  refreshFailed: 'Son yenileme yapılamadı',
  refreshExplain: ['Liste günde iki kez kendiliğinden yenilenir.', 'Sağlayıcı kanal eklediyse şimdi yenileyebilirsin.'],
  /** DESIGN.md section 9, setup "Done". */
  done: (channels: number, movies: number, series: number) =>
    `Hazır. ${count(channels)} kanal, ${count(movies)} film, ${count(series)} dizi.`,

  link: 'Bağlantıyı değiştir',
  linkSub: 'Bağlantı yalnızca evdeki sunucuda saklanır',
  linkExplain: ['Yeni bağlantıyı telefondan girersin;', 'kurulum ekranı adresi ve kodu gösterir.'],

  accountState: 'Durum',
  accountStates: {
    active: 'Etkin',
    expired: 'Süresi dolmuş',
    banned: 'Engellenmiş',
    disabled: 'Kapatılmış',
    trial: 'Deneme',
  } as Record<string, string>,
  expiry: 'Bitiş',
  expiryNever: 'Süresiz',
  daysLeft: (n: number) => (n > 0 ? `${n} gün kaldı` : 'Süresi doldu'),
  limit: 'Bağlantı sınırı',
  screens: (n: number) => `${n} ekran`,
  limitExplain: (n: number) =>
    n > 1
      ? ['Sağlayıcı aynı anda bu kadar yayına izin verir.', 'Fazlası açılınca biri kapanır.']
      : ['Sağlayıcı aynı anda tek yayına izin verir.', 'Bam bu tek bağlantıyı ekranlar arasında devreder.'],

  server: 'Sunucu',
  serverHome: (address: string) => `Evdeki adresi ${address}`,
  app: 'Uygulama',
  // The facts only support asks for sit one level down, behind Tamam on "Ayrıntılar".
  details: 'Ayrıntılar',
  detailsExplain: ['Yardım istediğin kişi sorarsa', 'televizyonun ve oynatıcının bilgileri burada.'],
  shell: 'LG uygulaması',
  shellNone: 'Yok',
  shellBrowser: 'Tarayıcıdan açıldı',
  shellApp: 'Kurulu',
  shellNewer: (version: string) => `Yeniden kurulunca ${version} gelir`,
  playing: 'Açan oynatıcı',
  playingNone: 'Yayın yok',
  playingEngines: { native: 'Televizyonun', mse: 'Bam’ın', hlsjs: 'Bam’ın' },
  playingNow: (name: string) => `${name} açık`,
  playedLast: (name: string) => `Son yayın: ${name}`,
  browser: 'Tarayıcı',
  chromium: (n: number) => `Chromium ${n}`,
  unknown: 'Bilinmiyor',
  onWebos: 'LG webOS',
  onDesktop: 'Televizyon dışında',
  devMode: 'Geliştirici modu',
  hours: (n: number) => `${n} saat`,
  devRenewing: 'Her gün kendiliğinden yenilenir',
  devNoRenewal: 'Yenilenmiyor',
  devExplain: ['LG’nin geliştirici oturumu bitince uygulama açılmaz.', 'Sunucu oturumu her gün yeniler.'],
  devNoRenewalExplain: ['Günlük yenileme kurulamadı. Oturum bitince', 'uygulamayı telefondan yeniden kur.'],

  saveFailed: (reason: string) => `Kaydedilmedi. ${reason}`,

  hints: {
    less: 'azalt',
    more: 'artır',
    change: 'değiştir',
    refresh: 'şimdi yenile',
    retry: 'yeniden dene',
    show: 'göster',
    back: 'ayarlar',
  },
  unreachableBody: 'Ayarlar sunucu yeniden bulununca gelir. Bam bağlanmayı kendisi dener.',
}
