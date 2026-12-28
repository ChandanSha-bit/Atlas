import OpenAI from 'openai';
import cloudinary from '../../config/cloudinary';
import User from '../../models/User';

export class ImageGenerationError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'ImageGenerationError';
    this.statusCode = statusCode;
  }
}

let openaiClient: OpenAI | null = null;

export const getImageClient = (): OpenAI | null => {
  if (!process.env.OPENAI_API_KEY) return null;
  if (!openaiClient) {
    openaiClient = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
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
    return 'Image generation is coming soon! This feature is not yet available.';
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
    throw new ImageGenerationError(
      'Image generation is coming soon! This feature is not yet available.',
      503
    );
  }

  const user = await User.findById(userId);
  if (!user) {
    throw new ImageGenerationError('User account no longer exists.', 401);
  }

  const accessError = getImageAccessError(user);
  if (accessError) throw new ImageGenerationError(accessError, 403);

  const currentEnergy = user.energy ?? 100;

  const response = await client.images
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

  const tempImageUrl = response.data![0].url!;

  const uploadResponse = await cloudinary.uploader.upload(tempImageUrl, {
    folder: 'Atlas_ai_generations',
    resource_type: 'image',
  });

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
