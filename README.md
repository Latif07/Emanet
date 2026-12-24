# Emanet

## Bu proje ne?

**Cami birimlerinin rapor, fotoğraf ve videolarını yönetici onayıyla caminin Google Drive hesabında arşivler.**

- **Kimin için:** Cami birimleri ve yöneticisi
- **Durum:** Geliştiriliyor. Sıradaki adım bir birimle iki haftalık deneme.

Birimlerin rapor, fotoğraf ve videolarını yönetici onayıyla caminin Google Drive hesabında arşivleyen telefon öncelikli web uygulaması.

- Kurulum: [docs/KURULUM.md](docs/KURULUM.md)
- Toplantı tutanakları: [docs/toplantilar.md](docs/toplantilar.md)
- Kararlar ve yol haritası: [docs/KARARLAR.md](docs/KARARLAR.md)

Akış: telefon → doğrudan Drive `Emanet / Bekleyen` (en çok 30 gün) → yönetici onayı → Drive `Emanet / yıl / birim`. Geri çevrilen veya 30 günde onaylanmayan dosya Drive çöpüne gider. Cloudflare için ödeme kartı gerekmez.

**Toplantılar:** herkes tutanak yazar, yönetici onaylayınca yayınlanır. Kararları bütün hesaplar görür; tutanağın tamamını yalnız o birim ve yönetici okur.

    npm install
    cp .dev.vars.example .dev.vars   # değerleri doldurun
    npm run dev
    npm test                         # bütün testler + kapsama (%90 altında başarısız); BIG_MB=300: 300 MB video denemesi
    npm run test:e2e                 # yalnız uçtan uca testler (wrangler üzerinde)

Kapsama ölçümü için `npm --prefix test install` ve `npx --prefix test playwright install chromium` gerekir.

`src/index.js` API, `src/minutes.js` toplantı tutanakları, `src/drive.js` Google Drive, `public/` arayüz, `migrations/` veritabanı, `test/` testler (Google taklidiyle): `e2e.mjs` API akışları, `api.mjs` yetki ve hata yolları, `ui.mjs` tarayıcı testleri.
