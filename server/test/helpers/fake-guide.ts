// A made-up programme guide for the stand-in panel (xmltv.php), in the grammars real panels use,
// laid out around one moment so that Bugün always has something to show: a live match with a live
// mark, an unmarked live pair on a general sports channel, one starting in 20 minutes, later ones,
// one after midnight, two tomorrow, a finished one with its replay, and the programmes that must
// never become events (summaries, a pre-match show, a film called "X - Y"). One channel of the
// family has nothing starting between 20:00 and 23:59, as real guides do.
//
// Every team, place and channel here is invented; only competition names and the marker words
// ("/ Canlı", "- CANLI", "- BANT -", "(Canlı)") are the real ones.
import { UNMARKED } from '../../src/today/events.ts'
import { DAY, HOUR, MINUTE, bugunStart, localHour, localMidnight } from '../../src/today/time.ts'

/** Guide channel ids, and the demo catalogue's entries that carry them (dev/demo-catalog.ts). */
export const GUIDE = {
  family: 'zirve-spor.demo',
  family1: 'zirve-spor-1.demo',
  family2: 'zirve-spor-2.demo',
  family3: 'zirve-spor-3.demo',
  general: 'atlas-spor.demo',
  multi: 'atlas-spor-plus-1.demo',
  film: 'mavi-deniz.demo',
} as const

export const GUIDE_ENTRIES: Record<string, string> = {
  'ZIRVE SPOR HD': GUIDE.family,
  'ZIRVE SPOR 1 HD': GUIDE.family1,
  'ZIRVE SPOR 2 HD': GUIDE.family2,
  'ZIRVE SPOR 2 RAW KUTU': GUIDE.family2,
  'ZIRVE SPOR 3 HD': GUIDE.family3,
  'ATLAS SPOR HD': GUIDE.general,
  'ATLAS SPOR PLUS 1': GUIDE.multi,
  'YEREL | MAVI DENIZ': GUIDE.film,
}

const NAMES: Record<string, string> = {
  [GUIDE.family]: 'ZIRVE SPOR', [GUIDE.family1]: 'ZIRVE SPOR 1', [GUIDE.family2]: 'ZIRVE SPOR 2', [GUIDE.family3]: 'ZIRVE SPOR 3',
  [GUIDE.general]: 'ATLAS SPOR', [GUIDE.multi]: 'ATLAS SPOR PLUS 1', [GUIDE.film]: 'MAVI DENIZ',
}

/** The family channel with no programme starting 20:00-23:59. */
export const HOLE_CHANNEL = GUIDE.family2

export interface FakeProgramme {
  channel: string
  start: number
  stop: number
  title: string
  desc: string
}

/**
 * The programmes, laid out around `at`. At midday the day reads: live 2 (the marked match, on two
 * channels, and the unmarked pair), soon 1, later 3 (one of them after midnight), tomorrow 2, done 1.
 *
 * The unmarked pair never starts between 01:00 and 09:00, where the rules take an unmarked pair for
 * a replay: when "half an hour ago" falls there, it starts at 00:55 (still on until 02:50) or at
 * 09:00. Some cases cannot be shown at some hours, whatever the guide says:
 *   - no unmarked pair is on air between 02:50 and 09:00 (it is listed for 09:00 instead);
 *   - before 07:45 nothing of the Bugün day, which starts at 06:00, can be over yet;
 *   - from 05:15 the Bugün day has too little left for anything "later" today.
 */
export function fakeProgrammes(at: number): FakeProgramme[] {
  const t = Math.floor(at / MINUTE) * MINUTE
  const day = bugunStart(t)
  const from = localMidnight(day)
  const to = day + 2 * DAY
  const list: FakeProgramme[] = []
  const add = (channel: string, start: number, minutes: number, title: string, desc = '') => list.push({ channel, start, stop: start + minutes * MINUTE, title, desc })

  // Live now, with a live mark, on two channels of the family at once.
  const live = 'SUPER LIG (26-27) 16. HAFTA KARADAG SPOR - LIMAN GUCU / Canlı'
  add(GUIDE.family1, t - 40 * MINUTE, 105, live, 'Karadağ Spor - Liman Gücü')
  add(GUIDE.family, t - 40 * MINUTE, 105, live, 'Karadağ Spor - Liman Gücü')

  // Live now without a mark, on the general sports channel, in two halves; again later, as a replay.
  const cupTitle = 'Yaylaspor - Boğaz Gençlik'
  const cupDesc = "Ziraat Türkiye Kupası 5. Eleme Turu'nda Yaylaspor, Boğaz Gençlik'i konuk ediyor."
  let cup = t - 30 * MINUTE
  if (localHour(cup) >= UNMARKED.nightFrom && localHour(cup) < UNMARKED.nightTo) {
    const midnight = localMidnight(cup)
    cup = t < midnight + 2 * HOUR + 50 * MINUTE ? midnight + 55 * MINUTE : midnight + UNMARKED.nightTo * HOUR
  }
  add(GUIDE.general, cup, 50, cupTitle, cupDesc)
  add(GUIDE.general, cup + 50 * MINUTE, 15, 'Devre Arası', 'Kupada ilk yarının ardından.')
  add(GUIDE.general, cup + 65 * MINUTE, 50, cupTitle, cupDesc)
  add(GUIDE.general, Math.max(day + 20 * HOUR, t + 3 * HOUR, cup + 3 * HOUR), 100, cupTitle, cupDesc)

  // In 20 minutes, in the multi-sport grammar.
  add(GUIDE.multi, t + 20 * MINUTE, 90, 'Kayaklı Koşu Dünya Kupası', 'Kadınlar 10 km, Karlıtepe (Canlı)')
  // Later today.
  // In 90 minutes, or before the Bugün day ends when it ends sooner (still later than "soon").
  const later = Math.min(t + 90 * MINUTE, Math.max(t + 45 * MINUTE, day + DAY - 15 * MINUTE))
  add(GUIDE.family3, later, 105, 'PREMIER LEAGUE (26-27) 18. HAFTA NORTHBRIDGE - WESTHAVEN - CANLI', 'Northbridge - Westhaven')
  add(GUIDE.multi, t + 5 * HOUR, 120, 'Formula 1 Kuzey Denizi Grand Prix', 'Yarış (Canlı)')
  // After midnight.
  const night = Math.max(day + 21 * HOUR, t + 80 * MINUTE)
  if (night < day + DAY) add(GUIDE.family1, night, 150, 'NBA (26-27) KUZEY KURTLARI - GUNEY ATMACALARI / Canlı', 'Kuzey Kurtları - Güney Atmacaları')
  // Tomorrow, one with its pre-match show before it.
  add(GUIDE.family1, day + DAY + 10 * HOUR, 105, 'SUPER LIG (26-27) 17. HAFTA DERE SPOR - ORMAN FK - CANLI', 'Dere Spor - Orman FK')
  add(GUIDE.family3, day + DAY + 12 * HOUR, 60, 'BSL (26-27) MAÇ ÖNÜ', 'Haftanın maçına doğru.')
  add(GUIDE.family3, day + DAY + 13 * HOUR, 120, 'BSL (26-27) 14.Hafta Toprak Basket - Kumsal Koleji / Canlı', 'Toprak Basket - Kumsal Koleji')

  // Finished: four hours ago, or at 06:00 when that is today and it is over by now; never inside the
  // evening hole. Its replay comes later.
  let done = Math.max(t - 4 * HOUR, day)
  if (done + 105 * MINUTE > t) done = t - 4 * HOUR
  if (localHour(done) >= 20) done = localMidnight(done) + 18 * HOUR
  add(GUIDE.family2, done, 105, 'LA LIGA (26-27) 17. HAFTA SIERRA CF - COSTA AZUL / Canlı', 'Sierra CF - Costa Azul')
  add(GUIDE.family, t + 2 * HOUR, 105, 'LA LIGA (26-27) 17. HAFTA SIERRA CF - COSTA AZUL - BANT -', 'Sierra CF - Costa Azul')

  // Never events: a summary show, and a film whose title looks like a pair, on a general channel.
  add(GUIDE.family3, t - 3 * HOUR, 60, 'SUPER LIG (26-27) 16. HAFTA ÖZETLER', 'Haftanın bütün golleri.')
  add(GUIDE.film, day + 15 * HOUR, 120, 'Kayıp Şehir - Dönüş', 'Macera filmi.')

  return fill(list, from, to)
}

const FILLERS = ['Spor Gündemi', 'Haftanın Golleri', 'Spor Bülteni', 'Maç Sonu Analiz']
const FILM_FILLERS = ['Sabah Kuşağı', 'Yerel Haberler', 'Belgesel', 'Kuşak Filmi']

/** Fills every channel's gaps with hour-long shows; the hole channel gets nothing starting 20:00-23:59. */
function fill(list: FakeProgramme[], from: number, to: number): FakeProgramme[] {
  const out: FakeProgramme[] = []
  for (const channel of Object.values(GUIDE)) {
    const own = list.filter((p) => p.channel === channel).sort((a, b) => a.start - b.start)
    const names = channel === GUIDE.film ? FILM_FILLERS : FILLERS
    let n = 0
    const gap = (a: number, b: number) => {
      let cursor = a
      while (b - cursor >= 5 * MINUTE) {
        if (channel === HOLE_CHANNEL && localHour(cursor) >= 20) {
          cursor = localMidnight(cursor) + DAY
          continue
        }
        let end = Math.min(cursor + HOUR, b)
        if (channel === HOLE_CHANNEL) end = Math.min(end, localMidnight(cursor) + 20 * HOUR)
        out.push({ channel, start: cursor, stop: end, title: names[n++ % names.length], desc: '' })
        cursor = end
      }
    }
    let cursor = from
    for (const p of own) {
      if (p.start > cursor) gap(cursor, p.start)
      out.push(p)
      cursor = Math.max(cursor, p.stop)
    }
    gap(cursor, to)
  }
  return out.sort((a, b) => a.start - b.start || a.channel.localeCompare(b.channel))
}

function xmltvTime(ms: number): string {
  const d = new Date(ms + 3 * HOUR)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}00 +0300`
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** The guide as xmltv.php sends it. */
export function fakeGuide(at: number): string {
  const lines = ['<?xml version="1.0" encoding="utf-8" ?>', '<!DOCTYPE tv SYSTEM "xmltv.dtd">', '<tv generator-info-name="Bam stand-in panel">']
  for (const id of Object.values(GUIDE)) lines.push(`<channel id="${id}"><display-name>${esc(NAMES[id])}</display-name><icon src="" /></channel>`)
  for (const p of fakeProgrammes(at)) {
    lines.push(
      `<programme start="${xmltvTime(p.start)}" stop="${xmltvTime(p.stop)}" start_timestamp="${p.start / 1000}" stop_timestamp="${p.stop / 1000}" channel="${p.channel}" >`,
      `  <title>${esc(p.title)}</title>`,
      `  <desc>${esc(p.desc)}</desc>`,
      '</programme>',
    )
  }
  lines.push('</tv>')
  return lines.join('\n')
}
