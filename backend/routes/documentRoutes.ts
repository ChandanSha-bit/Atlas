import express, { Request, Response, NextFunction } from 'express';
import multer from 'multer';
import { protect } from '../middleware/authMiddleware';
import {
  uploadDocument,
  listDocuments,
  deleteDocument,
  getDocumentJobStatus,
} from '../controllers/documentController';
import { MAX_FILE_SIZE_BYTES } from '../services/rag';
import { uploadLimiter } from '../middleware/rateLimiters';

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: 1,
  },
});

const uploadSingleFile = (req: Request, res: Response, next: NextFunction) => {
  upload.single('file')(req, res, (error: unknown) => {
    if (!error) return next();

    if (error instanceof multer.MulterError) {
      if (error.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({
          success: false,
          message: 'File is too large. Maximum size is 10 MB.',
        });
      }
      return res.status(400).json({
        success: false,
        message:
          error.code === 'LIMIT_UNEXPECTED_FILE'
            ? 'Upload a single file using the "file" field.'
            : error.message,
      });
    }

    return res.status(400).json({
      success: false,
      message: error instanceof Error ? error.message : 'File upload failed.',
    });
  });
};

router.route('/')
  .get(protect, listDocuments)
  .post(protect, uploadLimiter, uploadSingleFile, uploadDocument);

router.get('/jobs/:jobId', protect, getDocumentJobStatus);
router.delete('/:id', protect, deleteDocument);

export default router;
