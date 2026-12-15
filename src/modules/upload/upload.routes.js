import { Router } from 'express';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { upload } from '../../middlewares/upload.middleware.js';
import { created, fail } from '../../utils/apiResponse.js';
import { isImageFile, uploadFileToCloud, uploadImageFileToCloud } from '../../utils/cloudStorage.js';

const router = Router();
router.use(authenticate);

router.post('/file', upload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) {
      return fail(res, 'No file uploaded', 400);
    }
    const folder = req.body?.folder || req.query?.folder || 'uploads';
    const shortUserId = String(req.user?.id || '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 12);
    const ownerPrefix = shortUserId ? `u_${shortUserId}` : '';

    if (isImageFile(req.file)) {
      const uploaded = await uploadImageFileToCloud(req.file, folder, ownerPrefix);
      return created(res, {
        url: uploaded.url,
        publicId: uploaded.publicId,
        resourceType: uploaded.resourceType,
        filename: req.file.originalname,
        size: req.file.size,
        mimetype: req.file.mimetype,
      });
    }

    const url = await uploadFileToCloud(req.file, folder, ownerPrefix);
    return created(res, {
      url,
      publicId: null,
      resourceType: 'raw',
      filename: req.file.originalname,
      size: req.file.size,
      mimetype: req.file.mimetype,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
