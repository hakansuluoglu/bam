// The setup page's sentences. DESIGN.md 9 "Setup" where it has them; the rest in the same voice:
// what is happening or what to do, in plain words, nothing about how the server works inside.
import { count } from '../../../shared/format'
import type { Counts } from '../../../shared/types'

export const text = {
  // --- the playlist link (DESIGN.md 9, Setup) ---
  heading: 'Kanal listenin bağlantısını yapıştır',
  headingReplace: 'Yeni kanal listesi bağlantısını yapıştır',
  fieldLabel: 'Kanal listesi bağlantısı',
  placeholder: 'http://…',
  submit: 'Kanalları yükle',
  submitReplace: 'Bağlantıyı değiştir',
  confirm: 'Evet, değiştir',
  cancel: 'Vazgeç',
  loading: 'Yükleniyor',
  paste: 'Yapıştır',
  touchPaste: 'Alana dokun, sonra Yapıştır’ı seç.',
  body:
    'Bam bağlantıyı evdeki sunucuda saklar, kanalları indirir ve aynı kanalın HD, 4K, RAW gibi sürümlerini tek kanalda toplar. Bir dakikadan kısa sürer; bitince kanalların televizyonda ve telefonda hazır olur.',
  note: 'Bağlantıdaki kullanıcı adı ve parola ekranda gizlenir.',
  empty: 'Önce bağlantıyı yapıştır.',
  checking: 'Bağlantı sağlayıcıda denetleniyor.',
  downloading: 'Kanallar, filmler ve diziler indiriliyor. Bir dakikadan kısa sürer.',
  // The server shortens the account name with an ellipsis; a full stop after it would read as a typo.
  replaceNow: (source: string) =>
    `Şimdiki liste: ${source}${/[.…]$/.test(source) ? '' : '.'} Yeni bağlantı kabul edilirse onun yerine geçer.`,
  replaceConfirm: (source: string) =>
    `Bu bağlantı şimdikinin (${source}) yerine geçecek. Önce sağlayıcıda denetlenir; kabul edilmezse hiçbir şey değişmez. Kabul edilirse liste baştan indirilir. Başka bir hesabın bağlantısıysa açık yayın kapanır ve kanallar için seçilen sürümler sıfırlanır.`,
  /** DESIGN.md 9: Progress. */
  progress: (c: Counts) => `${count(c.entries)} yayın bulundu, ${count(c.channels)} kanalda toplandı.`,
  /** DESIGN.md 9: Done. Parts with nothing in them are left out (a plain playlist has no series). */
  done: (c: Counts) => {
    const parts = [`${count(c.channels)} kanal`]
    if (c.movies) parts.push(`${count(c.movies)} film`)
    if (c.series) parts.push(`${count(c.series)} dizi`)
    return `Hazır. ${parts.join(', ')}.`
  },
  sourceLabel: 'Kanal listesi',
  readyEverywhere: 'Kanalların televizyonda ve telefonda hazır.',
  tvNext: "Sırada televizyon var: Bam'ı bir kez televizyona kurman gerekiyor.",
  tvGoneNext: 'Bam televizyondan silinmiş: yeniden kurman gerekiyor.',
  /** This server's address under the result, and how to keep it on the phone. */
  address: (address: string) => `Bam'ın adresi: ${address}.`,
  homeScreen: 'Paylaş ya da tarayıcının menüsünden "Ana Ekrana ekle"yi seçersen Bam telefonda tek dokunuşla açılır.',
  toChannels: 'Kanallara git',
  toTv: 'Televizyona kur',
  skipToChannels: 'Şimdilik geç, kanallara git',
  settings: 'Ayarlar',
  backToSettings: 'Ayarlara dön',

  // --- the television ---
  tvHeading: "Bam'ı televizyona kur",
  tvGoneHeading: 'Bam televizyondan silinmiş',
  tvGone:
    "Televizyon Bam'ı kaldırmış; çoğu zaman Developer Mode kapandığı için olur. Aşağıdaki adımlarla yeniden kur, kanal listen yerinde kalır.",
  tvIntroPlate: 'Önce bir hesap, sonra televizyonda dört adım. Bitince ekranda bir şifre çıkar.',
  tvFind: 'Televizyonu bul',
  tvFinding: 'Aranıyor',
  tvSteps: [
    'Ücretsiz bir LG geliştirici hesabı aç: webostv.developer.lge.com. Hesabın varsa bu adımı geç.',
    'Televizyonda LG Content Store’u (yeni televizyonlarda "Apps") aç, "Developer Mode" uygulamasını kur ve bu hesapla gir.',
    '"Dev Mode Status"u aç. Televizyon yeniden başlar.',
    'Uygulamayı yeniden aç ve "Key Server"ı aç.',
    'Ekranda yazan adres ile altı karakterli şifre bir sonraki adımda gerekecek.',
  ],
  tvIntroNote:
    'Developer Mode kurulmuyor ya da giriş olmuyorsa televizyonun yazılımını güncelle ve önce LG geliştirici sitesinde bir kez giriş yap. Bunları bir kez yaparsın; gerisini sunucu halleder.',
  tvCodeHeading: 'Televizyondaki şifreyi yaz',
  hostLabel: 'Televizyonun adresi',
  hostPlaceholder: 'örnek: 192.168.1.26',
  codeLabel: 'Şifre',
  codePlaceholder: 'altı karakter',
  install: 'Kur',
  installAgain: 'Yeniden dene',
  installing: 'Kuruluyor',
  found: (host: string) => `Televizyon bulundu: ${host}.`,
  foundMany: 'Birden çok televizyon bulundu. Developer Mode uygulamasında yazan adresi seç:',
  foundNoDevMode: (host: string) =>
    `${host} adresinde bir televizyon var ama Developer Mode kapalı görünüyor. Uygulamada "Dev Mode Status" ve "Key Server" açık mı?`,
  foundNone: 'Ev ağında televizyon bulunamadı. Televizyon açık ve aynı ağda mı? Adresi Developer Mode uygulamasından okuyup da yazabilirsin.',
  cannotScan: 'Televizyonu kendim arayamadım: bu sayfa ev ağındaki adresiyle açılmadı. Adresi Developer Mode uygulamasından oku.',
  noHomeAddress:
    'Televizyon sunucuya ev ağındaki adresinden ulaşır ve bu sayfa o adresle açılmadı. Evdeki Wi-Fi’dayken sayfayı sunucunun ev ağı adresiyle aç; bu adres çoğunlukla 192.168 ile başlar.',
  needHost: 'Televizyonun adresini yaz.',
  needCode: 'Televizyonda yazan şifreyi gir.',
  findAgain: 'Yeniden ara',
  backToSteps: 'Adımlara dön',
  codeNote: 'Şifre büyük-küçük harfe duyarlı. Yalnızca bu kurulumda kullanılır, saklanmaz.',
  tvRunningHeading: 'Televizyona kuruluyor',
  tvRunningNote: 'Televizyonu kapatma. 20 ila 60 saniye sürer.',
  stepCounter: (n: number, total: number) => `${n} / ${total}`,
  tvFailedHeading: 'Kurulum durdu',
  tvDoneHeading: 'Bam televizyonda kurulu',
  tvLabel: 'Televizyon',
  launched: 'Uygulama televizyonda açıldı.',
  installedOn: (date: string) => `${date} tarihinde kuruldu.`,
  sessionHours: (hours: number) => `Developer Mode oturumunun bitmesine ${hours} saat var; sunucu onu her gün yeniler.`,
  sessionDaily: 'Developer Mode oturumu her gün kendiliğinden yenilenir.',
  sessionNone:
    'Developer Mode oturumu kendiliğinden yenilenmiyor: 1000 saat dolunca uygulama durur ve kurulumu yeniden yapman gerekir.',
  renew: 'Oturumu şimdi yenile',
  renewing: 'Yenileniyor',
  renewed: (hours: number | null) => (hours === null ? 'Oturum yenilendi' : `Oturum yenilendi: ${hours} saat`),
  reinstall: 'Yeniden kur',
  toolsHeading: 'Bu sunucu televizyona kuramıyor',
  tools:
    'LG’nin kurulum araçları bu sunucuda yok. Bu sayfadan düzeltilemez: sunucunun yeniden kurulması gerekiyor. Kanallar telefonda ve bilgisayarda yine de açılır.',
  toolsPlate: 'Kanallar telefonda ve bilgisayarda hazır.',
}

/** The step states, said for a screen reader beside the drawn mark. */
export const stepStateText: Record<string, string> = {
  waiting: 'sırada',
  running: 'şimdi',
  done: 'tamam',
  failed: 'durdu',
  skipped: 'atlandı',
}
