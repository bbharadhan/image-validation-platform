const express = require("express");
const multer = require("multer");
const sharp = require("sharp");
const crypto = require("node:crypto");
const path = require("node:path");
const { validateImage } = require("../services/imageValidation");
const cloudinary = require("../config/cloudinary");
const router = express.Router();
const prisma = require("../db");

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024,
    files: 10,
  },
});

// Upload an image buffer to Cloudinary.
const uploadToCloudinary = (buffer, publicId) =>
  new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: "image-validation-platform",
        public_id: publicId,
        resource_type: "image",
        overwrite: false,
      },
      (error, result) => {
        if (error) return reject(error);
        resolve(result);
      }
    );

    stream.end(buffer);
  });

router.post(
  "/",
  (req, res, next) => {
    upload.array("images", 10)(req, res, (err) => {
      if (err) {
        if (err instanceof multer.MulterError) {
          return res.status(400).json({
            error:
              err.code === "LIMIT_FILE_SIZE"
                ? "Each image must be 10 MB or smaller."
                : "Upload limit exceeded. Upload up to 10 images at a time.",
          });
        }

        return next(err);
      }

      next();
    });
  },
  async (req, res, next) => {
    try {
      if (!req.files?.length) {
        return res.status(400).json({
          error: "Select at least one image.",
        });
      }

      const results = await Promise.all(
        req.files.map(async (file) => {
          let validation;
          let cloudinaryPublicId = null;

          try {
            validation = await validateImage(
              file.buffer,
              file.originalname,
              prisma
            );

            if (validation.accepted) {
              const isHeic = ["image/heic", "image/heif"].includes(
                validation.detectedMime
              );

              let outputBuffer = file.buffer;

              if (isHeic) {
                outputBuffer = await sharp(file.buffer).jpeg().toBuffer();
              }

              // Use a generated ID instead of the original filename.
              const publicId = crypto.randomUUID();

              const uploadResult = await uploadToCloudinary(
                outputBuffer,
                publicId
              );

              cloudinaryPublicId = uploadResult.public_id;
            }
          } catch (error) {
            console.error("Cloudinary upload failure:", {
              message: error.message,
              name: error.name,
              http_code: error.http_code,
              response: error.response?.body,
              headers: error.response?.headers,
              errorDetails: error.error,
            });
            // If the Cloudinary upload succeeded but another processing
            // operation failed, remove the uploaded asset.
            if (cloudinaryPublicId) {
              await cloudinary.uploader
                .destroy(cloudinaryPublicId, { resource_type: "image" })
                .catch(() => {});
              cloudinaryPublicId = null;
            }

            validation = {
              accepted: false,
              reasons: [
                error.message?.includes("Input buffer")
                  ? "Image is corrupt or its format is unsupported."
                  : "Image processing or storage failed. Please try again.",
              ],
              sha256: crypto
                .createHash("sha256")
                .update(file.buffer)
                .digest("hex"),
            };
          }

          try {
            const image = await prisma.image.create({
              data: {
                originalName: path.basename(file.originalname),
                // Stores Cloudinary public_id, not a local filename.
                storedName: validation.accepted
                  ? cloudinaryPublicId
                  : null,
                mimeType: validation.detectedMime || file.mimetype || "unknown",
                sizeBytes: file.size,
                width: validation.width ?? null,
                height: validation.height ?? null,
                status: validation.accepted ? "ACCEPTED" : "REJECTED",
                rejectionReasons: validation.reasons,
                sha256: validation.sha256,
                blurScore: validation.blurScore ?? null,
              },
            });

            return {
              id: image.id,
              filename: image.originalName,
              status: image.status,
              reasons: image.rejectionReasons,
              width: image.width,
              height: image.height,
              previewUrl: image.storedName
                ? `/api/images/${image.id}/file`
                : null,
            };
          } catch (error) {
            // Avoid leaving an orphaned Cloudinary asset if DB creation fails.
            if (cloudinaryPublicId) {
              await cloudinary.uploader
                .destroy(cloudinaryPublicId, { resource_type: "image" })
                .catch(() => {});
            }

            throw error;
          }
        })
      );

      res.status(201).json({ results });
    } catch (error) {
      next(error);
    }
  }
);

// Retrieve image metadata.
router.get("/", async (req, res, next) => {
  try {
    const images = await prisma.image.findMany({
      orderBy: { createdAt: "desc" },
      take: 100,
      select: {
        id: true,
        originalName: true,
        status: true,
        rejectionReasons: true,
        width: true,
        height: true,
        sizeBytes: true,
        createdAt: true,
        storedName: true,
      },
    });

    res.json({
      results: images.map(({ storedName, ...image }) => ({
        ...image,
        previewUrl: storedName
          ? `/api/images/${image.id}/file`
          : null,
      })),
    });
  } catch (error) {
    next(error);
  }
});

// Redirect image previews to their Cloudinary URL.
router.get("/:id/file", async (req, res, next) => {
  try {
    const image = await prisma.image.findUnique({
      where: { id: req.params.id },
    });

    if (!image?.storedName || image.status !== "ACCEPTED") {
      return res.status(404).json({
        error: "Image not found.",
      });
    }

    const imageUrl = cloudinary.url(image.storedName, {
      secure: true,
      resource_type: "image",
    });

    return res.redirect(302, imageUrl);
  } catch (error) {
    next(error);
  }
});

// Delete both the Cloudinary asset and database record.
router.delete("/:id", async (req, res, next) => {
  try {
    const image = await prisma.image.findUnique({
      where: { id: req.params.id },
    });

    if (!image) {
      return res.status(404).json({
        error: "Image not found.",
      });
    }

    if (image.storedName) {
      await cloudinary.uploader.destroy(image.storedName, {
        resource_type: "image",
      });
    }

    await prisma.image.delete({
      where: { id: image.id },
    });

    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

module.exports = router;


/*const express = require("express");
const multer = require("multer");
const sharp = require("sharp");
const crypto = require("node:crypto");
const path = require("node:path");
const fs = require("node:fs/promises");

const { validateImage } = require("../services/imageValidation");

const router = express.Router();
const prisma = require("../db");
const uploadDir = path.resolve(__dirname, "../../uploads");

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024,
    files: 10,
  },
});

router.post("/", (req, res, next) => {
  upload.array("images", 10)(req, res, (err) => {
    if (err) {
      if (err instanceof multer.MulterError) {
        return res.status(400).json({
          error:
            err.code === "LIMIT_FILE_SIZE"
              ? "Each image must be 10 MB or smaller."
              : "Upload limit exceeded. Upload up to 10 images at a time.",
        });
      }
      return next(err);
    }
    next();
  });
}, async (req, res, next) => {
  try {
    if (!req.files?.length) {
      return res.status(400).json({ error: "Select at least one image." });
    }

    await fs.mkdir(uploadDir, { recursive: true });

    const results = await Promise.all(
      req.files.map(async (file) => {
        let validation;
        let storedName = null;
        let outputMime = file.mimetype || "application/octet-stream";

        try {
          validation = await validateImage(file.buffer, file.originalname, prisma);

          if (validation.accepted) {
            const isHeic = ["image/heic", "image/heif"].includes(
              validation.detectedMime
            );

            let outputBuffer = file.buffer;
            let extension = validation.detectedMime === "image/png" ? "png" : "jpg";

            if (isHeic) {
              outputBuffer = await sharp(file.buffer).jpeg().toBuffer();
              outputMime = "image/jpeg";
            } else {
              outputMime = validation.detectedMime;
            }

            const safeName = `${crypto.randomUUID()}.${extension}`;
            const target = path.join(uploadDir, safeName);

            await fs.writeFile(target, outputBuffer, { flag: "wx" });
            storedName = safeName;
          }
        } catch (error) {
          validation = {
            accepted: false,
            reasons: [
              error.message?.includes("Input buffer")
                ? "Image is corrupt or its format is unsupported."
                : "Image processing failed. Please try another image.",
            ],
            sha256: crypto.createHash("sha256").update(file.buffer).digest("hex"),
          };
        }

        try {
          const image = await prisma.image.create({
            data: {
              originalName: path.basename(file.originalname),
              storedName: validation.accepted ? storedName : null,
              mimeType: validation.detectedMime || file.mimetype || "unknown",
              sizeBytes: file.size,
              width: validation.width ?? null,
              height: validation.height ?? null,
              status: validation.accepted ? "ACCEPTED" : "REJECTED",
              rejectionReasons: validation.reasons,
              sha256: validation.sha256,
              blurScore: validation.blurScore ?? null,
            },
          });

          return {
            id: image.id,
            filename: image.originalName,
            status: image.status,
            reasons: image.rejectionReasons,
            width: image.width,
            height: image.height,
            previewUrl: image.storedName
              ? `/api/images/${image.id}/file`
              : null,
          };
        } catch (error) {
          if (storedName) {
            await fs.unlink(path.join(uploadDir, storedName)).catch(() => {});
          }
          throw error;
        }
      })
    );

    res.status(201).json({ results });
  } catch (error) {
    next(error);
  }
});

router.get("/", async (req, res, next) => {
  try {
    const images = await prisma.image.findMany({
      orderBy: { createdAt: "desc" },
      take: 100,
      select: {
        id: true,
        originalName: true,
        status: true,
        rejectionReasons: true,
        width: true,
        height: true,
        sizeBytes: true,
        createdAt: true,
        storedName: true,
      },
    });

    res.json({
      results: images.map(({ storedName, ...image }) => ({
        ...image,
        previewUrl: storedName ? `/api/images/${image.id}/file` : null,
      })),
    });
  } catch (error) {
    next(error);
  }
});

router.get("/:id/file", async (req, res, next) => {
  try {
    const image = await prisma.image.findUnique({
      where: { id: req.params.id },
    });

    if (!image?.storedName || image.status !== "ACCEPTED") {
      return res.status(404).json({ error: "Image not found." });
    }

    const fullPath = path.resolve(uploadDir, image.storedName);

    if (path.dirname(fullPath) !== uploadDir) {
      return res.status(400).json({ error: "Invalid file path." });
    }

    await fs.access(fullPath);
    res.type(image.mimeType).sendFile(fullPath);
  } catch (error) {
    if (error.code === "ENOENT") {
      return res.status(404).json({ error: "Image file not found." });
    }
    next(error);
  }
});

router.delete("/:id", async (req, res, next) => {
  try {
    const image = await prisma.image.findUnique({
      where: { id: req.params.id },
    });

    if (!image) {
      return res.status(404).json({ error: "Image not found." });
    }

    await prisma.image.delete({ where: { id: image.id } });

    if (image.storedName) {
      await fs.unlink(path.join(uploadDir, image.storedName)).catch(() => {});
    }

    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

module.exports = router;*/