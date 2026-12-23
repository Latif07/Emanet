# Toplantılar (tutanaklar)

Ana sayfadaki **Tutanak yaz**, **Kararlar** ve **Arşiv** düğmeleri. Alt sekme yoktur; her ekrandan "Ana sayfa" düğmesiyle veya telefonun geri tuşuyla dönülür. Hesaplar, birimler ve yönetim dosya tarafıyla ortaktır.

## Kapsam
- Yönetici tutanağı yazarken "Yönetim Kurulu (YK)" hazır seçilidir (bütün birimleri ilgilendiren toplantı); isterse bir birim seçer. Birim kullanıcısı yalnız kendi birimine yazar.
- Her kararın birimi ayrıca seçilebilir ("Hangi birim?"). YK tutanağında varsayılan "Genel", birim tutanağında o birim. Gündemde birim adı yalnız yazı olarak geçer.
- Açık her hesap tutanak yazar: tarih, YK veya birim, katılanlar, gündem, notlar, kararlar (metin, sorumlu, son tarih, açık/yapıldı).
- Yazarken taslak telefonda saklanır.
- Tutanak yönetici onaylayınca yayınlanır. Yönetici sebep yazarak geri çevirebilir; yazan düzeltip yeniden gönderir.
- "Kararlar": onaylanmış tutanakların kararları, aramalı. "Açık" ve "Yapılan" süzgeçleri var; gecikenler vurgulanır.
- PDF: tutanak ekranında "PDF / Yazdır"; telefonun yazdırma ekranından PDF olarak kaydedilir.

## Kim ne görür
| | Yazan | Aynı birim | Başka birim | Yönetici |
|---|---|---|---|---|
| Onaylanmamış tutanak | görür, düzeltir | görmez | görmez | görür, düzeltir, onaylar, geri çevirir |
| Onaylı tutanağın tamamı | birimindeyse okur | okur | görmez | okur, düzeltir |
| Onaylı tutanağın kararları | görür | görür | **görür** | görür |
| Yapıldı / yeniden aç | birimindeyse | evet | yalnız karar kendi birimineyse | evet |

"Aynı birim" tutanağın birimidir. **YK tutanağının tamamını yalnız yöneticiler okur** (yazan yönetici değilse onaydan önce o da). Bir karar birime verilince o birim kararı görür, işaretler; tutanağın metnini göremez.

Başka birimler karardan yalnız şunları görür: karar metni, sorumlu, son tarih, durum, birim (kararın birimi; yoksa tutanağınki veya YK), toplantı tarihi. Ana sayfadaki geciken sayısı ve birim adıyla arama da bu birime bakar.
Arama da yalnız karar metni, sorumlu ve birim adında yapılır. **Gizli kalması gereken bilgi karar metnine yazılmamalı.**

## Kararlar (değiştirilebilir)
| Konu | Karar | Neden |
|---|---|---|
| Onaylı tutanağı düzeltme | Yalnız yönetici; onaylı kalır, kayıt defterine yazılır | Yayınlanmış metin yazanın elinde değişmesin, kararlar listeden kaybolmasın |
| Yöneticinin kendi tutanağı | O da onaydan geçer (kendisi onaylayabilir) | Tek kural |
| Onay sırasında değişiklik | Yönetici yalnız ekranda gördüğü hâli onaylar | Okunmamış metin yayınlanmasın |
| Geri çevirme sebebi | Zorunlu | Yazan neyi düzelteceğini bilsin |
| Sorumlu ve son tarih | İsteğe bağlı | Her kararın tarihi olmayabilir |
| Yönetim Kurulu | `units` tablosunda tek özel satır (`board=1`); hesap, dosya, rapor ve birim yönetiminde yoktur | Tutanak bir birime yazılmaya zorlanmasın |
| Silme | Yalnız yönetici; kayıt veritabanında gizli durur | Yanlış onaylanan tutanak kaldırılabilsin, iz kalsın |
| PDF | Tarayıcının yazdırması | Ek kütüphane yok, güvenlik kuralı (CSP) aynı kalır |
| Sınırlar | 50 karar; karar 1000, katılanlar 3000, gündem 5000, notlar 10000 karakter | Ücretsiz plan |

## Sonraya bırakılanlar
Hatırlatma ve bildirim; eski telefon uygulamasının yedeklerini içeri alma; raporda logo ve görev listesiyle yoklama.

## Yayın
`migrations/` altındaki dosyalar (son: `0004_board.sql`) canlı veritabanına uygulanmalı. 0004 uygulanmadan yeni sürüm yayınlanırsa dosya tarafı çalışır, tutanak ve karar ekranları hata verir. `npm run deploy` bunu kendisi yapar. Yalnız `wrangler deploy` çalıştıran bir otomatik yayın varsa önce:

    npx wrangler d1 migrations apply emanet --remote
