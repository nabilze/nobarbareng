# NobarBareng

Website streaming dan katalog film bergaya neo-brutalism, dibuat sebagai proyek kelompok mata kuliah Pemrograman Berbasis Platform.

## Fitur

- Daftar film per genre dan pencarian
- Pemutar video (file lokal atau YouTube) dengan lanjutkan menonton
- Watchlist, riwayat, dan film ditonton terbanyak
- Ulasan, rating, dan notifikasi
- Jadwal episode
- Rekomendasi film acak (React)
- Panel admin untuk mengelola film

## Teknologi

- **Frontend:** HTML, CSS, JavaScript, React 18 (lewat CDN)
- **Backend:** Node.js, Express
- **Database:** MySQL / MariaDB (XAMPP)

## Cara Menjalankan

1. Pasang [Node.js](https://nodejs.org) dan XAMPP, lalu nyalakan MySQL.
2. Clone repo ini:
   ```bash
   git clone https://github.com/nabilze/nobarbareng.git
   cd nobarbareng
   ```
3. Di phpMyAdmin, buat database `nobarbareng_db`, lalu impor `nobarbareng_db.sql`.
4. Pasang dependensi dan jalankan server:
   ```bash
   npm install
   npm start
   ```
5. Buka http://localhost:3000

Panduan lengkap ada di [panduan_instalasi_nobarbareng.md](panduan_instalasi_nobarbareng.md).

## Kontributor

- [nabilze](https://github.com/nabilze)
- [IGOR100125](https://github.com/IGOR100125)
- [ranggaalvian](https://github.com/ranggaalvian)

## Catatan

Proyek ini dibuat untuk keperluan belajar. Poster, logo, dan trailer film adalah milik pemegang hak cipta masing-masing.
