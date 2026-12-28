import express from 'express';
const router = express.Router();
import {
  generateImage,
  getImageHistory,
  getImageJobStatus,
} from '../controllers/imageController';
import { protect } from '../middleware/authMiddleware';
import { aiLimiter } from '../middleware/rateLimiters';

router.post('/generate', protect, aiLimiter, generateImage);
router.get('/history', protect, getImageHistory);
router.get('/jobs/:jobId', protect, getImageJobStatus);

export default router;
