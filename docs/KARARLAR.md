# Kararlar

## Onaylanan gereksinimler
Birim kullanıcısı yalnız kendi birimini görür. Yönetici hepsini görür, hesap açar, kapatır, şifre sıfırlar. Yükleme yönetici onayından sonra Drive arşivine gider (bekleyenler Drive'da ayrı bir klasörde durur; aşağıya bakın). Drive düzeni önce yıl, sonra birim. Onaylanmayan dosya 30 günde silinir. Aynı içerikte uyarı: vazgeç, ikisi de kalsın, yerine koy. Silinen Drive çöpüne gider. Silme varsa akşam 20:00'den sonra uygulamada özet çıkar.

## Geliştirirken alınan kararlar (değiştirilebilir)
| Konu | Karar | Neden |
|---|---|---|
| Altyapı | Cloudflare Workers, D1 | Kullanıcıya Google hesabı gerekmez; ücretsiz planda kart istenmez |
| Bekleyen dosyalar | Telefondan doğrudan Drive'daki `Emanet / Bekleyen` klasörüne (R2 kaldırıldı) | Cloudflare'e ödeme kartı verilmek istenmedi. Sonucu aşağıda |
| Önizlemeler | D1'de (en çok 200 KB) | R2 yok |
| Google izni | Yalnız `drive.file` | Hassas olmayan izin; uygulama Drive'daki diğer dosyaları göremez |
| Fotoğraf | Aslı değiştirilmez | "Ayarlarını bozmayalım" isteği |
| Silme yetkisi | Kişi kendi yüklediğini, yönetici hepsini | Kimse başkasının dosyasını silemesin |
| Aynı dosya kontrolü | Aynı birim içinde | Başka birimin dosyası sızmasın |
| Yıl | Faaliyet tarihine göre | Ocakta yüklenen aralık fotoğrafı doğru yıla gitsin |
| En büyük dosya | 1 GB | `wrangler.jsonc` içinden değişir |
| Bekleme alanı | 9 GB'ta veya Drive dolunca durur | Onaylanmamış dosyalar caminin Drive'ını doldurmasın; `MAX_WAITING_MB` ile değişir |

## R2 yerine Drive'daki Bekleyen klasörü: sonuçları
- **Caminin Drive hesabına girebilen herkes, onaylanmamış dosyaları da görür.** Onay, arşive kabul kapısıdır; Drive hesabına karşı gizlilik sağlamaz.
- Google Drive bağlı değilse (veya izin iptal edildiyse) hiç dosya yüklenemez.
- Başka bir Google hesabı bağlanırsa eski hesaptaki bekleyen dosyalar onaylanamaz; hesap değiştirmeden önce bekleyenleri sonuçlandırın.
- Telefon dosyayı Google'a doğrudan gönderir; sunucu Drive bilgisini (klasör, boyut, kayıt işareti) doğrulamadan dosyayı onaya düşürmez. Yükleme adresi yalnız yükleyene verilir ve Google anahtarı içermez.
- Geri çevrilen ve süresi dolan dosyalar Drive çöpüne gider; Google çöpü 30 gün sonra boşaltır. Çöptekiler de o süre boyunca Drive alanı tutar.
- Temizlik saat başı küçük gruplar halinde çalışır (ücretsiz plan sınırları).

## Toplantıda eklenenler (yapıldı)
Toplu onay, sebep yazarak geri çevirme, bekleme alanı göstergesi, süresi dolacak dosya uyarısı, arama, çöpten geri alma, ana ekrana eklenebilir simge, koyu tema.

## Sonraya bırakılanlar
1. Pilot: bir birimle iki hafta deneme.
2. Telefona bildirim: yöneticiye yeni dosya, birime ay sonu hatırlatması.
3. Yıl sonu faaliyet raporu (birim birim PDF).
4. Başka camilere satış: çoklu kurum desteği, marka ve alan adı kontrolü, Google marka doğrulaması, veri koruma metinleri (UK GDPR; fotoğraflarda çocuk olabilir).

## Veri kaybına karşı
- Geri alınamayan işlemlerden önce uyarı gösterilir. "Kayıtları indir" (`public/export.js`) hesabın görebildiği kayıtları tek HTML dosyasına yazar; yalnız mevcut okuma çağrılarını kullanır. Dosyaların kendisi (fotoğraf, video) dahil değildir; içe aktarma ve şifre kurtarma yoktur.
