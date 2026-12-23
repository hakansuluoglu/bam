// A table check of what the setup page's link field shows and keeps (maskPlaylistLink and
// playlistLinkIn in src/shared/format.ts). Hosts and accounts are made up.
//
//   node src/app/screens/setup/link.check.mjs        (from web/; exit 0 pass, 1 fail)
import { maskPlaylistLink, playlistLinkIn } from '../../../shared/format.ts'

const U = 'kullanici7'
const P = 'Gizli42x'
const H = 'tv.ornek.invalid:8080'
const DOTS = '••••••••'

// Every one of these must come out with neither the user name nor the password in it.
const hidden = [
  ['get.php', `http://${H}/get.php?username=${U}&password=${P}&type=m3u_plus&output=ts`],
  ['player_api.php', `http://${H}/player_api.php?username=${U}&password=${P}`],
  ['"&amp;" copied from a web page', `http://${H}/get.php?username=${U}&amp;password=${P}&amp;type=m3u`],
  ['playlist path', `http://${H}/playlist/${U}/${P}/m3u_plus?output=ts`],
  ['live stream', `http://${H}/live/${U}/${P}/12345.ts`],
  ['film', `http://${H}/movie/${U}/${P}/55.mkv`],
  ['episode', `https://${H}/series/${U}/${P}/77.mp4`],
  ['timeshift', `http://${H}/timeshift/${U}/${P}/60/2026-01-01:20-00/9.ts`],
  ['short stream form', `http://${H}/${U}/${P}/12345.ts`],
  ['short stream form, no extension', `http://${H}/${U}/${P}/12345`],
  ['short stream form, HLS', `http://${H}/${U}/${P}/12345.m3u8`],
  ['short stream form with a query', `http://${H}/${U}/${P}/12345.ts?token=abc`],
  ['short stream form, half typed', `http://${H}/${U}/${P}/12345.`],
  ['short stream form, half typed extension', `http://${H}/${U}/${P}/12345.t`],
  ['short stream form, slash typed after it', `http://${H}/${U}/${P}/12345.ts/`],
  ['short stream form, more typed after it', `http://${H}/${U}/${P}/1.ts/x`],
  ['short stream form, doubled slashes', `http://${H}//${U}//${P}/1.ts`],
  ['live stream, doubled slash', `http://${H}/live//${U}/${P}/1.ts`],
  ['bare account path', `http://${H}/${U}/${P}`],
  ['bare account path, slash', `http://${H}/${U}/${P}/`],
  ['bare account path, one letter typed after the slash', `http://${H}/${U}/${P}/x`],
  ['user:password@host', `http://${U}:${P}@${H}/get.php?type=m3u`],
  ['without scheme, query', `${H}/get.php?username=${U}&password=${P}`],
  ['without scheme, path', `tv.ornek.invalid/${U}/${P}/1.ts`],
  ['whole message', `Hesabınız hazır\nKullanıcı adı: ${U}\nŞifre: ${P}\nM3U: http://${H}/get.php?username=${U}&password=${P}&type=m3u_plus\nİyi seyirler`],
  ['message, no link', `Kullanıcı Adı : ${U}  Şifreniz:${P}`],
  ['message, capitals', `USERNAME: ${U} PASSWORD: ${P}`],
  ['message, Turkish capitals', `KULLANICI ADI: ${U} ŞİFRE: ${P}`],
  ['message, link in brackets', `Liste (http://${H}/${U}/${P}/1.ts).`],
  ['message, link with a trailing comma', `M3U: http://${H}/${U}/${P}/1.ts, iyi seyirler`],
  ['message, password that looks like a host', `Kullanıcı: ${U} Parola: gizli.kod42`, 'gizli.kod42'],
  ['message, dash instead of a colon', `Kullanıcı adı - ${U}\nŞifre – ${P}`],
  ['message, no colon at all', `Kullanıcı adı ${U} Şifre ${P}`],
]

// Plain lists carry no account: they stay readable.
const readable = [
  `http://liste.ornek.invalid/kanallar.m3u`,
  `http://liste.ornek.invalid/tr/kanallar.m3u`,
  `http://liste.ornek.invalid/tr/kanallar.m3u8?x=1`,
  `http://liste.ornek.invalid/get.php?type=m3u`,
  `http://${H}`,
  `Adres: http://liste.ornek.invalid/kanallar.m3u`,
]

const link = `http://${H}/get.php?username=${U}&password=${P}&type=m3u_plus&output=ts`
const found = [
  ['the whole message', `Hesabınız hazır\nKullanıcı adı: ${U}\nŞifre: ${P}\nM3U: ${link}\nİyi seyirler`, link],
  ['the account link, not the web page or the bare panel before it', `Web: https://destek.ornek.invalid/tr/sss  Sunucu: http://${H}  M3U: ${link}.`, link],
  ['a playlist file in angle brackets', 'Liste: <http://liste.ornek.invalid/kanallar.m3u>', 'http://liste.ornek.invalid/kanallar.m3u'],
  ['a quoted playlist path with a comma', `"http://${H}/playlist/${U}/${P}/m3u_plus",`, `http://${H}/playlist/${U}/${P}/m3u_plus`],
  ['a single link', `http://${H}/${U}/${P}/1.ts`, `http://${H}/${U}/${P}/1.ts`],
  ['no link at all', `Kullanıcı adı: ${U} Şifre: ${P}`, null],
  ['no http(s) link', 'rtmp://yayin.ornek.invalid/canli', null],
]

let failed = 0
const check = (ok, what) => {
  if (!ok) failed += 1
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`)
}
for (const [what, text, extra] of hidden) {
  const shown = maskPlaylistLink(text)
  const secrets = extra ? [extra] : [U, P]
  check(secrets.every((s) => shown.indexOf(s) < 0) && shown.indexOf(DOTS) >= 0, `hidden: ${what} -> ${JSON.stringify(shown)}`)
}
for (const text of readable) {
  const shown = maskPlaylistLink(text)
  check(shown === text, `readable: ${JSON.stringify(text)}${shown === text ? '' : ` -> ${JSON.stringify(shown)}`}`)
}
for (const [what, text, want] of found) {
  const got = playlistLinkIn(text)
  check(got === want, `found: ${what} -> ${JSON.stringify(got)}`)
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
