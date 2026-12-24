// The demo server's catalogue, made up from scratch: the channel list the tests use
// (test/fixtures/channels.json), a few more channels, entries that never open, a hidden
// group, and films and series with test titles. Nothing in it comes from a provider.
//
// DEMO_CATALOG=<file> loads a catalogue in the same shape instead (FakeCatalog in
// test/helpers/fake-provider.ts), for trying the screens on a larger list kept on your own
// machine. Keep such a file out of the repository: dev/.cache/ is ignored for that purpose.
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { GUIDE_ENTRIES } from '../test/helpers/fake-guide.ts'
import type { FakeCatalog } from '../test/helpers/fake-provider.ts'

const here = import.meta.dirname

type Entry = { id: number; name: string; group: string }

/**
 * Channels added to the test list: more countries, so that the whole list is long enough to hold
 * a key down through (the live screen's check wants 320 channels), and a hidden group.
 */
const EXTRA: Array<[string, string[]]> = [
  ['IT: İTALYA KANALLARI', ['IT: RAI 1 HD', 'IT: RAI 2', 'IT: RAI 3', 'IT: RAI NEWS 24', 'IT: CANALE 5', 'IT: ITALIA 1', 'IT: RETE 4', 'IT: LA7']],
  ['CH: İSVİÇRE KANALLARI', ['CH: SRF 1 HD', 'CH: SRF ZWEI', 'CH: RTS UN', 'CH: RSI LA 1']],
  ['AZ: AZERBAYCAN KANALLARI', ['AZ: AZTV', 'AZ: ITV', 'AZ: IDMAN TV', 'AZ: MEDENIYYET TV']],
  ['GR: YUNANİSTAN KANALLARI', ['GR: ERT 1', 'GR: ERT 2', 'GR: ERT 3', 'GR: SKAI']],
  ['FIN: FİNLANDİYA KANALLARI', ['FIN: YLE TV1', 'FIN: YLE TV2', 'FIN: MTV3']],
  ['HU: MACARİSTAN KANALLARI', ['HU: M1', 'HU: M2', 'HU: DUNA TV', 'HU: RTL KLUB']],
  ['CZ: ÇEKYA KANALLARI', ['CZ: CT1', 'CZ: CT2', 'CZ: CT24', 'CZ: NOVA']],
  // Hidden until asked for in the settings, as panels' adult groups are.
  ['YETİŞKİN +18', ['GİZLİ KANAL 1', 'GİZLİ KANAL 2']],
]

/**
 * Entries that never open: the stand-in panel answers "not found" for any stream id ending in 404.
 * One channel gets a dead version next to a working one, one gets only dead versions. Both sit
 * among other countries' channels, well after the first groups the checks play from.
 */
const DEAD: Entry[] = [
  { id: 990404, name: 'DE: DAS ERSTE FHD', group: 'DE: ALMANYA KANALLARI' },
  { id: 991404, name: 'AT: ORF 1 HD', group: 'AT: AVUSTURYA KANALLARI' },
  { id: 992404, name: 'AT: ORF 1', group: 'AT: AVUSTURYA KANALLARI' },
]

function liveList(): Entry[] {
  const list = JSON.parse(readFileSync(join(here, '..', 'test', 'fixtures', 'channels.json'), 'utf8')) as Entry[]
  let next = 300001
  for (const [group, names] of EXTRA) {
    for (const name of names) {
      if (String(next).endsWith('404')) next++
      list.push({ id: next++, name, group })
    }
  }
  // Each dead entry goes right after the last entry of its group, as a panel would list it.
  for (const dead of DEAD) {
    const at = list.findLastIndex((e) => e.group === dead.group)
    list.splice(at + 1, 0, dead)
  }
  return list
}

const FILMS = ['Kış Uykusu', 'Bir Zamanlar Anadolu’da', 'Ahlat Ağacı', 'Babam ve Oğlum', 'Eşkıya', 'Vizontele', 'Uzak', 'Masumiyet', 'Kader', 'Sivas', 'Kelebeğin Rüyası', 'Organize İşler']
const SHOWS = ['Leyla ile Mecnun', 'Ezel', 'Behzat Ç.', 'Şahsiyet', 'Gibi', 'Bir Başkadır', 'Kulüp', 'Fi']

export function demoCatalog(): FakeCatalog {
  if (process.env.DEMO_CATALOG) return JSON.parse(readFileSync(resolve(process.env.DEMO_CATALOG), 'utf8')) as FakeCatalog
  const live = liveList()
  const groupIds = new Map<string, string>()
  for (const e of live) if (!groupIds.has(e.group)) groupIds.set(e.group, String(groupIds.size + 1))
  // The first group gets a programme guide, so the screens that show one have something to show. A few
  // sports channels and one local channel carry the made-up guide Bugün reads (test/helpers/fake-guide.ts).
  const guided = live[0].group
  return {
    groups: [
      ...[...groupIds].map(([name, id]) => ({ id, kind: 'live', name })),
      { id: 'f1', kind: 'movie', name: 'YERLİ FİLMLER' }, { id: 'f2', kind: 'movie', name: 'KLASİKLER' },
      { id: 's1', kind: 'series', name: 'YERLİ DİZİLER' },
    ],
    live: live.map((e) => ({ id: e.id, name: e.name, groupId: groupIds.get(e.group)!, logo: '', epgId: e.group === guided ? e.name : (GUIDE_ENTRIES[e.name] ?? null) })),
    movies: Array.from({ length: 96 }, (_, i) => ({
      id: 9000 + i, name: i < FILMS.length ? FILMS[i] : `${FILMS[i % FILMS.length]} ${Math.floor(i / FILMS.length) + 1}`, year: String(1996 + (i % 28)), poster: '',
      groupId: i % 3 ? 'f1' : 'f2', ext: i % 2 ? 'mkv' : 'mp4', rating: 6 + (i % 30) / 10, plot: 'Deneme filmi: görüntü yerine sayaçlı bir test deseni oynar.', genre: 'Dram', added: 1_700_000_000 + i * 86400,
    })),
    series: Array.from({ length: 40 }, (_, i) => ({
      id: 700 + i, name: i < SHOWS.length ? SHOWS[i] : `${SHOWS[i % SHOWS.length]} ${Math.floor(i / SHOWS.length) + 1}`, year: String(2008 + (i % 16)), poster: '', backdrop: '',
      groupId: 's1', rating: 7 + (i % 20) / 10, plot: 'Deneme dizisi.', genre: 'Dram', added: 1_700_000_000 + i * 86400,
    })),
  }
}
