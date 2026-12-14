const sharp = require("sharp");

const MAX_IMAGE_PIXELS = 25000000;

const EXPECTED_FORMATS = Object.freeze({
  "image/jpeg": "jpeg",
  "image/png": "png",
  "image/webp": "webp",
});

/**
 * Validates and decodes an uploaded image.
 * @param {Buffer} bytes Image bytes.
 * @param {string} contentType Declared MIME type.
 * @return {Promise<boolean>} Whether the image is valid.
 */
async function hasValidImageContent(bytes, contentType) {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) {
    return false;
  }

  const expectedFormat = EXPECTED_FORMATS[contentType];

  if (!expectedFormat) {
    return false;
  }

  try {
    const options = {
      failOn: "error",
      limitInputPixels: MAX_IMAGE_PIXELS,
    };

    const metadata = await sharp(bytes, options).metadata();

    if (
      metadata.format !== expectedFormat ||
      !metadata.width ||
      !metadata.height ||
      metadata.width * metadata.height > MAX_IMAGE_PIXELS ||
      (metadata.pages && metadata.pages > 1)
    ) {
      return false;
    }

    await sharp(bytes, options).rotate().toBuffer();
    return true;
  } catch (error) {
    return false;
  }
}

module.exports = {
  hasValidImageContent,
  MAX_IMAGE_PIXELS,
};
