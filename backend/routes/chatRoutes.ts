import express from 'express';
const router = express.Router();
import { sendMessage, streamMessage, getChatOptions, updateChatSettings, getUserChats, getChatById, deleteChat, renameChat, saveImageMessage } from '../controllers/chatController';
import { protect } from '../middleware/authMiddleware';

router.route('/')
  .get(protect, getUserChats)
  .post(protect, sendMessage);

router.get('/options', protect, getChatOptions);
router.post('/stream', protect, streamMessage);
router.post('/save-image', protect, saveImageMessage);
router.patch('/:id/settings', protect, updateChatSettings);

router.route('/:id')
  .get(protect, getChatById)
  .put(protect, renameChat)
  .delete(protect, deleteChat);

export default router;
