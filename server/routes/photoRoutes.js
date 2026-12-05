const express = require("express");
const multer = require("multer");
const axios = require("axios");

const Photo = require("../models/Photo");
const cloudinary = require("../config/cloudinary");
const protect = require("../middleware/auth");
const { normalizeTags, escapeRegex } = require("../utils/validators");
const {
  PHOTO_CATEGORIES,
  STORAGE_LIMIT_BYTES,
  MAX_UPLOAD_BATCH,
  DEFAULT_PHASH_THRESHOLD,
  DEFAULT_CONFIDENCE_THRESHOLD,
  computeSha256,
  validateImageBuffer,
  buildThumbnailUrl,
  getUserStorageStats,
} = require("../utils/imageUtils");
const {
  checkAiHealth,
  classifyImageBuffer,
  encodePhashBuffer,
  createClipEmbedding,
  createClipTextEmbedding,
} = require("../services/aiClient");
const {
  analyzeUserDuplicates,
  validateSafeDuplicateDeletion,
} = require("../services/duplicateService");

const router = express.Router();

const MAX_FILE_SIZE = 5 * 1024 * 1024;
const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp"];

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE,
    files: MAX_UPLOAD_BATCH,
  },
  fileFilter: (req, file, cb) => {
    if (!ALLOWED_TYPES.includes(file.mimetype)) {
      return cb(new Error("Only JPG, PNG, and WEBP images are allowed"));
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

async function destroyCloudinaryAsset(publicId) {
  if (!publicId) return { ok: true, result: "missing" };
  const result = await cloudinary.uploader.destroy(publicId, {
    resource_type: "image",
  });
  if (result?.result === "ok" || result?.result === "not found") {
    return { ok: true, result: result.result };
  }
  return {
    ok: false,
    result: result?.result || "unknown",
    error: `Unexpected Cloudinary deletion response: ${result?.result || "unknown"}`,
  };
}

// Shared photo processing function used by single and bulk uploads.
async function processPhoto(file, userId, metadata, options = {}) {
  let cloudinaryResult;

  try {
    const title = String(metadata.title || "").trim();
    const album = String(metadata.album || "Uncategorized").trim();

    if (!title || title.length > 150 || album.length > 100) {
      throw new Error("Enter a valid title and album name");
    }

    const tags = normalizeTags(metadata.tags || "[]");

    // 1. Validate image content before storage or AI processing.
    const validation = validateImageBuffer(file.buffer, file.mimetype);
    if (!validation.valid) {
      throw new Error(validation.message);
    }

    // 2. Enforce 500 MB storage cap before accepting upload.
    const storage = await getUserStorageStats(userId);
    if (storage.usedBytes + file.size > STORAGE_LIMIT_BYTES) {
      const availableMb = (storage.availableBytes / (1024 * 1024)).toFixed(2);
      const limitMb = (STORAGE_LIMIT_BYTES / (1024 * 1024)).toFixed(0);
      throw new Error(
        `Storage limit exceeded (${availableMb} MB remaining of ${limitMb} MB limit). Delete unused duplicates or empty trash to free space.`
      );
    }

    // 3. Compute exact SHA-256 hash in Node.js (custom implementation).
    const sha256Hash = computeSha256(file.buffer);

    // 4. Reuse cached AI/PHash results if an identical unchanged active file exists.
    const cachedMatch = await Photo.findOne({
      user: userId,
      sha256Hash,
      isDeleted: { $ne: true },
      processingStatus: "completed",
      perceptualHash: { $ne: "" },
    })
      .select("-embedding")
      .lean();

    const confidenceThreshold =
      options.confidenceThreshold ?? DEFAULT_CONFIDENCE_THRESHOLD;

    let category = "Others";
    let confidenceScore = 0;
    let classificationUncertain = false;
    let classificationLabel = "";
    let perceptualHash = "";
    let imageWidth = 0;
    let imageHeight = 0;
    let processingStatus = "completed";
    let processingErrors = [];

    if (cachedMatch) {
      perceptualHash = cachedMatch.perceptualHash;
      imageWidth = cachedMatch.imageWidth || 0;
      imageHeight = cachedMatch.imageHeight || 0;
      if (!cachedMatch.categoryOverridden) {
        category = cachedMatch.category || "Others";
        confidenceScore = cachedMatch.confidenceScore || 0;
        classificationUncertain = Boolean(cachedMatch.classificationUncertain);
        classificationLabel = cachedMatch.classificationLabel || "";
      }
    }

    // Run independent PHash encoding (via idealo/imagededup) if not cached.
    if (!perceptualHash) {
      try {
        const phashData = await encodePhashBuffer(file.buffer, file.mimetype);
        if (phashData?.perceptual_hash) {
          perceptualHash = phashData.perceptual_hash;
          imageWidth = phashData.width || imageWidth;
          imageHeight = phashData.height || imageHeight;
        } else {
          processingStatus = "partial";
        }
      } catch (err) {
        if (err.response?.status === 400 || err.response?.status === 415) {
          throw new Error(
            err.response.data?.detail || "Uploaded file is corrupted or unsupported"
          );
        }
        processingStatus = "partial";
        processingErrors.push(`PHash: ${err.message}`);
      }
    }

    // Run independent AI image classification if not cached from an unedited match.
    if (!cachedMatch || cachedMatch.categoryOverridden) {
      try {
        const clsData = await classifyImageBuffer(
          file.buffer,
          file.mimetype,
          confidenceThreshold
        );
        if (clsData?.category) {
          category = PHOTO_CATEGORIES.includes(clsData.category)
            ? clsData.category
            : "Others";
          confidenceScore = Number(clsData.confidence || 0);
          classificationUncertain = Boolean(clsData.uncertain);
          classificationLabel = String(clsData.raw_label || "");
          imageWidth = clsData.width || imageWidth;
          imageHeight = clsData.height || imageHeight;
        } else {
          processingStatus = "partial";
        }
      } catch (err) {
        if (err.response?.status === 400 || err.response?.status === 415) {
          throw new Error(
            err.response.data?.detail || "Uploaded file is corrupted or unsupported"
          );
        }
        processingStatus = "partial";
        processingErrors.push(`Classification: ${err.message}`);
      }
    }

    // 5. Upload original image to Cloudinary (single copy; thumbnails generated on the fly via URL).
    cloudinaryResult = await uploadToCloudinary(file.buffer);
    const thumbnailUrl = buildThumbnailUrl(
      cloudinaryResult.public_id,
      cloudinaryResult.secure_url
    );

    // Optional CLIP embedding (only when explicitly enabled so uploads remain fast).
    let embedding;
    if (process.env.ENABLE_CLIP === "true") {
      try {
        embedding = await createClipEmbedding(file.buffer, file.mimetype);
      } catch (aiError) {
        console.warn("CLIP embedding skipped:", aiError.message);
      }
    }

    const photo = await Photo.create({
      user: userId,
      title,
      originalFilename: String(file.originalname || title).slice(0, 255),
      album: album || "Uncategorized",
      tags,
      imageUrl: cloudinaryResult.secure_url,
      thumbnailUrl,
      publicId: cloudinaryResult.public_id,
      mimeType: file.mimetype || "",
      fileSize: file.size || cloudinaryResult.bytes || 0,
      imageWidth: imageWidth || cloudinaryResult.width || 0,
      imageHeight: imageHeight || cloudinaryResult.height || 0,
      sha256Hash,
      perceptualHash,
      category,
      confidenceScore,
      classificationUncertain,
      classificationLabel,
      categoryOverridden: false,
      processingStatus,
      processingError: processingErrors.join("; "),
      ...(embedding ? { embedding } : {}),
    });

    return {
      success: true,
      photo,
    };
  } catch (error) {
    if (cloudinaryResult?.public_id) {
      try {
        await cloudinary.uploader.destroy(cloudinaryResult.public_id);
      } catch (cleanupError) {
        console.error("Cloudinary cleanup failed:", cleanupError.message);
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
// ==========================================

router.post("/upload", upload.single("photo"), async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ message: "Select an image to upload" });
    }

    const confidenceThreshold = req.body.confidenceThreshold
      ? Number.parseFloat(req.body.confidenceThreshold)
      : undefined;

    const result = await processPhoto(req.file, req.user.id, req.body, {
      confidenceThreshold,
    });

    if (!result.success) {
      return res.status(400).json({ message: result.error });
    }

    const analysis = await analyzeUserDuplicates(req.user.id);
    const updatedPhoto = await Photo.findById(result.photo._id)
      .select("-embedding")
      .lean();

    return res.status(201).json({
      message: "Photo uploaded successfully",
      photo: updatedPhoto || result.photo,
      stats: analysis.stats,
    });
  } catch (error) {
    next(error);
  }
});

// ==========================================
// BULK PHOTO UPLOAD (4-5 images per batch)
// ==========================================

router.post(
  "/bulk-upload",
  upload.array("photos", MAX_UPLOAD_BATCH),
  async (req, res, next) => {
    try {
      if (!req.files || req.files.length === 0) {
        return res.status(400).json({ message: "Select at least one image" });
      }

      if (req.files.length > MAX_UPLOAD_BATCH) {
        return res.status(400).json({
          message: `Maximum ${MAX_UPLOAD_BATCH} images allowed per upload operation`,
        });
      }

      const storage = await getUserStorageStats(req.user.id);
      const batchBytes = req.files.reduce((sum, f) => sum + (f.size || 0), 0);
      if (storage.usedBytes + batchBytes > STORAGE_LIMIT_BYTES) {
        const availableMb = (storage.availableBytes / (1024 * 1024)).toFixed(2);
        const limitMb = (STORAGE_LIMIT_BYTES / (1024 * 1024)).toFixed(0);
        return res.status(400).json({
          message: `Batch exceeds available storage (${availableMb} MB free of ${limitMb} MB limit).`,
        });
      }

      const album = String(req.body.album || "Uncategorized").trim();
      if (album.length > 100) {
        return res.status(400).json({
          message: "Album name cannot exceed 100 characters",
        });
      }

      let tags;
      try {
        tags = normalizeTags(req.body.tags || "[]");
      } catch {
        return res.status(400).json({ message: "Invalid tags format" });
      }

      const confidenceThreshold = req.body.confidenceThreshold
        ? Number.parseFloat(req.body.confidenceThreshold)
        : undefined;

      const results = [];
      for (const file of req.files) {
        const title = String(file.originalname || "Untitled")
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
          },
          { confidenceThreshold }
        );

        results.push({
          filename: file.originalname,
          ...result,
        });
      }

      const successful = results.filter((r) => r.success);
      const failed = results.filter((r) => !r.success);
      const analysis = await analyzeUserDuplicates(req.user.id);

      return res.status(successful.length > 0 ? 200 : 400).json({
        message: "Bulk upload processing completed",
        total: results.length,
        successful: successful.length,
        failed: failed.length,
        results,
        stats: analysis.stats,
      });
    } catch (error) {
      next(error);
    }
  }
);

// ==========================================
// DASHBOARD STATS & STORAGE SUMMARY
// ==========================================

router.get("/stats", async (req, res, next) => {
  try {
    const phashThreshold =
      req.query.threshold !== undefined
        ? Number.parseInt(req.query.threshold, 10)
        : DEFAULT_PHASH_THRESHOLD;

    const [analysis, aiHealth] = await Promise.all([
      analyzeUserDuplicates(req.user.id, { phashThreshold, persist: true }),
      checkAiHealth(),
    ]);

    res.json({
      stats: analysis.stats,
      phashThreshold: analysis.phashThreshold,
      phashAvailable: analysis.phashAvailable,
      aiHealth,
      categories: PHOTO_CATEGORIES,
      config: {
        storageLimitBytes: STORAGE_LIMIT_BYTES,
        maxUploadBatch: MAX_UPLOAD_BATCH,
        defaultPhashThreshold: DEFAULT_PHASH_THRESHOLD,
        defaultConfidenceThreshold: DEFAULT_CONFIDENCE_THRESHOLD,
      },
    });
  } catch (error) {
    next(error);
  }
});

// ==========================================
// DUPLICATE DETECTION & GROUPS
// ==========================================

router.get("/duplicates", async (req, res, next) => {
  try {
    const phashThreshold =
      req.query.threshold !== undefined
        ? Number.parseInt(req.query.threshold, 10)
        : DEFAULT_PHASH_THRESHOLD;

    const analysis = await analyzeUserDuplicates(req.user.id, {
      phashThreshold,
      persist: true,
    });

    res.json(analysis);
  } catch (error) {
    next(error);
  }
});

// ==========================================
// PROCESS PENDING / UNANALYZED IMAGES
// ==========================================

router.post("/process-pending", async (req, res, next) => {
  try {
    const confidenceThreshold =
      req.body?.confidenceThreshold !== undefined
        ? Number.parseFloat(req.body.confidenceThreshold)
        : DEFAULT_CONFIDENCE_THRESHOLD;
    const forceReclassify = Boolean(req.body?.forceReclassify);

    const pendingPhotos = await Photo.find({
      user: req.user.id,
      isDeleted: { $ne: true },
      $or: [
        { sha256Hash: { $in: ["", null] } },
        { perceptualHash: { $in: ["", null] } },
        { processingStatus: { $ne: "completed" } },
        ...(forceReclassify ? [{ categoryOverridden: { $ne: true } }] : []),
      ],
    }).select("-embedding");

    let processed = 0;
    let skipped = 0;
    const errors = [];

    for (const photo of pendingPhotos) {
      const needsHash = !photo.sha256Hash;
      const needsPhash = !photo.perceptualHash;
      const needsClassification =
        !photo.categoryOverridden &&
        (photo.processingStatus !== "completed" || forceReclassify);

      if (!needsHash && !needsPhash && !needsClassification) {
        skipped += 1;
        continue;
      }

      try {
        const response = await axios.get(photo.imageUrl, {
          responseType: "arraybuffer",
          timeout: 60000,
          maxContentLength: MAX_FILE_SIZE,
        });
        const buffer = Buffer.from(response.data);
        const mimetype =
          photo.mimeType || response.headers["content-type"] || "image/jpeg";

        if (needsHash) {
          photo.sha256Hash = computeSha256(buffer);
        }
        if (!photo.fileSize) {
          photo.fileSize = buffer.length;
        }

        let status = "completed";
        const itemErrors = [];

        if (needsPhash) {
          try {
            const phashData = await encodePhashBuffer(buffer, mimetype);
            if (phashData?.perceptual_hash) {
              photo.perceptualHash = phashData.perceptual_hash;
              photo.imageWidth = photo.imageWidth || phashData.width || 0;
              photo.imageHeight = photo.imageHeight || phashData.height || 0;
            } else {
              status = "partial";
            }
          } catch (err) {
            status = "partial";
            itemErrors.push(err.message);
          }
        }

        if (needsClassification) {
          try {
            const clsData = await classifyImageBuffer(
              buffer,
              mimetype,
              confidenceThreshold
            );
            if (clsData?.category) {
              photo.category = PHOTO_CATEGORIES.includes(clsData.category)
                ? clsData.category
                : "Others";
              photo.confidenceScore = Number(clsData.confidence || 0);
              photo.classificationUncertain = Boolean(clsData.uncertain);
              photo.classificationLabel = String(clsData.raw_label || "");
              photo.imageWidth = photo.imageWidth || clsData.width || 0;
              photo.imageHeight = photo.imageHeight || clsData.height || 0;
            } else {
              status = "partial";
            }
          } catch (err) {
            status = "partial";
            itemErrors.push(err.message);
          }
        }

        photo.processingStatus = status;
        photo.processingError = itemErrors.join("; ");
        if (!photo.thumbnailUrl) {
          photo.thumbnailUrl = buildThumbnailUrl(photo.publicId, photo.imageUrl);
        }

        await photo.save();
        processed += 1;
      } catch (err) {
        errors.push({ photoId: photo._id, error: err.message });
      }
    }

    const analysis = await analyzeUserDuplicates(req.user.id);
    res.json({
      message: "Pending image processing completed",
      processed,
      skipped,
      errors,
      ...analysis,
    });
  } catch (error) {
    next(error);
  }
});

// ==========================================
// SAFE DUPLICATE DELETION (TRASH OR PERMANENT)
// ==========================================

router.post("/duplicates/delete", async (req, res, next) => {
  try {
    const photoIds = Array.isArray(req.body?.photoIds)
      ? [...new Set(req.body.photoIds.map(String))]
      : [];
    const mode = req.body?.mode === "permanent" ? "permanent" : "trash";
    const confirm = req.body?.confirm === true;
    const phashThreshold =
      req.body?.phashThreshold !== undefined
        ? Number.parseInt(req.body.phashThreshold, 10)
        : DEFAULT_PHASH_THRESHOLD;

    if (!confirm) {
      return res.status(400).json({
        message: "Explicit user confirmation is required before deleting images.",
      });
    }

    if (photoIds.length === 0) {
      return res.status(400).json({
        message: "Select at least one duplicate image to delete.",
      });
    }

    const analysis = await analyzeUserDuplicates(req.user.id, {
      phashThreshold,
      persist: false,
    });

    const violations = validateSafeDuplicateDeletion(analysis.groups, photoIds);
    if (violations.length > 0) {
      return res.status(400).json({
        message: violations[0].message,
        violations,
      });
    }

    const targetPhotos = await Photo.find({
      _id: { $in: photoIds },
      user: req.user.id,
      isDeleted: { $ne: true },
    });

    if (targetPhotos.length === 0) {
      return res.status(404).json({
        message: "No matching active images were found.",
      });
    }

    const deletedIds = [];
    const failed = [];

    if (mode === "trash") {
      await Photo.updateMany(
        {
          _id: { $in: targetPhotos.map((p) => p._id) },
          user: req.user.id,
        },
        {
          $set: {
            isDeleted: true,
            deletedAt: new Date(),
            duplicateGroupId: null,
            duplicateType: "none",
          },
        }
      );
      for (const p of targetPhotos) {
        deletedIds.push(String(p._id));
      }
    } else {
      for (const photo of targetPhotos) {
        try {
          const cloudRes = await destroyCloudinaryAsset(photo.publicId);
          if (!cloudRes.ok) {
            failed.push({
              id: String(photo._id),
              title: photo.title,
              error: cloudRes.error,
            });
            continue;
          }
          await photo.deleteOne();
          deletedIds.push(String(photo._id));
        } catch (err) {
          failed.push({
            id: String(photo._id),
            title: photo.title,
            error: err.message || "Failed to delete stored file",
          });
        }
      }
    }

    const updatedAnalysis = await analyzeUserDuplicates(req.user.id, {
      phashThreshold,
      persist: true,
    });

    return res.status(deletedIds.length > 0 ? 200 : 502).json({
      message:
        mode === "trash"
          ? `Moved ${deletedIds.length} image(s) to Trash.`
          : `Permanently deleted ${deletedIds.length} image(s).`,
      mode,
      deletedIds,
      failed,
      ...updatedAnalysis,
    });
  } catch (error) {
    next(error);
  }
});

// ==========================================
// TRASH / RECYCLE BIN
// ==========================================

router.get("/trash", async (req, res, next) => {
  try {
    const [photos, storage] = await Promise.all([
      Photo.find({ user: req.user.id, isDeleted: true })
        .select("-embedding")
        .sort({ deletedAt: -1 })
        .lean(),
      getUserStorageStats(req.user.id),
    ]);

    res.json({ photos, storage });
  } catch (error) {
    next(error);
  }
});

router.delete("/trash/empty", async (req, res, next) => {
  try {
    const confirm = req.body?.confirm === true || req.query.confirm === "true";
    if (!confirm) {
      return res.status(400).json({
        message: "Explicit confirmation is required to empty Trash.",
      });
    }

    const trashed = await Photo.find({
      user: req.user.id,
      isDeleted: true,
    });

    let deletedCount = 0;
    const failed = [];

    for (const photo of trashed) {
      try {
        const cloudRes = await destroyCloudinaryAsset(photo.publicId);
        if (!cloudRes.ok) {
          failed.push({ id: String(photo._id), error: cloudRes.error });
          continue;
        }
        await photo.deleteOne();
        deletedCount += 1;
      } catch (err) {
        failed.push({ id: String(photo._id), error: err.message });
      }
    }

    const storage = await getUserStorageStats(req.user.id);
    res.status(failed.length && deletedCount === 0 ? 502 : 200).json({
      message: `Permanently deleted ${deletedCount} trashed image(s).`,
      deletedCount,
      failed,
      storage,
    });
  } catch (error) {
    next(error);
  }
});

// ==========================================
// LIST AND SEARCH PHOTOS
// ==========================================

router.get("/", async (req, res, next) => {
  try {
    const search = String(req.query.search || "").trim().slice(0, 100);
    const album = String(req.query.album || "").trim().slice(0, 100);
    const category = String(req.query.category || "").trim().slice(0, 50);
    const duplicateType = String(req.query.duplicateType || "").trim();

    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(
      60,
      Math.max(1, Number.parseInt(req.query.limit, 10) || 24)
    );

    const filter = {
      user: req.user.id,
      isDeleted: { $ne: true },
    };

    if (album) filter.album = album;
    if (category && PHOTO_CATEGORIES.includes(category)) {
      filter.category = category;
    }
    if (["exact", "near", "none"].includes(duplicateType)) {
      filter.duplicateType = duplicateType;
    }

    if (search) {
      const regex = new RegExp(escapeRegex(search), "i");
      filter.$or = [
        { title: regex },
        { originalFilename: regex },
        { album: regex },
        { category: regex },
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
    const albums = await Photo.distinct("album", {
      user: req.user.id,
      isDeleted: { $ne: true },
    });

    res.json({
      albums: albums.sort((a, b) => a.localeCompare(b)),
    });
  } catch (error) {
    next(error);
  }
});

// ==========================================
// AI SEARCH (CLIP SEMANTIC SEARCH)
// ==========================================

router.get("/ai-search", async (req, res, next) => {
  try {
    const query = String(req.query.q || "").trim();
    if (!query || query.length > 200) {
      return res.status(400).json({
        message: "Enter a search query (maximum 200 characters)",
      });
    }

    let queryVector;
    try {
      queryVector = await createClipTextEmbedding(query);
    } catch (err) {
      return res.status(err.response?.status || err.status || 503).json({
        message:
          err.response?.data?.detail ||
          err.message ||
          "AI search is not enabled.",
      });
    }

    const photos = await Photo.find({
      user: req.user.id,
      isDeleted: { $ne: true },
      embedding: { $exists: true, $ne: [] },
    }).lean();

    const ranked = photos
      .map((photo) => {
        const vector = photo.embedding || [];
        if (vector.length !== queryVector.length) return null;

        const similarity = vector.reduce(
          (sum, value, index) => sum + value * queryVector[index],
          0
        );
        const { embedding, ...safePhoto } = photo;
        return { ...safePhoto, similarity };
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
// EDIT PHOTO / MANUAL CATEGORY OVERRIDE
// ==========================================

router.patch("/:id", async (req, res, next) => {
  try {
    const updates = {};

    if (req.body.title !== undefined) {
      const title = String(req.body.title).trim();
      if (!title || title.length > 150) {
        return res.status(400).json({ message: "Title must be 1–150 characters" });
      }
      updates.title = title;
    }

    if (req.body.album !== undefined) {
      const album = String(req.body.album).trim();
      if (album.length > 100) {
        return res.status(400).json({ message: "Album is too long" });
      }
      updates.album = album || "Uncategorized";
    }

    if (req.body.tags !== undefined) {
      updates.tags = normalizeTags(req.body.tags);
    }

    if (req.body.category !== undefined) {
      const category = String(req.body.category).trim();
      if (!PHOTO_CATEGORIES.includes(category)) {
        return res.status(400).json({
          message: `Category must be one of: ${PHOTO_CATEGORIES.join(", ")}`,
        });
      }
      updates.category = category;
      updates.categoryOverridden = true;
      updates.classificationUncertain = false;
      updates.confidenceScore = 1;
      updates.classificationLabel = "manual";
    }

    const photo = await Photo.findOneAndUpdate(
      { _id: req.params.id, user: req.user.id },
      { $set: updates },
      { new: true, runValidators: true }
    ).select("-embedding");

    if (!photo) {
      return res.status(404).json({ message: "Photo not found" });
    }

    res.json({ message: "Photo updated", photo });
  } catch (error) {
    next(error);
  }
});

// ==========================================
// EXCLUDE PHOTO FROM DUPLICATE GROUP
// ==========================================

router.post("/:id/exclude-duplicate", async (req, res, next) => {
  try {
    const targetIds = Array.isArray(req.body?.peerIds)
      ? req.body.peerIds.map(String).filter((id) => id !== req.params.id)
      : [];

    const photo = await Photo.findOne({
      _id: req.params.id,
      user: req.user.id,
      isDeleted: { $ne: true },
    });

    if (!photo) {
      return res.status(404).json({ message: "Photo not found" });
    }

    let peerIds = targetIds;
    if (peerIds.length === 0 && photo.duplicateGroupId) {
      const peers = await Photo.find({
        user: req.user.id,
        isDeleted: { $ne: true },
        duplicateGroupId: photo.duplicateGroupId,
        _id: { $ne: photo._id },
      }).select("_id");
      peerIds = peers.map((p) => String(p._id));
    }

    if (peerIds.length > 0) {
      await Photo.updateOne(
        { _id: photo._id, user: req.user.id },
        { $addToSet: { ignoredDuplicateIds: { $each: peerIds } } }
      );
      await Photo.updateMany(
        { _id: { $in: peerIds }, user: req.user.id },
        { $addToSet: { ignoredDuplicateIds: photo._id } }
      );
    }

    const phashThreshold =
      req.body?.phashThreshold !== undefined
        ? Number.parseInt(req.body.phashThreshold, 10)
        : DEFAULT_PHASH_THRESHOLD;

    const analysis = await analyzeUserDuplicates(req.user.id, {
      phashThreshold,
      persist: true,
    });

    res.json({
      message: "Photo excluded from duplicate group",
      ...analysis,
    });
  } catch (error) {
    next(error);
  }
});

// ==========================================
// RESTORE FROM TRASH
// ==========================================

router.post("/:id/restore", async (req, res, next) => {
  try {
    const photo = await Photo.findOneAndUpdate(
      { _id: req.params.id, user: req.user.id, isDeleted: true },
      { $set: { isDeleted: false, deletedAt: null } },
      { new: true }
    ).select("-embedding");

    if (!photo) {
      return res.status(404).json({ message: "Trashed photo not found" });
    }

    const analysis = await analyzeUserDuplicates(req.user.id);
    res.json({
      message: "Photo restored from Trash",
      photo,
      stats: analysis.stats,
    });
  } catch (error) {
    next(error);
  }
});

// ==========================================
// DELETE PHOTO (PERMANENT OR TRASH)
// ==========================================

router.delete("/:id", async (req, res, next) => {
  try {
    const mode = req.query.mode === "trash" ? "trash" : "permanent";
    const photo = await Photo.findOne({
      _id: req.params.id,
      user: req.user.id,
    });

    if (!photo) {
      return res.status(404).json({ message: "Photo not found" });
    }

    if (mode === "trash" && !photo.isDeleted) {
      photo.isDeleted = true;
      photo.deletedAt = new Date();
      photo.duplicateGroupId = null;
      photo.duplicateType = "none";
      await photo.save();

      const analysis = await analyzeUserDuplicates(req.user.id);
      return res.json({
        message: "Photo moved to Trash",
        mode: "trash",
        stats: analysis.stats,
      });
    }

    const cloudRes = await destroyCloudinaryAsset(photo.publicId);
    if (!cloudRes.ok) {
      return res.status(502).json({
        message: cloudRes.error || "Failed to delete stored file from Cloudinary",
      });
    }

    await photo.deleteOne();
    const analysis = await analyzeUserDuplicates(req.user.id);

    return res.json({
      message: "Photo permanently deleted",
      mode: "permanent",
      stats: analysis.stats,
    });
  } catch (error) {
    next(error);
  }
});

// ==========================================
// GENERATE EMBEDDING FOR EXISTING PHOTO
// ==========================================

router.post("/:id/refresh-embedding", async (req, res, next) => {
  try {
    const photo = await Photo.findOne({
      _id: req.params.id,
      user: req.user.id,
      isDeleted: { $ne: true },
    });

    if (!photo) {
      return res.status(404).json({ message: "Photo not found" });
    }

    const response = await axios.get(photo.imageUrl, {
      responseType: "arraybuffer",
      timeout: 60000,
      maxContentLength: MAX_FILE_SIZE,
    });

    const embedding = await createClipEmbedding(
      Buffer.from(response.data),
      response.headers["content-type"] || "image/jpeg"
    );

    photo.embedding = embedding;
    await photo.save();

    res.json({ message: "Embedding generated", photoId: photo._id });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
