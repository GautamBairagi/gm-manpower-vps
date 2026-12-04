import { Router } from 'express';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { upload } from '../../middlewares/upload.middleware.js';
import { created, fail } from '../../utils/apiResponse.js';

const router = Router();
router.use(authenticate);

router.post('/file', upload.single('file'), (req, res) => {
  if (!req.file) {
    return fail(res, 'No file uploaded', 400);
  }
  return created(res, {
    url: `/uploads/${req.file.filename}`,
    filename: req.file.originalname,
    size: req.file.size,
    mimetype: req.file.mimetype,
  });
});

export default router;
