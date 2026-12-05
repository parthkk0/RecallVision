
const express = require("express");
const multer = require("multer");
const axios = require("axios");
const FormData = require("form-data");

const Photo = require("../models/Photo");
const cloudinary = require("../config/cloudinary");
const protect = require("../middleware/auth");
const { normalizeTags, escapeRegex } = require("../utils/validators");

const router = express.Router();

const MAX_FILE_SIZE = 5 * 1024 * 1024;
const MAX_BULK_FILES = 100;

const ALLOWED_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
];

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE,
    files: MAX_BULK_FILES,
  },
  fileFilter: (req, file, cb) => {
    if (!ALLOWED_TYPES.includes(file.mimetype)) {
      return cb(
        new Error("Only JPG, PNG, and WEBP images are allowed")
      );
    }

    cb(null, true);
  },
});

function uploadToCloudinary(buffer) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: "recallvision",
        resource_type: "image",
        allowed_formats: ["jpg", "jpeg", "png", "webp"],
      },
      (error, result) => {
        if (error) return reject(error);
        resolve(result);
      }
    );

    stream.end(buffer);
  });
}

async function createEmbedding(buffer, mimetype) {
  if (!process.env.AI_SERVICE_URL) return undefined;

  const form = new FormData();

  form.append("file", buffer, {
    filename: `upload.${mimetype.split("/")[1] || "jpg"}`,
    contentType: mimetype,
  });

  const response = await axios.post(
    `${process.env.AI_SERVICE_URL}/embed-image`,
    form,
    {
      headers: form.getHeaders(),
      timeout: 120000,
      maxBodyLength: 6 * 1024 * 1024,
    }
  );

  return response.data.embedding;
}

// Shared photo processing function.
// Used by both single and bulk uploads.
async function processPhoto(file, userId, metadata) {
  let cloudinaryResult;

  try {
    const title = String(metadata.title || "").trim();
    const album = String(metadata.album || "Uncategorized").trim();

    if (!title || title.length > 150 || album.length > 100) {
      throw new Error("Enter a valid title and album name");
    }

    const tags = normalizeTags(metadata.tags || "[]");

    cloudinaryResult = await uploadToCloudinary(file.buffer);

    let embedding;

    if (process.env.AI_SERVICE_URL) {
      try {
        embedding = await createEmbedding(
          file.buffer,
          file.mimetype
        );
      } catch (aiError) {
        console.warn(
          "AI embedding skipped:",
          aiError.message
        );
      }
    }

    const photo = await Photo.create({
      user: userId,
      title,
      album: album || "Uncategorized",
      tags,
      imageUrl: cloudinaryResult.secure_url,
      publicId: cloudinaryResult.public_id,
      ...(embedding ? { embedding } : {}),
    });

    return {
      success: true,
      photo,
    };
  } catch (error) {
    if (cloudinaryResult?.public_id) {
      try {
        await cloudinary.uploader.destroy(
          cloudinaryResult.public_id
        );
      } catch (cleanupError) {
        console.error(
          "Cloudinary cleanup failed:",
          cleanupError.message
        );
      }
    }

    return {
      success: false,
      error: error.message || "Photo upload failed",
    };
  }
}

router.use(protect);

// ==========================================
// SINGLE PHOTO UPLOAD
// Existing endpoint remains compatible.
// ==========================================

router.post(
  "/upload",
  upload.single("photo"),
  async (req, res, next) => {
    try {
      if (!req.file) {
        return res.status(400).json({
          message: "Select an image to upload",
        });
      }

      const result = await processPhoto(
        req.file,
        req.user.id,
        req.body
      );

      if (!result.success) {
        return res.status(400).json({
          message: result.error,
        });
      }

      return res.status(201).json({
        message: "Photo uploaded successfully",
        photo: result.photo,
      });
    } catch (error) {
      next(error);
    }
  }
);

// ==========================================
// BULK PHOTO UPLOAD
// Field name: photos
// Maximum: 100 images per request
// ==========================================

router.post(
  "/bulk-upload",
  upload.array("photos", MAX_BULK_FILES),
  async (req, res, next) => {
    try {
      if (!req.files || req.files.length === 0) {
        return res.status(400).json({
          message: "Select at least one image",
        });
      }

      const album = String(
        req.body.album || "Uncategorized"
      ).trim();

      if (album.length > 100) {
        return res.status(400).json({
          message: "Album name cannot exceed 100 characters",
        });
      }

      let tags;

      try {
        tags = normalizeTags(req.body.tags || "[]");
      } catch {
        return res.status(400).json({
          message: "Invalid tags format",
        });
      }

      const results = [];

      // Process sequentially to avoid overwhelming
      // the Cloudinary account and server memory.
      for (const file of req.files) {
        const title = String(
          file.originalname || "Untitled"
        )
          .replace(/\.[^.]+$/, "")
          .trim()
          .slice(0, 150);

        const result = await processPhoto(
          file,
          req.user.id,
          {
            title: title || "Untitled",
            album,
            tags: JSON.stringify(tags),
          }
        );

        results.push({
          filename: file.originalname,
          ...result,
        });
      }

      const successful = results.filter(
        (result) => result.success
      );

      const failed = results.filter(
        (result) => !result.success
      );

      return res.status(
        successful.length > 0 ? 200 : 400
      ).json({
        message: "Bulk upload processing completed",
        total: results.length,
        successful: successful.length,
        failed: failed.length,
        results,
      });
    } catch (error) {
      next(error);
    }
  }
);

// ==========================================
// LIST AND SEARCH PHOTOS
// ==========================================

router.get("/", async (req, res, next) => {
  try {
    const search = String(
      req.query.search || ""
    ).trim().slice(0, 100);

    const album = String(
      req.query.album || ""
    ).trim().slice(0, 100);

    const page = Math.max(
      1,
      Number.parseInt(req.query.page, 10) || 1
    );

    const limit = Math.min(
      60,
      Math.max(
        1,
        Number.parseInt(req.query.limit, 10) || 24
      )
    );

    const filter = {
      user: req.user.id,
    };

    if (album) filter.album = album;

    if (search) {
      const regex = new RegExp(
        escapeRegex(search),
        "i"
      );

      filter.$or = [
        { title: regex },
        { album: regex },
        { tags: regex },
      ];
    }

    const [photos, total] = await Promise.all([
      Photo.find(filter)
        .select("-embedding")
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),

      Photo.countDocuments(filter),
    ]);

    res.json({
      photos,
      total,
      page,
      pages: Math.ceil(total / limit),
    });
  } catch (error) {
    next(error);
  }
});

// ==========================================
// ALBUMS
// ==========================================

router.get("/albums", async (req, res, next) => {
  try {
    const albums = await Photo.distinct(
      "album",
      { user: req.user.id }
    );

    res.json({
      albums: albums.sort((a, b) =>
        a.localeCompare(b)
      ),
    });
  } catch (error) {
    next(error);
  }
});

// ==========================================
// EDIT PHOTO
// ==========================================

router.patch("/:id", async (req, res, next) => {
  try {
    const updates = {};

    if (req.body.title !== undefined) {
      const title = String(
        req.body.title
      ).trim();

      if (!title || title.length > 150) {
        return res.status(400).json({
          message: "Title must be 1–150 characters",
        });
      }

      updates.title = title;
    }

    if (req.body.album !== undefined) {
      const album = String(
        req.body.album
      ).trim();

      if (album.length > 100) {
        return res.status(400).json({
          message: "Album is too long",
        });
      }

      updates.album = album || "Uncategorized";
    }

    if (req.body.tags !== undefined) {
      updates.tags = normalizeTags(req.body.tags);
    }

    const photo = await Photo.findOneAndUpdate(
      {
        _id: req.params.id,
        user: req.user.id,
      },
      { $set: updates },
      {
        new: true,
        runValidators: true,
      }
    ).select("-embedding");

    if (!photo) {
      return res.status(404).json({
        message: "Photo not found",
      });
    }

    res.json({
      message: "Photo updated",
      photo,
    });
  } catch (error) {
    next(error);
  }
});

// ==========================================
// DELETE PHOTO
// ==========================================

router.delete("/:id", async (req, res, next) => {
  try {
    const photo = await Photo.findOne({
      _id: req.params.id,
      user: req.user.id,
    });

    if (!photo) {
      return res.status(404).json({
        message: "Photo not found",
      });
    }

    await cloudinary.uploader.destroy(photo.publicId);
    await photo.deleteOne();

    res.json({
      message: "Photo deleted",
    });
  } catch (error) {
    next(error);
  }
});

// ==========================================
// AI SEARCH - FUTURE SEMESTER 2 FEATURE
// ==========================================

router.get("/ai-search", async (req, res, next) => {
  try {
    if (!process.env.AI_SERVICE_URL) {
      return res.status(503).json({
        message: "AI search is not enabled.",
      });
    }

    const query = String(
      req.query.q || ""
    ).trim();

    if (!query || query.length > 200) {
      return res.status(400).json({
        message: "Enter a search query (maximum 200 characters)",
      });
    }

    const aiResponse = await axios.post(
      `${process.env.AI_SERVICE_URL}/embed-text`,
      { query },
      { timeout: 60000 }
    );

    const queryVector = aiResponse.data.embedding;

    const photos = await Photo.find({
      user: req.user.id,
      embedding: { $exists: true, $ne: [] },
    }).lean();

    const ranked = photos
      .map((photo) => {
        const vector = photo.embedding || [];

        if (vector.length !== queryVector.length) {
          return null;
        }

        const similarity = vector.reduce(
          (sum, value, index) =>
            sum + value * queryVector[index],
          0
        );

        const { embedding, ...safePhoto } = photo;

        return {
          ...safePhoto,
          similarity,
        };
      })
      .filter(Boolean)
      .sort((a, b) => b.similarity - a.similarity);

    res.json({
      query,
      count: ranked.length,
      photos: ranked.slice(0, 30),
    });
  } catch (error) {
    next(error);
  }
});

// ==========================================
// GENERATE EMBEDDING FOR EXISTING PHOTO
// ==========================================

router.post(
  "/:id/refresh-embedding",
  async (req, res, next) => {
    try {
      if (!process.env.AI_SERVICE_URL) {
        return res.status(503).json({
          message: "AI service is not configured",
        });
      }

      const photo = await Photo.findOne({
        _id: req.params.id,
        user: req.user.id,
      });

      if (!photo) {
        return res.status(404).json({
          message: "Photo not found",
        });
      }

      const response = await axios.get(
        photo.imageUrl,
        {
          responseType: "arraybuffer",
          timeout: 60000,
          maxContentLength: MAX_FILE_SIZE,
        }
      );

      const form = new FormData();

      form.append(
        "file",
        Buffer.from(response.data),
        {
          filename: "photo.jpg",
          contentType:
            response.headers["content-type"] ||
            "image/jpeg",
        }
      );

      const aiResponse = await axios.post(
        `${process.env.AI_SERVICE_URL}/embed-image`,
        form,
        {
          headers: form.getHeaders(),
          timeout: 120000,
        }
      );

      photo.embedding = aiResponse.data.embedding;

      await photo.save();

      res.json({
        message: "Embedding generated",
        photoId: photo._id,
      });
    } catch (error) {
      next(error);
    }
  }
);

module.exports = router;
