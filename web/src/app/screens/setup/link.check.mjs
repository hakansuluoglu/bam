// A table check of what the setup page's link field shows and keeps (maskPlaylistLink and
// playlistLinkIn in src/shared/format.ts, linkOf and typeInto in ./linkField.ts). Hosts and
// accounts are made up.
//
//   node src/app/screens/setup/link.check.mjs        (from web/; exit 0 pass, 1 fail)
import { registerHooks } from 'node:module'

// The screens import without file extensions (the bundler adds them); Node needs them.
registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context)
    } catch (error) {
      if (specifier.startsWith('.')) return next(`${specifier}.ts`, context)
      throw error
    }
  },
})
const { maskPlaylistLink, playlistLinkIn } = await import('../../../shared/format.ts')
const { linkOf, typeInto } = await import('./linkField.ts')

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
  ['message, other words before the values', `Hesap: ${U} Kod: ${P}`],
  ['message, "Kullanıcı kodu" and PIN', `Kullanıcı kodu: ${U} PIN : ${P}`],
  ['short stream form, list extension', `http://${H}/${U}/${P}/1.m3u`],
  ['short stream form, a list name typed after it', `http://${H}/${U}/${P}/12345.ts/a.m3u`],
  ['short stream form, a page name typed after it', `http://${H}/${U}/${P}/1/get.php`],
  ['link glued to its label', `M3U:http://${H}/${U}/${P}/1.ts`],
  ['link glued to "Link="', `Link=http://${H}/${U}/${P}/1.ts`],
  ['link glued to a sign', `Liste 👉http://${H}/${U}/${P}/12345.ts`],
  ['link in a bracket after a label', `[M3U](http://${H}/${U}/${P}/1.ts)`],
  ['message with a glued link', `Hesabınız hazır\nKullanıcı adı: ${U}\nŞifre: ${P}\nM3U:http://${H}/get.php?username=${U}&password=${P}&type=m3u_plus&output=ts`],
  ['message with a glued path link', `Kanal linki:http://${H}/${U}/${P}/12345.ts`],
  ['"@" in the password of user:password@host', `http://${U}:ab@${P}@${H}/get.php`],
  ['"#" in the password of a query', `http://${H}/get.php?username=${U}&password=ab#${P}`],
]

// Plain lists carry no account: they stay readable, so an edit anywhere in them maps.
const readable = [
  `http://liste.ornek.invalid/kanallar.m3u`,
  `http://liste.ornek.invalid/tr/kanallar.m3u`,
  `http://liste.ornek.invalid/tr/kanallar.m3u8?x=1`,
  `http://liste.ornek.invalid/get.php?type=m3u`,
  `https://liste.ornek.invalid/iptv/ulkeler/tr.m3u`,
  `https://liste.ornek.invalid/kisi/depo/main/liste.m3u`,
  `http://liste.ornek.invalid/tr/kanallar/hepsi.m3u8`,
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
  ['a link glued to its label', `M3U:${link}`, link],
  ['a glued link in a message', `Hesabınız hazır\nKullanıcı adı: ${U}\nŞifre: ${P}\nM3U:${link}\nİyi seyirler`, link],
  ['a link in a bracket after a label', `[M3U](${link})`, link],
  ['a link glued to a sign', `Liste 👉${link}`, link],
  ['a glued path link', `Kanal linki:http://${H}/${U}/${P}/12345.ts`, `http://${H}/${U}/${P}/12345.ts`],
]

// What the field keeps of a text that arrives whole (linkOf): a message or a glued label loses all
// but the link; a link, or a single word with no link, stays exactly as it is (typing goes through
// here too, so a mark typed at the end of a link must stay).
const kept = [
  ['a link glued to its label', `M3U:http://${H}/${U}/${P}/1.ts`, `http://${H}/${U}/${P}/1.ts`],
  ['a link glued to a bracket', `[M3U](${link})`, link],
  ['a message', `Kullanıcı adı: ${U}\nM3U:${link}`, link],
  ['a link with a mark typed at its end', `${link}.`, `${link}.`],
  ['a link holding another link', `http://${H}/get.php?next=http://baska.ornek.invalid/x`, `http://${H}/get.php?next=http://baska.ornek.invalid/x`],
  ['a word being typed', 'http:/', 'http:/'],
]

// Every single-character insert or delete in the visible text of a hidden link, carried over by
// typeInto as the field does it, must keep the account out of sight (an edit that cannot do that
// starts a new link). Typing on at the very end is how a link is typed in, so it is left out.
const edited = [
  `http://${H}/get.php?username=${U}&password=${P}&type=m3u_plus&output=ts`,
  `http://${H}/playlist/${U}/${P}/m3u_plus?output=ts`,
  `http://${H}/live/${U}/${P}/12345.ts`,
  `http://${H}/${U}/${P}/12345.ts`,
  `http://${H}/${U}/${P}/12345.m3u8`,
  `http://${H}/${U}/${P}/1.m3u`,
  `http://${H}/${U}/${P}`,
  `http://${H}/${U}/${P}/x`,
  `http://${U}:${P}@${H}/get.php?type=m3u`,
  `tv.ornek.invalid/${U}/${P}/1.ts`,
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
for (const [what, text, want] of kept) {
  const got = linkOf(text)
  check(got === want, `kept: ${what} -> ${JSON.stringify(got)}`)
}
for (const real of edited) {
  const shown = maskPlaylistLink(real)
  const shows = []
  let tried = 0
  for (let at = 0; at <= shown.length; at += 1) {
    const edits = at < shown.length ? ['/', 'x', '1', '.', '?', '&', ''] : ['']
    for (const typed of edits) {
      // An insert at `at`, or (typed '') Backspace with the caret after `at`.
      if (!typed && at >= shown.length) continue
      const after = typed ? shown.slice(0, at) + typed + shown.slice(at) : shown.slice(0, at) + shown.slice(at + 1)
      const caret = typed ? at : at + 1
      const out = maskPlaylistLink(typeInto(real, after, caret, caret))
      tried += 1
      if (out.indexOf(U) >= 0 || out.indexOf(P) >= 0) shows.push(`${typed ? `${JSON.stringify(typed)} typed` : 'Backspace'} at ${caret}: ${JSON.stringify(out)}`)
    }
  }
  check(shows.length === 0, `edited: ${JSON.stringify(shown)}, ${tried} edits${shows.length ? `, ${shows.length} show the account, e.g. ${shows[0]}` : ''}`)
}

// Typing on at the end, key by key, keeps the account hidden at every step. Left out: a bare
// /<user>/<password> with a list name typed after it is the same text as a plain list
// (/iptv/ulkeler/a.m3u), which has to stay readable.
for (const start of edited.filter((link) => !/\/Gizli42x(\/x)?$/.test(link))) {
  for (const tail of ['/a.m3u', '.m3u', '/get.php', '?x=1']) {
    let real = start
    let step = ''
    for (const key of tail) {
      const before = maskPlaylistLink(real)
      real = typeInto(real, before + key, before.length, before.length)
      step = maskPlaylistLink(real)
      if (step.indexOf(U) >= 0 || step.indexOf(P) >= 0) break
    }
    check(step.indexOf(U) < 0 && step.indexOf(P) < 0 && real === start + tail, `typed on: ${JSON.stringify(tail)} after ${JSON.stringify(maskPlaylistLink(start))} -> ${JSON.stringify(step)}`)
  }
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
