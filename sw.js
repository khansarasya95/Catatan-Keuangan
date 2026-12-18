// Ubah angka versi ini (misalnya v2, v3) setiap kali Anda melakukan update besar
const CACHE_NAME = 'keuangan-app-v1';

// 1. Saat Service Worker baru diinstal: langsung aktif tanpa menunggu
self.addEventListener('install', (event) => {
  self.skipWaiting();
});

// 2. Saat aktif: hapus SEMUA cache versi lama secara otomatis
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames.map((name) => {
          if (name !== CACHE_NAME) {
            return caches.delete(name);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

// 3. Strategi Network First: Selalu ambil versi terbaru dari internet (GitHub)
self.addEventListener('fetch', (event) => {
  // Jangan cache request POST atau panggilan API ke Google Apps Script
  if (event.request.method !== 'GET' || event.request.url.includes('script.google.com')) {
    return;
  }

  event.respondWith(
    fetch(event.request)
      .then((networkResponse) => {
        // Jika berhasil ambil dari internet, simpan salinan terbarunya ke cache
        const responseClone = networkResponse.clone();
        caches.open(CACHE_NAME).then((cache) => {
          cache.put(event.request, responseClone);
        });
        return networkResponse;
      })
      .catch(() => {
        // Jika sedang offline / gagal koneksi, gunakan data dari cache
        return caches.match(event.request);
      })
  );
});
