# Kurulum (yaklaşık yarım saat)

## 1. Cloudflare
Panelde **R2**'yi bir kez etkinleştirin (kart isteyebilir). Sonra proje klasöründe:

    npm install
    npx wrangler login
    npx wrangler d1 create emanet            # çıkan database_id'yi wrangler.jsonc'ye yazın
    npx wrangler r2 bucket create emanet-bekleyen
    npm run deploy                           # adresi not edin: https://emanet.HESAP.workers.dev
    npx wrangler secret put APP_SECRET       # en az 32 karakter rastgele metin
    npx wrangler secret put SETUP_KEY        # ilk yönetici için tek kullanımlık anahtar

**APP_SECRET'i güvenli bir yerde saklayın.** Kaybolur veya değişirse bütün şifreler ve Google bağlantısı geçersiz olur. Gizli değerleri sohbete veya GitHub'a yazmayın.

Adresi açıp ilk yönetici hesabını oluşturun, sonra `npx wrangler secret delete SETUP_KEY`.

## 2. Google
1. console.cloud.google.com adresinde "Emanet" projesi açın, **Google Drive API**'yi etkinleştirin.
2. OAuth izin ekranı: kullanıcı türü **External**, izin yalnızca `.../auth/drive.file`.
3. Yayın durumunu **In production** yapın. "Testing" kalırsa bağlantı 7 günde bir düşer.
4. Kimlik bilgisi: **OAuth client ID → Web application**. Yönlendirme adresi:
   `https://emanet.HESAP.workers.dev/api/google/callback`
5. `npx wrangler secret put GOOGLE_CLIENT_ID` ve `npx wrangler secret put GOOGLE_CLIENT_SECRET`
6. Uygulamada **Yönetim → Google Drive → Bağla**. Caminin Google hesabını seçin.

Uygulama Drive'da kendi `Emanet` klasörünü açar. Klasörü elle taşıyabilirsiniz.

## 3. Açılış denemesi
- [ ] Telefondan 1 fotoğraf yükle, onayla, Drive'da gör
- [ ] Telefondan yaklaşık 300 MB video yükle; ortasında interneti kapatıp aç; onayla; Drive'da oynat
- [ ] Bir dosya sil, Drive çöpünde gör, geri al
- [ ] Bir hafta sonra yeniden onay ver (Google bağlantısı duruyor mu)
