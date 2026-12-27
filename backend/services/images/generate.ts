import OpenAI from 'openai';
import cloudinary from '../../config/cloudinary';
import User from '../../models/User';
import { getEnvValue, isEnvConfigured } from '../../utils/env';

export const IMAGE_NOT_CONFIGURED_MESSAGE =
  'Image generation is not configured. Add a valid OPENAI_API_KEY and Cloudinary credentials (CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET) to backend/.env, then restart the server.';

export class ImageGenerationError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'ImageGenerationError';
    this.statusCode = statusCode;
  }
}

export const isImageGenerationConfigured = (): boolean =>
  isEnvConfigured(
    'OPENAI_API_KEY',
    'CLOUDINARY_CLOUD_NAME',
    'CLOUDINARY_API_KEY',
    'CLOUDINARY_API_SECRET'
  );

let openaiClient: OpenAI | null = null;

export const getImageClient = (): OpenAI | null => {
  const apiKey = getEnvValue('OPENAI_API_KEY');
  if (!apiKey || !isImageGenerationConfigured()) return null;
  if (!openaiClient) {
    openaiClient = new OpenAI({ apiKey });
  }
  return openaiClient;
};

export interface ImageAccessUser {
  subscriptionTier?: string;
  energy?: number;
}

/** Validates that the user can request an image right now. Returns an error message or null. */
export const getImageAccessError = (user: ImageAccessUser): string | null => {
  if (!getImageClient()) {
    return IMAGE_NOT_CONFIGURED_MESSAGE;
  }
  if (user.subscriptionTier === 'free' && (user.energy ?? 100) < 10) {
    return 'Neural energy too low. You need at least 10 energy to generate an image.';
  }
  return null;
};

export const generateImageForUser = async ({
  userId,
  prompt,
  size = '1024x1024',
  quality = 'standard',
}: {
  userId: string;
  prompt: string;
  size?: string;
  quality?: string;
}) => {
  const client = getImageClient();
  if (!client) {
    throw new ImageGenerationError(IMAGE_NOT_CONFIGURED_MESSAGE, 503);
  }

  const user = await User.findById(userId);
  if (!user) {
    throw new ImageGenerationError('User account no longer exists.', 401);
  }

  const accessError = getImageAccessError(user);
  if (accessError) throw new ImageGenerationError(accessError, 403);

  const currentEnergy = user.energy ?? 100;

  let response;
  try {
    response = await client.images
      .generate({
        model: 'dall-e-3',
        prompt,
        n: 1,
        size: size as '1024x1024' | '1792x1024' | '1024x1792',
        quality: quality as 'standard' | 'hd',
      })
      .catch(async (err: any) => {
        if (err.status === 400 && err.message?.includes('does not exist')) {
          return client.images.generate({
            model: 'dall-e-2',
            prompt,
            n: 1,
            size:
              size === '1024x1024' || size === '256x256' || size === '512x512'
                ? (size as any)
                : '1024x1024',
          });
        }
        throw err;
      });
  } catch (err: any) {
    const status = err?.status;
    if (status === 401 || err?.code === 'invalid_api_key') {
      throw new ImageGenerationError(
        'OpenAI rejected the configured API key. Update OPENAI_API_KEY in backend/.env with a valid key.',
        502
      );
    }
    if (status === 429) {
      throw new ImageGenerationError(
        'The image service is rate limited or out of quota. Please try again later.',
        503
      );
    }
    throw new ImageGenerationError(
      `Image generation failed: ${err?.message || 'unknown provider error'}`,
      status === 400 ? 400 : 502
    );
  }

  const tempImageUrl = response.data?.[0]?.url;
  if (!tempImageUrl) {
    throw new ImageGenerationError('The image provider did not return an image.', 502);
  }

  let uploadResponse;
  try {
    uploadResponse = await cloudinary.uploader.upload(tempImageUrl, {
      folder: 'Atlas_ai_generations',
      resource_type: 'image',
    });
  } catch (err: any) {
    throw new ImageGenerationError(
      `Failed to store the generated image. Check Cloudinary credentials and try again. (${err?.message || 'upload error'})`,
      502
    );
  }

  let newEnergy = currentEnergy;
  if (user.subscriptionTier === 'free') {
    const updated = await User.findByIdAndUpdate(
      user._id,
      { $inc: { energy: -10 } },
      { new: true, select: 'energy' }
    );
    newEnergy = updated?.energy ?? currentEnergy - 10;
  }

  return { imageUrl: uploadResponse.secure_url, energy: newEnergy };
};
