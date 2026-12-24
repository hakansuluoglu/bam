// Sentences of the phone and desktop app that more than one of its screens says (DESIGN.md 9,
// "Phone"). Where a sentence names a screen, it is built from the device the server knows, so a
// television the household renamed, a second phone or a computer is named correctly.
import { env } from '../../shared/env'
import type { Device, DeviceKind, PlayItem } from '../../shared/types'

/** The names the server gives a screen that has not been named. */
const DEFAULT_NAMES: Record<DeviceKind, string> = { tv: 'Televizyon', phone: 'Telefon', desktop: 'Bilgisayar' }

/**
 * Another screen in a sentence: the television "televizyonda"; a named one "Salon TV ekranında";
 * another phone or computer always by its name, "Telefon ekranında", so it is never read as this
 * one (SPEC 6.4: "{ad} ekranında açık").
 */
export function placeOf(device: Pick<Device, 'name' | 'kind'>): string {
  const name = (device.name || '').trim() || DEFAULT_NAMES[device.kind]
  if (device.kind === 'tv' && name === DEFAULT_NAMES.tv) return 'televizyonda'
  return `${name} ekranında`
}

/**
 * First letter in Turkish capitals: "televizyonda" -> "Televizyonda", "ışık" -> "Işık". A name that
 * is written with a small first letter stays as it is: "iPad'de açık", never "İPad'de".
 */
export function capitalised(text: string): string {
  if (!text || /^iPad/.test(text)) return text
  return text.charAt(0).toLocaleUpperCase('tr') + text.slice(1)
}

/** This screen in a sentence: "bu telefonda", "bu bilgisayarda"; an iPad (a desktop to the server) "bu iPad'de". */
export function selfPlace(kind: DeviceKind): string {
  return kind === 'phone' ? 'bu telefonda' : env.ipad ? "bu iPad'de" : 'bu bilgisayarda'
}

/** This screen where a sentence needs it short: "telefonda", "iPad'de", "bilgisayarda". */
function selfShort(kind: DeviceKind): string {
  return kind === 'phone' ? 'telefonda' : env.ipad ? "iPad'de" : 'bilgisayarda'
}

/** What a play item is called on screen: "BeIN Spor 1 RAW"; the label "Standart" is not said. */
export function itemTitle(item: Pick<PlayItem, 'kind' | 'name' | 'label'>): string {
  return item.kind === 'live' && item.label && item.label !== 'Standart' ? `${item.name} ${item.label}` : item.name
}

export const words = {
  nothingOnAir: 'Şu an açık yayın yok',
  tvOpen: "TV'de aç",
  tvOpenNow: "TV'de açık",
  sendToTv: "TV'ye gönder",
  /** The TV button while the television is being asked. */
  opening: 'Açılıyor',
  /** Kanallar's search field (SPEC 5): teams too, from the day's events. */
  searchPlaceholder: 'Takım, kanal, film ya da dizi ara',
  clearSearch: 'Aramayı temizle',
  retry: 'Yeniden dene',
  version: (label: string) => `Sürüm: ${label}`,
  takeHere: (kind: DeviceKind) => (kind === 'phone' ? 'Telefona al' : env.ipad ? "iPad'e al" : 'Bilgisayara al'),
  /** Plays it on this screen: "Telefonda aç", "iPad'de aç", "Bilgisayarda aç". */
  openHere: (kind: DeviceKind) => (kind === 'phone' ? 'Telefonda aç' : env.ipad ? "iPad'de aç" : 'Bilgisayarda aç'),
  /** The plate's where line: "Televizyonda açık", "Bu telefonda açık". */
  whereOnAir: (device: Pick<Device, 'name' | 'kind'>, here: boolean, selfKind: DeviceKind, status: string) => {
    const place = here ? selfPlace(selfKind) : placeOf(device)
    if (status === 'loading') return capitalised(`${place} açılıyor`)
    if (status === 'paused') return capitalised(`${place} duraklatıldı`)
    return capitalised(`${place} açık`)
  },
  /**
   * The on-air strip's where line for this screen (SPEC 2.2): the short form of `whereOnAir`, because
   * the strip's text block holds "Telefonda açık" and not "Bu telefonda açık".
   */
  stripHere: (kind: DeviceKind, opening = false) => capitalised(`${selfShort(kind)} ${opening ? 'açılıyor' : 'açık'}`),
  /**
   * The strip's where line for another screen: "Televizyonda açık"; a named television "Salon
   * ekranında açık"; another phone or computer by its name, "Telefon ekranında açık", so it is never
   * read as this one. A paused film anywhere: "Duraklatıldı".
   */
  stripThere: (device: Pick<Device, 'name' | 'kind'>, status: string) => {
    if (status === 'paused') return 'Duraklatıldı'
    const place = capitalised(placeOf(device))
    return status === 'loading' ? `${place} açılıyor` : `${place} açık`
  },
  /** The same where it must be short (a phone 320 wide): "TV'de açık", as the rows say it; others as they are. */
  stripThereShort: (device: Pick<Device, 'name' | 'kind'>, status: string) => {
    const name = (device.name || '').trim() || DEFAULT_NAMES[device.kind]
    if (status === 'paused' || device.kind !== 'tv' || name !== DEFAULT_NAMES.tv) return words.stripThere(device, status)
    return status === 'loading' ? "TV'de açılıyor" : "TV'de açık"
  },
  /** The strip while what plays here goes to the television, until its picture is there. */
  stripSending: "TV'ye geçiyor",
  stripPaused: 'Duraklatıldı',
  stripReconnecting: 'Yeniden bağlanıyor',
  stripPip: 'Küçük pencerede',
  /** The toast of a hand-over (SPEC 7): the stream that plays here goes to the television; `what` is the match when there is one. */
  handoverSame: (what: string, kind: DeviceKind) => `${what} televizyonda açılıyor. Görüntü gelince ${selfShort(kind)} kapanır.`,
  /** Another stream goes to the television while this screen plays `gone` (the channel by its name, or the film). */
  handoverOther: (what: string, gone: string, kind: DeviceKind) =>
    `${what} televizyonda açılıyor. Görüntü gelince ${selfShort(kind)}ki ${gone} kapanır.`,
  /** Reopens the same stream: the player's second button for a one-version channel, the versions sheet's first row, a key (SPEC 6). */
  reload: 'Yenile',
  /** × on the strip (SPEC 7). */
  closedChannel: (name: string) => `${name} kapatıldı`,
  closedFilm: (name: string) => `${name} durdu, kaldığın yer saklandı`,
  /** SPEC 4.9: a start for the television while it is off and this screen plays. */
  tvOffTitle: 'Televizyon kapalı görünüyor',
  tvOffBefore: "Televizyonu açıp Bam'ı başlatınca ",
  tvOffAfter: (kind: DeviceKind) => ` orada açılır. O ana kadar ${selfPlace(kind)} sürer.`,
  tvWait: 'Televizyonu bekle',
  /** After "Televizyonu bekle" (SPEC 4.9): a match is said as one; a channel or a film as "yayın". */
  tvWaitToast: (match: boolean) => `Televizyon açılınca ${match ? 'maç' : 'yayın'} oraya geçer.`,
  cancel: 'Vazgeç',
  /**
   * The question of SPEC 4.8, asked only when a start here would end what another screen plays:
   * "Tek bağlantımız var. Telefonda açarsan televizyondaki " + {what} + " kapanır."
   */
  askBefore: (device: Pick<Device, 'name' | 'kind'>, selfKind: DeviceKind) =>
    `Tek bağlantımız var. ${capitalised(selfShort(selfKind))} açarsan ${placeOf(device)}ki `,
  askAfter: ' kapanır.',
  /** Under "Telefonda aç" in the question: "Zirve Spor 1, televizyon kapanır"; another screen by its place. */
  askHereSub: (channel: string, device: Pick<Device, 'name' | 'kind'>) =>
    `${channel}, ${placeOf(device) === 'televizyonda' ? 'televizyon' : `${placeOf(device)}ki yayın`} kapanır`,
  askTv: 'Televizyonda aç',
  askTvSub: (channel: string) => `Televizyonda ${channel} açılır`,
  /** The rule sentence under the plate's name (DESIGN.md 9): who has the one connection and what a start here does. */
  rule: (device: Pick<Device, 'name' | 'kind'>, here: boolean, selfKind: DeviceKind) => {
    const self = selfKind === 'phone' ? 'Telefonda' : env.ipad ? "iPad'de" : 'Bilgisayarda'
    if (here) return `Tek bağlantımız var, şu an ${selfPlace(selfKind)}. Televizyonda açarsan burada kapanır.`
    if (device.kind === 'tv' && placeOf(device) === 'televizyonda') {
      return `Tek bağlantımız var, şu an televizyonda. ${self} açarsan televizyonda kapanır.`
    }
    return `Tek bağlantımız var, şu an ${placeOf(device)}. Burada açarsan orada kapanır.`
  },
  /** Answers of POST /api/play, said honestly. */
  tvDelivered: (what: string, device: Pick<Device, 'name' | 'kind'> | null) =>
    `${what} ${device ? placeOf(device) : 'televizyonda'} açılıyor`,
  tvLaunched: (what: string) => `Bam televizyonda açılıyor, ${what} birazdan başlar`,
  /**
   * The television's app is not running and could not be started from here: the command waits for
   * it (3 minutes) and plays when Bam starts on the set; switching the set on alone starts nothing.
   */
  tvAsleep: "Televizyon kapalı görünüyor. Televizyonu açıp Bam'ı başlatınca kanal kendiliğinden açılır.",
  /** The same news in the one line a toast has (DESIGN 6.13); the band says the whole sentence. */
  tvAsleepShort: "Televizyon kapalı görünüyor. Bam'ı açınca kendiliğinden başlar.",
  /** The server found the set on but the app gone (Developer Mode went off): nothing will start. */
  tvGone: 'Bam televizyondan silinmiş; yeniden kur.',
  tvWaiting: (what: string) => `${what} hazır. Televizyon kapalı görünüyor. Televizyonu açıp Bam'ı başlatınca kendiliğinden açılır.`,
  /** A control key whose command found nobody listening. */
  controlLost: (device: Pick<Device, 'name' | 'kind'> | null) =>
    device && device.kind !== 'tv' ? 'Komut o ekrana ulaşmadı' : 'Televizyona ulaşılamadı',
  /** Under the search results. */
  searchHint: (selfKind: DeviceKind) =>
    `Ada dokunursan ${selfPlace(selfKind)} açılır. "TV'de aç" televizyona yollar.`,
  /** Under Kanallar's favourites. */
  channelsHint: (selfKind: DeviceKind) => `Ada dokunursan ${selfPlace(selfKind)} açılır.`,
  noResults: (query: string) => `"${query}" için sonuç yok`,
}
