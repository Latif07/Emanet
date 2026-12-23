# Emanet

## Bu proje ne?

**Cami birimlerinin rapor, fotoğraf ve videolarını yönetici onayıyla caminin Google Drive hesabında arşivler.**

- **Kimin için:** Cami birimleri ve yöneticisi
- **Durum:** Geliştiriliyor. Sıradaki adım bir birimle iki haftalık deneme.

Birimlerin rapor, fotoğraf ve videolarını yönetici onayıyla caminin Google Drive hesabında arşivleyen telefon öncelikli web uygulaması.

- Kurulum: [docs/KURULUM.md](docs/KURULUM.md)
- Kararlar ve yol haritası: [docs/KARARLAR.md](docs/KARARLAR.md)

Akış: telefon → Drive `Emanet / Onay Bekleyen` (en çok 30 gün) → yönetici onayı → Drive `Emanet / yıl / birim`

    npm install
    cp .dev.vars.example .dev.vars   # değerleri doldurun
    npm run dev
    npm test                         # BIG_MB=300 npm test: 300 MB video denemesi

`src/index.js` API, `src/drive.js` Google Drive, `public/` arayüz, `migrations/` veritabanı, `test/` uçtan uca testler (Google taklidiyle).
