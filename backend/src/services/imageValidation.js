
const sharp = require("sharp");
const crypto = require("node:crypto");
const { fileTypeFromBuffer } = require("file-type");

const ALLOWED_TYPES = {
  "image/jpeg": "jpeg",
  "image/png": "png",
  "image/heic": "heic",
  "image/heif": "heic",
};

const MIN_WIDTH = 300;
const MIN_HEIGHT = 300;
const MIN_BLUR_SCORE = 50;

function calculateBlurScore(pixels, width, height, channels) {
  const values = [];

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = (y * width + x) * channels;
      const center = pixels[i];

      const laplacian =
        pixels[i - channels] +
        pixels[i + channels] +
        pixels[i - width * channels] +
        pixels[i + width * channels] -
        4 * center;

      values.push(laplacian);
    }
  }

  if (!values.length) return 0;

  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;

  return values.reduce(
    (sum, value) => sum + (value - mean) ** 2,
    0
  ) / values.length;
}

async function validateImage(buffer, originalName, prisma) {
  const reasons = [];
  const extension = originalName.split(".").pop()?.toLowerCase();

  const allowedExtensions = ["jpg", "jpeg", "png", "heic", "heif"];

  if (!allowedExtensions.includes(extension)) {
    return {
      accepted: false,
      reasons: ["Unsupported format. Use JPEG, PNG, or HEIC."],
      sha256: crypto.createHash("sha256").update(buffer).digest("hex"),
    };
  }

  const { fileTypeFromBuffer } = await import("file-type");
    const detected = await fileTypeFromBuffer(buffer);
  //const detected = await fileTypeFromBuffer(buffer);

  if (!detected || !ALLOWED_TYPES[detected.mime]) {
    return {
      accepted: false,
      reasons: ["Unable to verify a supported image format."],
      sha256: crypto.createHash("sha256").update(buffer).digest("hex"),
    };
  }

  const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");

  const duplicate = await prisma.image.findFirst({
    where: { sha256, status: "ACCEPTED" },
    select: { id: true },
  });

  if (duplicate) {
    reasons.push("An identical image has already been accepted.");
  }

  let metadata;
  let blurScore = null;

  try {
    metadata = await sharp(buffer, { failOn: "error" }).metadata();

    if (!metadata.width || !metadata.height) {
      reasons.push("Image dimensions could not be determined.");
    } else if (
      metadata.width < MIN_WIDTH ||
      metadata.height < MIN_HEIGHT
    ) {
      reasons.push(
        `Resolution too low. Minimum is ${MIN_WIDTH} × ${MIN_HEIGHT} pixels.`
      );
    }

    if (detected.mime !== "image/heic" && detected.mime !== "image/heif") {
      const { data, info } = await sharp(buffer)
        .rotate()
        .greyscale()
        .resize({ width: 256, height: 256, fit: "inside" })
        .raw()
        .toBuffer({ resolveWithObject: true });

      blurScore = calculateBlurScore(data, info.width, info.height, info.channels);

      if (blurScore < MIN_BLUR_SCORE) {
        reasons.push("Image appears blurry.");
      }
    }
  } catch {
    reasons.push(
      "Image could not be decoded. Check whether the format is supported by the image-processing library."
    );
  }

  return {
    accepted: reasons.length === 0,
    reasons,
    sha256,
    width: metadata?.width ?? null,
    height: metadata?.height ?? null,
    blurScore,
    detectedMime: detected.mime,
  };
}

module.exports = { validateImage, ALLOWED_TYPES };