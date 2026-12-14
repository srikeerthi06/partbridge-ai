const test = require("node:test");
const assert = require("node:assert/strict");
const sharp = require("sharp");

const {
  hasValidImageContent,
  MAX_IMAGE_PIXELS,
} = require("./imageValidation");

/**
 * Creates a test image.
 * @param {string} format Image format.
 * @param {number} width Image width.
 * @param {number} height Image height.
 * @return {Promise<Buffer>} Encoded image.
 */
async function createImage(format, width = 20, height = 20) {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: {r: 120, g: 80, b: 160},
    },
  })[format]().toBuffer();
}

test("Accepts a genuinely decoded JPEG image", async () => {
  const bytes = await createImage("jpeg");
  assert.equal(await hasValidImageContent(bytes, "image/jpeg"), true);
});

test("Accepts a genuinely decoded PNG image", async () => {
  const bytes = await createImage("png");
  assert.equal(await hasValidImageContent(bytes, "image/png"), true);
});

test("Accepts a genuinely decoded WebP image", async () => {
  const bytes = await createImage("webp");
  assert.equal(await hasValidImageContent(bytes, "image/webp"), true);
});

test("Rejects corrupted image bytes", async () => {
  assert.equal(
      await hasValidImageContent(Buffer.from("not an image"), "image/jpeg"),
      false,
  );
});

test("Rejects a MIME type that does not match the actual image", async () => {
  const jpeg = await createImage("jpeg");
  assert.equal(
      await hasValidImageContent(jpeg, "image/png"),
      false,
  );
});

test("Rejects unsupported MIME types", async () => {
  const jpeg = await createImage("jpeg");
  assert.equal(await hasValidImageContent(jpeg, "image/gif"), false);
});

test("Rejects empty input", async () => {
  assert.equal(
      await hasValidImageContent(Buffer.alloc(0), "image/jpeg"),
      false,
  );
});

test("Rejects input that is not a Buffer", async () => {
  assert.equal(await hasValidImageContent("image data", "image/jpeg"), false);
});

test("Rejects images exceeding the pixel limit", async () => {
  const width = 5001;
  const height = Math.ceil((MAX_IMAGE_PIXELS + 1) / width);
  const oversized = await createImage("jpeg", width, height);

  assert.equal(
      await hasValidImageContent(oversized, "image/jpeg"),
      false,
  );
});
