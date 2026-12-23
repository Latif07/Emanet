# Kararlar

## Onaylanan gereksinimler
Birim kullanıcısı yalnız kendi birimini görür. Yönetici hepsini görür, hesap açar, kapatır, şifre sıfırlar. Yükleme yönetici onayından sonra Drive'a gider. Drive düzeni önce yıl, sonra birim. Onaylanmayan dosya 30 günde silinir. Aynı içerikte uyarı: vazgeç, ikisi de kalsın, yerine koy. Silinen Drive çöpüne gider. Silme varsa akşam 20:00'den sonra uygulamada özet çıkar.

## Geliştirirken alınan kararlar (değiştirilebilir)
| Konu | Karar | Neden |
|---|---|---|
| Altyapı | Cloudflare Workers, D1; dosyalar Drive'da | Kullanıcıya Google hesabı gerekmez; ödeme bilgisi istemez (R2 istiyordu) |
| Google izni | Yalnız `drive.file` | Hassas olmayan izin; uygulama Drive'daki diğer dosyaları göremez |
| Fotoğraf | Aslı değiştirilmez | "Ayarlarını bozmayalım" isteği |
| Silme yetkisi | Kişi kendi yüklediğini, yönetici hepsini | Kimse başkasının dosyasını silemesin |
| Aynı dosya kontrolü | Aynı birim içinde | Başka birimin dosyası sızmasın |
| Yıl | Faaliyet tarihine göre | Ocakta yüklenen aralık fotoğrafı doğru yıla gitsin |
| En büyük dosya | 1 GB | `wrangler.jsonc` içinden değişir |
| Bekleme alanı | Drive `Onay Bekleyen`, 9 GB'ta durur | Caminin Drive kotası dolmasın. Cami hesabına girebilen herkes bekleyenleri görür |

## Toplantıda eklenenler (yapıldı)
Toplu onay, sebep yazarak geri çevirme, bekleme alanı göstergesi, süresi dolacak dosya uyarısı, arama, çöpten geri alma, ana ekrana eklenebilir simge, koyu tema.

## Sonraya bırakılanlar
1. Pilot: bir birimle iki hafta deneme.
2. Telefona bildirim: yöneticiye yeni dosya, birime ay sonu hatırlatması.
3. Yıl sonu faaliyet raporu (birim birim PDF).
4. Başka camilere satış: çoklu kurum desteği, marka ve alan adı kontrolü, Google marka doğrulaması, veri koruma metinleri (UK GDPR; fotoğraflarda çocuk olabilir).
