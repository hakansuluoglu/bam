# Sesli asistandan Bam'i kullanmak

Bu not, bir sesli asistana ya da ev otomasyonuna "televizyonda şu kanalı aç" yeteneğini ekleyecek
kişi (ya da ajan) içindir. Bam tarafında yapılacak bir şey yok; asistan yalnızca aşağıdaki çağrıyı yapar.

## Adres

Bam 8780 portunda çalışır. Asistan Bam'e ev ağındaki adresinden ulaşır: `http://<sunucu>:8780`
(aynı makinede çalışıyorsa `http://127.0.0.1:8780`). Aşağıdaki örnekler bu ikincisini kullanır.
Oturum açma, anahtar ya da başlık gerekmez.

## Kanal açma

Kullanıcının söylediği kanal adını olduğu gibi gönderin; yazımı düzeltmek, sayıları rakama
çevirmek ya da "aç", "lütfen" gibi sözcükleri ayıklamak Bam'in işidir.

```
POST http://127.0.0.1:8780/api/play
Content-Type: application/json

{ "query": "beinsport 1 raw", "device": "tv" }
```

Yanıtta her zaman `say` alanı bulunur: kullanıcıya söylenecek hazır Türkçe cümle. Asistan bu
cümleyi seslendirir, sonra duruma göre şunu yapar:

| Yanıt | Anlamı | Asistan ne yapar |
|---|---|---|
| 200, `delivered: true` | Televizyondaki uygulama açıktı, kanal değişti. | `say` cümlesini söyler. |
| 200, `launched: true` | Uygulama kapalıydı, Bam kendisi başlattı; kanal açılıyor. | `say` cümlesini söyler. |
| 200, `needsLaunch: true` | Televizyon kapalı ya da Bam uygulamayı başlatamıyor. Komut 3 dakika bekler. | Televizyonu açar, `app` alanındaki adla ("Bam") uygulamayı başlatır. Uygulama açılır açılmaz kanal kendiliğinden başlar; ikinci bir çağrı gerekmez. |
| 200, `delivered`, `launched` ve `needsLaunch` üçü de `false` | Bam televizyondan silinmiş (LG, Developer Mode kapanınca uygulamayı da kaldırır). Başlatmak işe yaramaz. | `say` cümlesini söyler ("Bam televizyondan silinmiş; telefondan yeniden kurmak gerekiyor."). Uygulamayı başlatmaya çalışmaz; televizyonu açmak da kanalı getirmez. |
| 404 | Böyle bir kanal bulunamadı. | `say` cümlesini söyler. |
| 409, `code: "ambiguous"` | Söylenen ad iki ya da daha çok kanala aynı ölçüde uyuyor; hiçbir şey açılmadı. | `say` cümlesiyle hangisi olduğunu sorar. Yanıt gelince `choices` içindeki `channelId` ile yeniden çağırır: `{ "channelId": "sinema-tv-2", "device": "tv" }`. |

Uygulama açıkken çağrı bir iki saniye içinde yanıtlanır (Bam, ekranın komutu aldığını
doğrulamasını bekler). Bam uygulamayı kendisi başlatıyorsa 2-4 saniye, televizyon geç yanıt
veriyorsa 15 saniyeyi aşabilir; zaman aşımını 20 saniye seçin.

Kanalın belli bir sürümü istenirse ("raw", "4k", "fhd") ad ile birlikte söylenmesi yeter;
söylenmezse hanenin son seçtiği sürüm açılır.

## Durdurma ve diğer komutlar

```
POST http://127.0.0.1:8780/api/control
Content-Type: application/json

{ "action": "stop", "device": "tv" }
```

`action` şunlardan biri olabilir: `stop`, `pause`, `resume`, `toggle`, `next` (sonraki kanal),
`prev` (önceki kanal), `reload`, `seek` (filmlerde; `value` saniye cinsinden, `0` baştan başlatır).

Ses düzeyi Bam'in işi değildir; asistan bunu televizyonun kendisinden yönetir.

## Televizyonda şu an ne açık

```
GET http://127.0.0.1:8780/api/devices
```

Listedeki `kind: "tv"` olan kaydın `online` ve `state` alanları, uygulamanın açık olup olmadığını
ve o anda neyin oynadığını (`state.item.name`, `state.status`) verir.

## Denemek için

Sunucu üzerinde, televizyon açıkken:

```
curl -s -X POST http://127.0.0.1:8780/api/play \
  -H 'content-type: application/json' \
  -d '{"query":"trt 1","device":"tv"}'
```

Bütün alanların tam tanımı `docs/api.md` dosyasındadır (İngilizce).
