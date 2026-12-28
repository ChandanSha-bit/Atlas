import express from 'express';
const router = express.Router();
import { sendMessage, streamMessage, getChatOptions, updateChatSettings, getUserChats, getChatById, deleteChat, renameChat, saveImageMessage } from '../controllers/chatController';
import { protect } from '../middleware/authMiddleware';
import { aiLimiter } from '../middleware/rateLimiters';

router.route('/')
  .get(protect, getUserChats)
  .post(protect, aiLimiter, sendMessage);

router.get('/options', protect, getChatOptions);
router.post('/stream', protect, aiLimiter, streamMessage);
router.post('/save-image', protect, saveImageMessage);
router.patch('/:id/settings', protect, updateChatSettings);

router.route('/:id')
  .get(protect, getChatById)
  .put(protect, renameChat)
  .delete(protect, deleteChat);

export default router;
