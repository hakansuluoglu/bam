// Sentences more than one screen says (DESIGN.md section 9, "Toasts and messages", and the
// connection rule of docs/api.md). Screen-specific copy lives with its screen.
import type { PlayOrigin } from './player'
import { openedSeconds } from './format'

export const copy = {
  favoriteAdded: (channel: string) => `${channel} favorilere eklendi`,
  favoriteRemoved: (channel: string) => `${channel} favorilerden çıkarıldı`,
  listAdded: (film: string) => `${film} listeme eklendi`,
  listRemoved: (film: string) => `${film} listemden çıkarıldı`,
  versionFellBack: (wanted: string, opened: string) => `${wanted} açılmadı, ${opened} açıldı`,
  takenByPhone: 'Yayın telefona alındı',
  takenByTv: 'Yayın televizyona geçti',
  dropped: 'Yayın koptu, yeniden bağlanıyor',
  channelDead: 'Bu kanal şu an açılmıyor',
  serverUnreachable: 'Sunucuya ulaşılamıyor',
  retryHint: 'yeniden dene',
  /** The state after another screen took the connection, and its one action. */
  takenElsewhere: (name: string) => `${name} başka ekranda açıldı`,
  continueHere: 'Burada devam et',
  opening: 'Açılıyor',
  bufferRefilling: 'Tampon doluyor',
  onAir: 'Açık',
  /** The banner's provenance line once the picture is there. */
  opened: (origin: PlayOrigin, ms: number): string => {
    const s = openedSeconds(ms)
    if (origin === 'voice') return `Sesli komutla açıldı, ${s} saniyede`
    if (origin === 'phone') return `Telefondan açıldı, ${s} saniyede`
    if (origin === 'desktop') return `Bilgisayardan açıldı, ${s} saniyede`
    if (origin === 'ipad') return `iPad'den açıldı, ${s} saniyede`
    return `${s} saniyede açıldı`
  },
}
