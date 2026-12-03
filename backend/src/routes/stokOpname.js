const { Router } = require('express');
const { getObat, simpan, riwayat } = require('../controllers/stokOpnameController');
const { verifyToken } = require('../middleware/authMiddleware');
const { requireRole } = require('../middleware/roleMiddleware');

// Stok opname hanya admin (K1): staf dan superadmin ditolak 403. Tidak ada PUT/DELETE (K7).
const router = Router();
router.use(verifyToken, requireRole('admin'));

router.get('/obat', getObat);
router.get('/', riwayat);
router.post('/', simpan);

module.exports = router;
