// Ayarlar's sentences, in the voice of DESIGN.md 9: what a setting does for the household, in plain
// words; nothing about how the server works inside.
import { count } from '../../../shared/format'
import type { Counts, DeviceKind } from '../../../shared/types'

export const text = {
  title: 'Ayarlar',
  back: 'Geri',

  list: 'Kanal listesi',
  source: 'Kaynak',
  change: 'Değiştir',
  contents: 'İçerik',
  counts: (c: Counts) => {
    const parts = [`${count(c.channels)} kanal`]
    if (c.movies) parts.push(`${count(c.movies)} film`)
    if (c.series) parts.push(`${count(c.series)} dizi`)
    return parts.join(', ')
  },
  lastSync: 'Son yenileme',
  never: 'henüz yok',
  syncing: 'Yenileniyor',
  sync: 'Yenile',
  synced: (c: Counts) => `Liste yenilendi: ${count(c.channels)} kanal`,
  autoSync: 'Liste 12 saatte bir kendiliğinden de yenilenir.',
  syncFailedBefore: 'Son yenileme olmadı; eldeki liste kullanılıyor.',

  account: 'Hesap',
  expires: 'Bitiş',
  expiresOn: (date: string, days: number) => (days > 0 ? `${date}, ${days} gün kaldı` : `${date}, bugün bitiyor`),
  expired: (date: string) => `${date}, süresi doldu`,
  noExpiry: 'Süresiz',
  limit: 'Bağlantı sınırı',
  limitValue: (max: number) => `Aynı anda ${max} yayın`,
  state: 'Durum',
  plainList: 'Düz liste',
  plainListValue: 'Bu kaynak hesap bilgisi vermiyor',

  live: 'Canlı yayın',
  cushion: 'Buffer',
  cushionValue: (n: number) => `${n} sn`,
  less: "Buffer'ı azalt",
  more: "Buffer'ı artır",
  cushionSaved: (n: number) => `Buffer ${n} saniye oldu`,
  cushionSentence: (n: number) =>
    n === 0
      ? 'Canlı yayın en yeni görüntüden başlar: gecikme olmaz, ama dalgalı kanallarda takılabilir. Bir sonraki açılışta geçerli olur.'
      : `Canlı yayın en yeni görüntünün ${n} saniye gerisinden başlar. Uzun buffer takılmayı azaltır ama yayını geciktirir. Bir sonraki açılışta geçerli olur.`,
  hidden: 'Yetişkin grupları',
  hiddenOn: 'Gösteriliyor, listenin sonunda',
  hiddenOff: 'Gizli',
  show: 'Göster',
  hide: 'Gizle',
  showLabel: 'Yetişkin gruplarını göster',
  hideLabel: 'Yetişkin gruplarını gizle',
  hiddenSavedOn: 'Yetişkin grupları gösteriliyor',
  hiddenSavedOff: 'Yetişkin grupları gizlendi',

  tv: 'Televizyon',
  tvInstalled: 'Bam televizyonda kurulu',
  tvHours: (host: string, hours: number) => `${host}, oturumun bitmesine ${hours} saat`,
  tvDaily: (host: string) => `${host}, oturum her gün yenilenir`,
  tvNoRenewal: (host: string) => `${host}, oturum kendiliğinden yenilenmiyor`,
  renew: 'Yenile',
  renewing: 'Yenileniyor',
  renewed: (hours: number | null) => (hours === null ? 'Oturum yenilendi' : `Oturum yenilendi: ${hours} saat`),
  tvReinstall: 'Yeniden kur',
  tvReinstallSub: 'Adres değiştiyse ya da uygulama silindiyse',
  open: 'Aç',
  tvGone: 'Bam televizyondan silinmiş',
  tvGoneSub: 'Yeniden kurman gerekiyor',
  tvMissing: 'Bam televizyonda kurulu değil',
  tvMissingSub: 'Bir kez kurman yeter',
  install: 'Kur',
  tvNoTools: 'Bu sunucu televizyona kuramıyor',
  tvNoToolsSub: 'LG’nin kurulum araçları sunucuda yok',

  devices: 'Cihazlar',
  kind: { tv: 'Televizyon', phone: 'Telefon', desktop: 'Bilgisayar' } as Record<DeviceKind, string>,
  self: 'bu cihaz',
  online: 'bağlı',
  seen: (when: string) => `en son ${when}`,
  onAir: (title: string) => `${title} açık`,
  noDevices: 'Henüz bağlanan cihaz yok.',

  name: 'Bu cihazın adı',
  nameLabel: 'Bu cihazın adı',
  save: 'Kaydet',
  nameSaved: (name: string) => `Bu cihazın adı artık ${name}`,
  nameNote: 'Diğer ekranlar bu cihazı bu adla görür.',

  server: 'Sunucu',
  address: 'Adres',
  addressBest: 'Evdeki cihazlar bu adresle bağlanır',
  addressOther: 'Bu da olur',
  addressHere: 'Bu sayfanın adresi',
  copy: 'Kopyala',
  copied: 'Adres kopyalandı',
  version: (v: string) => `Bam ${v}`,
}
