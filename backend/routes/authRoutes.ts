import express from 'express';
import {
  registerUser,
  loginUser,
  getMe,
  verifyEmail,
  resendVerification,
  forgotPassword,
  resetPassword,
  refreshToken,
  logoutUser,
} from '../controllers/authController';
import { protect } from '../middleware/authMiddleware';
import { authLimiter, refreshLimiter } from '../middleware/rateLimiters';
import {
  registerValidation,
  loginValidation,
  forgotPasswordValidation,
  resetPasswordValidation,
} from '../middleware/validators';
import validateResult from '../middleware/validateResult';

const router = express.Router();

router.post('/register', authLimiter, registerValidation, validateResult, registerUser);
router.post('/login', authLimiter, loginValidation, validateResult, loginUser);
router.post('/refresh', refreshLimiter, refreshToken);
router.post('/logout', logoutUser);
router.get('/verify-email/:token', verifyEmail);
router.post('/resend-verification', authLimiter, forgotPasswordValidation, validateResult, resendVerification);
router.post('/forgot-password', authLimiter, forgotPasswordValidation, validateResult, forgotPassword);
router.put('/reset-password/:resetToken', authLimiter, resetPasswordValidation, validateResult, resetPassword);
router.get('/me', protect, getMe);

export default router;
