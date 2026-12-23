# Toplantılar (tutanaklar)

Ana sayfadaki **Tutanak yaz**, **Kararlar** ve **Arşiv** düğmeleri. Alt sekme yoktur; her ekrandan "Ana sayfa" düğmesiyle veya telefonun geri tuşuyla dönülür. Hesaplar, birimler ve yönetim dosya tarafıyla ortaktır.

## Kapsam
- Açık her hesap tutanak yazar: tarih, birim, katılanlar, gündem, notlar, kararlar (metin, sorumlu, son tarih, açık/yapıldı).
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
| Yapıldı / yeniden aç | birimindeyse | evet | hayır | evet |

Başka birimler karardan yalnız şunları görür: karar metni, sorumlu, son tarih, durum, birim, toplantı tarihi.
Arama da yalnız karar metni, sorumlu ve birim adında yapılır. **Gizli kalması gereken bilgi karar metnine yazılmamalı.**

## Kararlar (değiştirilebilir)
| Konu | Karar | Neden |
|---|---|---|
| Onaylı tutanağı düzeltme | Yalnız yönetici; onaylı kalır, kayıt defterine yazılır | Yayınlanmış metin yazanın elinde değişmesin, kararlar listeden kaybolmasın |
| Yöneticinin kendi tutanağı | O da onaydan geçer (kendisi onaylayabilir) | Tek kural |
| Onay sırasında değişiklik | Yönetici yalnız ekranda gördüğü hâli onaylar | Okunmamış metin yayınlanmasın |
| Geri çevirme sebebi | Zorunlu | Yazan neyi düzelteceğini bilsin |
| Sorumlu ve son tarih | İsteğe bağlı | Her kararın tarihi olmayabilir |
| Silme | Yalnız yönetici; kayıt veritabanında gizli durur | Yanlış onaylanan tutanak kaldırılabilsin, iz kalsın |
| PDF | Tarayıcının yazdırması | Ek kütüphane yok, güvenlik kuralı (CSP) aynı kalır |
| Sınırlar | 50 karar; karar 1000, katılanlar 3000, gündem 5000, notlar 10000 karakter | Ücretsiz plan |

## Sonraya bırakılanlar
Hatırlatma ve bildirim; eski telefon uygulamasının yedeklerini içeri alma; raporda logo ve görev listesiyle yoklama.

## Yayın
`migrations/0002_minutes.sql` canlı veritabanına uygulanmalı. `npm run deploy` bunu kendisi yapar. Yalnız `wrangler deploy` çalıştıran bir otomatik yayın varsa önce:

    npx wrangler d1 migrations apply emanet --remote
