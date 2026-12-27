const express = require('express');
const mysql = require('mysql2/promise');
const crypto = require('crypto');
const path = require('path');

const multer = require('multer');
const fs = require('fs');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const db = mysql.createPool({
    host: 'localhost',
    user: 'root',
    password: '',
    database: 'nobarbareng_db',
    waitForConnections: true,
    connectionLimit: 10
});

const hashPwd = (pw) => crypto.createHash('sha256').update(pw).digest('hex');

async function addNotification(userId, type, title, message, filmId = null, episodeId = null, replyId = null) {
    await db.query(`
        INSERT INTO notifications (user_id, type, title, message, film_id, episode_id, reply_id)
        VALUES (?, ?, ?, ?, ?, ?, ?)
    `, [userId, type, title, message, filmId, episodeId, replyId]);
}

// Middleware Verifikasi Role Admin
async function requireAdmin(req, res, next) {
    const adminId = req.headers['x-user-id'];
    if (!adminId) return res.status(401).json({ error: 'Akses ditolak. Header user tidak ditemukan.' });
    try {
        const [rows] = await db.query('SELECT role FROM users WHERE id = ?', [adminId]);
        if (!rows.length || rows[0].role !== 'admin') {
            return res.status(403).json({ error: 'Terlarang. Hanya Admin yang dapat mengelola data film.' });
        }
        next();
    } catch (err) {
        res.status(500).json({ error: 'Gagal memverifikasi hak akses admin.' });
    }
}

async function requireUser(req, res, next) {
    const userId = req.headers['x-user-id'];
    if (!userId) return res.status(401).json({ error: 'Silakan masuk terlebih dahulu.' });
    try {
        const [rows] = await db.query('SELECT id FROM users WHERE id = ?', [userId]);
        if (!rows.length) return res.status(401).json({ error: 'Akun tidak ditemukan. Silakan masuk kembali.' });
        req.userId = Number(rows[0].id);
        next();
    } catch (err) {
        res.status(500).json({ error: 'Gagal memverifikasi akun.' });
    }
}

// 1. Autentikasi (Register & Login mengembalikan role)
app.post('/api/auth/register', async(req, res) => {
    const { name, email, password } = req.body;
    if (!name || !email || !password || password.length < 6) {
        return res.status(400).json({ error: 'Nama, email valid, dan sandi minimal 6 karakter wajib diisi.' });
    }
    try {
        const [result] = await db.query(
            'INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)', [name.trim(), email.trim().toLowerCase(), hashPwd(password), 'user']
        );
        res.json({ id: result.insertId, name: name.trim(), email: email.trim().toLowerCase(), role: 'user' });
    } catch (err) {
        if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Email sudah terdaftar.' });
        res.status(500).json({ error: 'Gagal mendaftarkan pengguna.' });
    }
});

app.post('/api/auth/login', async(req, res) => {
    const { email, password } = req.body;
    try {
        const [rows] = await db.query(
            'SELECT id, name, email, role FROM users WHERE email = ? AND password_hash = ?', [email.trim().toLowerCase(), hashPwd(password)]
        );
        if (!rows.length) return res.status(401).json({ error: 'Email atau kata sandi salah.' });
        res.json(rows[0]);
    } catch (err) {
        res.status(500).json({ error: 'Kesalahan server saat login.' });
    }
});

// 2. Ambil Genre
app.get('/api/genres', async(req, res) => {
    try {
        const [rows] = await db.query('SELECT id, name FROM genres ORDER BY name ASC');
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: 'Gagal memuat genre.' });
    }
});

app.get('/api/episodes', async(req, res) => {
    try {
        const [rows] = await db.query(`
            SELECT e.id, e.film_id, f.title AS film_title, e.season_number, e.episode_number,
                   e.title, e.release_at
            FROM episodes e
            JOIN films f ON f.id = e.film_id
            ORDER BY e.release_at ASC, e.season_number ASC, e.episode_number ASC
        `);
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: 'Gagal memuat jadwal episode.' });
    }
});

app.get('/api/notifications', requireUser, async(req, res) => {
    try {
        const [[count]] = await db.query(
            'SELECT COUNT(*) AS unread_count FROM notifications WHERE user_id = ? AND is_read = 0',
            [req.userId]
        );
        const [notifications] = await db.query(`
            SELECT id, type, title, message, film_id, episode_id, reply_id, is_read, created_at
            FROM notifications
            WHERE user_id = ?
            ORDER BY created_at DESC, id DESC
            LIMIT 50
        `, [req.userId]);
        res.json({ notifications, unread_count: Number(count.unread_count) });
    } catch (err) {
        res.status(500).json({ error: 'Gagal memuat notifikasi.' });
    }
});

app.put('/api/notifications/read', requireUser, async(req, res) => {
    try {
        await db.query('UPDATE notifications SET is_read = 1 WHERE user_id = ?', [req.userId]);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: 'Gagal memperbarui notifikasi.' });
    }
});

// 3. READ: Ambil Semua Film
app.get('/api/films', async(req, res) => {
    try {
        const query = `
            SELECT 
                f.id, f.title, f.genre_id, g.name AS genre, f.release_year, f.duration_minutes,
                f.poster_url, f.backdrop_url, f.video_url, f.synopsis, f.base_views,
                COALESCE(ROUND(AVG(r.rating), 1), 0.0) AS avg_rating,
                COUNT(DISTINCT r.id) AS total_reviews,
                (f.base_views + COALESCE(SUM(w.watch_count), 0)) AS total_views
            FROM films f
            JOIN genres g ON f.genre_id = g.id
            LEFT JOIN reviews r ON f.id = r.film_id
            LEFT JOIN watch_history w ON f.id = w.film_id
            GROUP BY f.id
            ORDER BY f.id DESC
        `;
        const [rows] = await db.query(query);
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: 'Gagal memuat katalog film.' });
    }
});

// 4. CREATE (Admin): Tambah Film Baru
app.post('/api/films', requireAdmin, async(req, res) => {
    const { title, genre_id, release_year, duration_minutes, poster_url, video_url, synopsis, base_views, backdrop_url } = req.body;
    if (!title || !genre_id || !release_year || !duration_minutes || !poster_url || !video_url || !synopsis) {
        return res.status(400).json({ error: 'Semua field wajib diisi.' });
    }
    if (!Number.isInteger(Number(release_year)) || !Number.isInteger(Number(duration_minutes)) || Number(duration_minutes) < 1) {
        return res.status(400).json({ error: 'Tahun rilis dan durasi tidak valid.' });
    }
    try {
        const [result] = await db.query(
            `INSERT INTO films (title, genre_id, release_year, duration_minutes, poster_url, video_url, synopsis, base_views, backdrop_url)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, [title.trim(), genre_id, release_year, duration_minutes, poster_url.trim(), video_url.trim(), synopsis.trim(), Number(base_views) || 0, backdrop_url?.trim() || null]
        );
        res.json({ id: result.insertId, message: 'Film berhasil ditambahkan.' });
    } catch (err) {
        res.status(500).json({ error: 'Gagal menambahkan film ke database.' });
    }
});

// 5. UPDATE (Admin): Ubah Data Film
app.put('/api/films/:id', requireAdmin, async(req, res) => {
    const { title, genre_id, release_year, duration_minutes, poster_url, video_url, synopsis, base_views, backdrop_url } = req.body;
    if (!title?.trim() || !genre_id || !release_year || !duration_minutes || !poster_url?.trim() || !video_url?.trim() || !synopsis?.trim()) {
        return res.status(400).json({ error: 'Semua field wajib diisi.' });
    }
    if (!Number.isInteger(Number(release_year)) || !Number.isInteger(Number(duration_minutes)) || Number(duration_minutes) < 1) {
        return res.status(400).json({ error: 'Tahun rilis dan durasi tidak valid.' });
    }
    try {
        const [result] = await db.query(
            `UPDATE films SET 
                title = ?, genre_id = ?, release_year = ?, duration_minutes = ?,
                poster_url = ?, video_url = ?, synopsis = ?, base_views = ?, backdrop_url = ?
             WHERE id = ?`, [title.trim(), genre_id, release_year, duration_minutes, poster_url.trim(), video_url.trim(), synopsis.trim(), Number(base_views) || 0, backdrop_url?.trim() || null, req.params.id]
        );
        if (result.affectedRows === 0) return res.status(404).json({ error: 'Film tidak ditemukan.' });
        res.json({ message: 'Data film berhasil diperbarui.' });
    } catch (err) {
        res.status(500).json({ error: 'Gagal memperbarui film.' });
    }
});

// 6. DELETE (Admin): Hapus Film
app.delete('/api/films/:id', requireAdmin, async(req, res) => {
    try {
        const [result] = await db.query('DELETE FROM films WHERE id = ?', [req.params.id]);
        if (result.affectedRows === 0) return res.status(404).json({ error: 'Film tidak ditemukan.' });
        res.json({ message: 'Film berhasil dihapus.' });
    } catch (err) {
        res.status(500).json({ error: 'Gagal menghapus film.' });
    }
});

// 7. Reviews & Rating
app.get('/api/films/:id/reviews', async(req, res) => {
    try {
        const [rows] = await db.query(`
            SELECT r.id, r.user_id, u.name AS user_name, r.rating, r.comment, r.updated_at
            FROM reviews r
            JOIN users u ON r.user_id = u.id
            WHERE r.film_id = ?
            ORDER BY r.updated_at DESC
        `, [req.params.id]);
        if (rows.length) {
            const reviewIds = rows.map(review => review.id);
            const [replies] = await db.query(`
                SELECT rr.id, rr.review_id, rr.user_id, u.name AS user_name, rr.comment, rr.created_at
                FROM review_replies rr
                JOIN users u ON u.id = rr.user_id
                WHERE rr.review_id IN (?)
                ORDER BY rr.created_at ASC, rr.id ASC
            `, [reviewIds]);
            const repliesByReview = new Map();
            for (const reply of replies) {
                if (!repliesByReview.has(reply.review_id)) repliesByReview.set(reply.review_id, []);
                repliesByReview.get(reply.review_id).push(reply);
            }
            for (const review of rows) review.replies = repliesByReview.get(review.id) || [];
        }
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: 'Gagal memuat ulasan.' });
    }
});

app.post('/api/films/:id/reviews', requireUser, async(req, res) => {
    const userId = req.userId;
    const { rating, comment } = req.body;
    if (!Number.isInteger(Number(rating)) || Number(rating) < 1 || Number(rating) > 5 || typeof comment !== 'string' || !comment.trim()) {
        return res.status(400).json({ error: 'Rating dan komentar wajib diisi.' });
    }
    if (comment.trim().length > 1000) return res.status(400).json({ error: 'Komentar maksimal 1000 karakter.' });
    try {
        await db.query(`
            INSERT INTO reviews (film_id, user_id, rating, comment)
            VALUES (?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE rating = VALUES(rating), comment = VALUES(comment)
        `, [req.params.id, userId, rating, comment.trim()]);
        const [films] = await db.query('SELECT title FROM films WHERE id = ?', [req.params.id]);
        if (films.length) {
            await addNotification(
                userId,
                'activity',
                'Komentar terkirim',
                `Komentar Anda pada "${films[0].title}" berhasil diterbitkan.`,
                req.params.id
            );
        }
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: 'Gagal menyimpan ulasan.' });
    }
});

app.post('/api/reviews/:reviewId/replies', requireUser, async(req, res) => {
    const userId = req.userId;
    const comment = typeof req.body.comment === 'string' ? req.body.comment.trim() : '';
    if (!comment) return res.status(400).json({ error: 'Tulis balasan terlebih dahulu.' });
    if (comment.length > 1000) {
        return res.status(400).json({ error: 'Balasan maksimal 1000 karakter.' });
    }

    try {
        const [reviews] = await db.query(`
            SELECT r.id, r.user_id, r.film_id, f.title AS film_title
            FROM reviews r
            JOIN films f ON f.id = r.film_id
            WHERE r.id = ?
        `, [req.params.reviewId]);
        if (!reviews.length) return res.status(404).json({ error: 'Komentar tidak ditemukan.' });

        const [result] = await db.query(
            'INSERT INTO review_replies (review_id, user_id, comment) VALUES (?, ?, ?)',
            [req.params.reviewId, userId, comment]
        );
        await addNotification(
            userId,
            'activity',
            'Balasan terkirim',
            `Balasan Anda pada "${reviews[0].film_title}" berhasil dikirim.`,
            reviews[0].film_id,
            null,
            result.insertId
        );
        if (Number(reviews[0].user_id) !== userId) {
            await addNotification(
                reviews[0].user_id,
                'comment_reply',
                'Komentar Anda dibalas',
                `Pengguna membalas komentar Anda pada "${reviews[0].film_title}".`,
                reviews[0].film_id,
                null,
                result.insertId
            );
        }
        res.status(201).json({ success: true });
    } catch (err) {
        res.status(500).json({ error: 'Gagal menyimpan balasan komentar.' });
    }
});

// 8. Watch History & Most Watched
app.post('/api/watch', async(req, res) => {
    const { user_id, film_id, progress_ratio, increment_view } = req.body;
    if (!user_id || !film_id) return res.status(400).json({ error: 'Data tidak valid.' });
    try {
        if (increment_view) {
            await db.query(`
                INSERT INTO watch_history (film_id, user_id, progress_ratio, watch_count)
                VALUES (?, ?, ?, 1)
                ON DUPLICATE KEY UPDATE 
                    watch_count = watch_count + 1,
                    progress_ratio = VALUES(progress_ratio)
            `, [film_id, user_id, progress_ratio || 0]);
        } else {
            await db.query(`
                UPDATE watch_history SET progress_ratio = ? WHERE film_id = ? AND user_id = ?
            `, [progress_ratio, film_id, user_id]);
        }
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: 'Gagal memperbarui riwayat.' });
    }
});

app.get('/api/users/:userId/history', async(req, res) => {
    try {
        const [rows] = await db.query(`
            SELECT w.film_id, w.progress_ratio, w.last_watched_at, f.title, g.name AS genre, f.poster_url
            FROM watch_history w
            JOIN films f ON w.film_id = f.id
            JOIN genres g ON f.genre_id = g.id
            WHERE w.user_id = ?
            ORDER BY w.last_watched_at DESC
        `, [req.params.userId]);
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: 'Gagal memuat riwayat.' });
    }
});

async function ensureRuntimeTables() {
    await db.query(`
        CREATE TABLE IF NOT EXISTS watchlist (
            id INT AUTO_INCREMENT PRIMARY KEY,
            user_id INT NOT NULL,
            film_id INT NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            UNIQUE KEY unique_user_watchlist (user_id, film_id),
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
            FOREIGN KEY (film_id) REFERENCES films(id) ON DELETE CASCADE
        )
    `);
    await db.query(`
        CREATE TABLE IF NOT EXISTS review_replies (
            id INT AUTO_INCREMENT PRIMARY KEY,
            review_id INT NOT NULL,
            user_id INT NOT NULL,
            comment TEXT NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (review_id) REFERENCES reviews(id) ON DELETE CASCADE,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        )
    `);
    await db.query(`
        CREATE TABLE IF NOT EXISTS episodes (
            id INT AUTO_INCREMENT PRIMARY KEY,
            film_id INT NOT NULL,
            season_number INT NOT NULL,
            episode_number INT NOT NULL,
            title VARCHAR(150) NOT NULL,
            release_at DATETIME NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            UNIQUE KEY unique_film_episode (film_id, season_number, episode_number),
            FOREIGN KEY (film_id) REFERENCES films(id) ON DELETE CASCADE
        )
    `);
    await db.query(`
        CREATE TABLE IF NOT EXISTS notifications (
            id INT AUTO_INCREMENT PRIMARY KEY,
            user_id INT NOT NULL,
            type ENUM('episode_release', 'comment_reply', 'activity') NOT NULL,
            title VARCHAR(150) NOT NULL,
            message VARCHAR(500) NOT NULL,
            film_id INT NULL,
            episode_id INT NULL,
            reply_id INT NULL,
            is_read TINYINT(1) NOT NULL DEFAULT 0,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            KEY user_created (user_id, created_at),
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
            FOREIGN KEY (film_id) REFERENCES films(id) ON DELETE CASCADE,
            FOREIGN KEY (episode_id) REFERENCES episodes(id) ON DELETE CASCADE,
            FOREIGN KEY (reply_id) REFERENCES review_replies(id) ON DELETE CASCADE
        )
    `);
    const [kolom] = await db.query("SHOW COLUMNS FROM films LIKE 'backdrop_url'");
    if (!kolom.length) await db.query('ALTER TABLE films ADD COLUMN backdrop_url VARCHAR(255) NULL');
    console.log("Tabel runtime aplikasi siap digunakan.");
}

// Ambil daftar ID film di watchlist user
app.get('/api/users/:userId/watchlist', async(req, res) => {
    try {
        const [rows] = await db.query(
            'SELECT film_id FROM watchlist WHERE user_id = ? ORDER BY created_at DESC', [req.params.userId]
        );
        res.json(rows.map(r => Number(r.film_id)));
    } catch (err) {
        console.error("Error GET watchlist:", err);
        res.status(500).json({ error: 'Gagal memuat watchlist.' });
    }
});

// Toggle Simpan / Hapus film dari watchlist user
app.post('/api/watchlist/toggle', async(req, res) => {
    const { user_id, film_id } = req.body;
    if (!user_id || !film_id) {
        return res.status(400).json({ error: 'User ID atau Film ID tidak valid.' });
    }

    try {
        // Pastikan user benar-benar ada di database (antisipasi sesi localStorage lama setelah reset DB)
        const [userCheck] = await db.query('SELECT id FROM users WHERE id = ?', [user_id]);
        if (!userCheck.length) {
            return res.status(401).json({ error: 'Sesi akun kedaluwarsa. Silakan keluar dan masuk ulang.' });
        }

        const [existing] = await db.query(
            'SELECT id FROM watchlist WHERE user_id = ? AND film_id = ?', [user_id, film_id]
        );
        const [films] = await db.query('SELECT title FROM films WHERE id = ?', [film_id]);
        if (!films.length) return res.status(404).json({ error: 'Film tidak ditemukan.' });

        if (existing.length) {
            await db.query('DELETE FROM watchlist WHERE user_id = ? AND film_id = ?', [user_id, film_id]);
            await addNotification(
                user_id,
                'activity',
                'Watchlist diperbarui',
                `"${films[0].title}" dihapus dari Watchlist.`,
                film_id
            );
            res.json({ saved: false });
        } else {
            await db.query('INSERT INTO watchlist (user_id, film_id) VALUES (?, ?)', [user_id, film_id]);
            await addNotification(
                user_id,
                'activity',
                'Watchlist diperbarui',
                `"${films[0].title}" ditambahkan ke Watchlist.`,
                film_id
            );
            res.json({ saved: true });
        }
    } catch (err) {
        console.error("Error POST watchlist:", err);
        res.status(500).json({ error: 'Gagal menyimpan watchlist: ' + err.message });
    }
});



// Pastikan folder penyimpanan upload lokal tersedia
const uploadDirs = [
    path.join(__dirname, 'public/src/sampul'),
    path.join(__dirname, 'public/src/film')
];
uploadDirs.forEach(dir => {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

// Konfigurasi Multer untuk Upload Poster & Video Lokal
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        const isVideo = file.mimetype.startsWith('video/');
        cb(null, path.join(__dirname, isVideo ? 'public/src/film' : 'public/src/sampul'));
    },
    filename: (req, file, cb) => {
        const safeName = Date.now() + '-' + file.originalname.replace(/[^a-zA-Z0-9.-]/g, '_');
        cb(null, safeName);
    }
});
const upload = multer({
    storage,
    limits: { fileSize: 200 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        const allowed = file.mimetype.startsWith('image/') || file.mimetype === 'video/mp4' || file.mimetype === 'video/webm';
        if (!allowed) return cb(new multer.MulterError('LIMIT_UNEXPECTED_FILE', 'File harus berupa gambar atau video MP4/WebM.'));
        cb(null, true);
    }
});

// 1. Upload File Lokal (Admin) -> Mengembalikan path relatif untuk disimpan ke MySQL
app.post('/api/admin/upload', requireAdmin, upload.single('file'), (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'Tidak ada file yang diunggah.' });
    const isVideo = req.file.mimetype.startsWith('video/');
    const relativeUrl = `${isVideo ? 'src/film' : 'src/sampul'}/${req.file.filename}`;
    res.json({ url: relativeUrl });
});

// 2. Statistik Dashboard Admin
app.get('/api/admin/stats', requireAdmin, async(req, res) => {
    try {
        const [
            [filmStat]
        ] = await db.query('SELECT COUNT(*) AS total_films, COALESCE(SUM(base_views), 0) AS base_views FROM films');
        const [
            [watchStat]
        ] = await db.query('SELECT COALESCE(SUM(watch_count), 0) AS real_views FROM watch_history');
        const [
            [userStat]
        ] = await db.query('SELECT COUNT(*) AS total_users FROM users');
        const [
            [revStat]
        ] = await db.query('SELECT COUNT(*) AS total_reviews FROM reviews');

        res.json({
            total_films: filmStat.total_films,
            total_users: userStat.total_users,
            total_reviews: revStat.total_reviews,
            total_views: Number(filmStat.base_views) + Number(watchStat.real_views)
        });
    } catch (err) {
        res.status(500).json({ error: 'Gagal memuat statistik admin.' });
    }
});

app.post('/api/admin/episodes', requireAdmin, async(req, res) => {
    const filmId = Number(req.body.film_id);
    const seasonNumber = Number(req.body.season_number);
    const episodeNumber = Number(req.body.episode_number);
    const title = typeof req.body.title === 'string' ? req.body.title.trim() : '';
    const releaseAt = req.body.release_at;
    if (!Number.isInteger(filmId) || filmId < 1 ||
        !Number.isInteger(seasonNumber) || seasonNumber < 1 ||
        !Number.isInteger(episodeNumber) || episodeNumber < 1 ||
        !title || title.length > 150 ||
        typeof releaseAt !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(releaseAt) ||
        Number.isNaN(Date.parse(releaseAt))) {
        return res.status(400).json({ error: 'Data jadwal episode tidak valid.' });
    }

    let connection;
    let transactionStarted = false;
    try {
        connection = await db.getConnection();
        await connection.beginTransaction();
        transactionStarted = true;
        const [films] = await connection.query('SELECT title FROM films WHERE id = ?', [filmId]);
        if (!films.length) {
            await connection.rollback();
            transactionStarted = false;
            return res.status(404).json({ error: 'Film tidak ditemukan.' });
        }

        const [result] = await connection.query(`
            INSERT INTO episodes (film_id, season_number, episode_number, title, release_at)
            VALUES (?, ?, ?, ?, ?)
        `, [filmId, seasonNumber, episodeNumber, title, `${releaseAt.replace('T', ' ')}:00`]);
        const episodeLabel = `S${seasonNumber} E${episodeNumber} — ${title}`;
        const message = `${episodeLabel} dari "${films[0].title}" dijadwalkan rilis ${releaseAt.replace('T', ' ')}.`;
        await connection.query(`
            INSERT INTO notifications (user_id, type, title, message, film_id, episode_id)
            SELECT id, 'episode_release', ?, ?, ?, ?
            FROM users
        `, [`Jadwal episode: ${films[0].title}`, message, filmId, result.insertId]);
        await connection.commit();
        transactionStarted = false;
        res.status(201).json({ id: result.insertId, success: true });
    } catch (err) {
        if (connection && transactionStarted) {
            try {
                await connection.rollback();
            } catch (rollbackErr) {
                console.error("Gagal membatalkan transaksi jadwal episode:", rollbackErr.message);
            }
        }
        if (err.code === 'ER_DUP_ENTRY') {
            return res.status(409).json({ error: 'Nomor episode tersebut sudah dijadwalkan untuk film ini.' });
        }
        res.status(500).json({ error: 'Gagal menyimpan jadwal episode.' });
    } finally {
        if (connection) connection.release();
    }
});

app.delete('/api/admin/episodes/:id', requireAdmin, async(req, res) => {
    try {
        const [result] = await db.query('DELETE FROM episodes WHERE id = ?', [req.params.id]);
        if (!result.affectedRows) return res.status(404).json({ error: 'Jadwal episode tidak ditemukan.' });
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: 'Gagal menghapus jadwal episode.' });
    }
});

// 3. CRUD Genre (Tambah & Hapus Genre)
app.post('/api/genres', requireAdmin, async(req, res) => {
    const { name } = req.body;
    if (!name || !name.trim()) return res.status(400).json({ error: 'Nama genre wajib diisi.' });
    try {
        const [result] = await db.query('INSERT INTO genres (name) VALUES (?)', [name.trim()]);
        res.json({ id: result.insertId, name: name.trim() });
    } catch (err) {
        if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Genre sudah ada.' });
        res.status(500).json({ error: 'Gagal menambah genre.' });
    }
});

app.delete('/api/genres/:id', requireAdmin, async(req, res) => {
    try {
        await db.query('DELETE FROM genres WHERE id = ?', [req.params.id]);
        res.json({ success: true });
    } catch (err) {
        // Gagal jika masih dipakai oleh film (ON DELETE RESTRICT)
        res.status(400).json({ error: 'Genre tidak dapat dihapus karena masih digunakan oleh film.' });
    }
});

// 4. Moderasi Semua Ulasan (Lihat Semua & Hapus Ulasan Manapun)
app.get('/api/admin/reviews', requireAdmin, async(req, res) => {
    try {
        const [rows] = await db.query(`
            SELECT r.id, r.rating, r.comment, r.updated_at, u.name AS user_name, f.title AS film_title
            FROM reviews r
            JOIN users u ON r.user_id = u.id
            JOIN films f ON r.film_id = f.id
            ORDER BY r.updated_at DESC
        `);
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: 'Gagal memuat daftar ulasan.' });
    }
});

app.delete('/api/admin/reviews/:id', requireAdmin, async(req, res) => {
    try {
        await db.query('DELETE FROM reviews WHERE id = ?', [req.params.id]);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: 'Gagal menghapus ulasan.' });
    }
});

// 5. Manajemen User (Lihat Daftar Akun & Ubah Role)
app.get('/api/admin/users', requireAdmin, async(req, res) => {
    try {
        const [rows] = await db.query('SELECT id, name, email, role, created_at FROM users ORDER BY id ASC');
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: 'Gagal memuat daftar pengguna.' });
    }
});

app.put('/api/admin/users/:id/role', requireAdmin, async(req, res) => {
    const { role } = req.body;
    if (!['user', 'admin'].includes(role)) return res.status(400).json({ error: 'Role tidak valid.' });
    if (String(req.params.id) === String(req.headers['x-user-id'])) {
        return res.status(400).json({ error: 'Anda tidak dapat mengubah role akun Anda sendiri.' });
    }
    try {
        await db.query('UPDATE users SET role = ? WHERE id = ?', [role, req.params.id]);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: 'Gagal mengubah role pengguna.' });
    }
});

app.use((err, req, res, next) => {
    if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
            return res.status(413).json({ error: 'Ukuran file maksimal adalah 200 MB.' });
        }
        return res.status(400).json({ error: 'File upload tidak valid.' });
    }
    next(err);
});

const PORT = Number(process.env.PORT) || 3000;
ensureRuntimeTables()
    .then(() => app.listen(PORT, () => console.log(`Server Brutalism NobarBareng aktif di http://localhost:${PORT}`)))
    .catch(err => {
        console.error("Gagal menyiapkan tabel aplikasi:", err.message);
        process.exitCode = 1;
    });