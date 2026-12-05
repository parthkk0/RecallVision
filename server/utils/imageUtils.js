const crypto = require("crypto");
const mongoose = require("mongoose");
const cloudinary = require("../config/cloudinary");
const Photo = require("../models/Photo");

const PHOTO_CATEGORIES = [
  "Bikes / Motorcycles",
  "Cars",
  "Phones",
  "Bags",
  "Others",
];

const STORAGE_LIMIT_BYTES =
  Number(process.env.STORAGE_LIMIT_BYTES) || 500 * 1024 * 1024; // 500 MB

const MAX_UPLOAD_BATCH = Math.max(
  1,
  Math.min(10, Number(process.env.MAX_UPLOAD_BATCH) || 5)
);

const DEFAULT_PHASH_THRESHOLD = Math.max(
  0,
  Math.min(64, Number.parseInt(process.env.PHASH_MAX_DISTANCE || "8", 10) || 8)
);

const DEFAULT_CONFIDENCE_THRESHOLD = Math.max(
  0.05,
  Math.min(0.99, Number.parseFloat(process.env.CLASSIFICATION_CONFIDENCE_THRESHOLD || "0.40") || 0.4)
);

function computeSha256(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function validateImageBuffer(buffer, mimetype) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return { valid: false, message: "Uploaded image file is empty" };
  }

  // Check magic headers to fail fast on corrupted or spoofed files.
  const isJpeg =
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff;
  const isPng =
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a;
  const isWebp =
    buffer.length >= 12 &&
    buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "WEBP";

  if (!isJpeg && !isPng && !isWebp) {
    return {
      valid: false,
      message: "Corrupted or unsupported image file (expected valid JPG, PNG, or WEBP)",
    };
  }

  if (
    (mimetype === "image/jpeg" && !isJpeg) ||
    (mimetype === "image/png" && !isPng) ||
    (mimetype === "image/webp" && !isWebp)
  ) {
    // Allow matching magic bytes even if client sent generic image/jpg, reject mismatches
    if (!isJpeg && !isPng && !isWebp) {
      return {
        valid: false,
        message: "File content does not match a supported image format",
      };
    }
  }

  return { valid: true };
}

function buildThumbnailUrl(publicId, fallbackUrl = "") {
  if (!publicId) return fallbackUrl;
  return cloudinary.url(publicId, {
    resource_type: "image",
    secure: true,
    transformation: [
      { width: 480, height: 360, crop: "limit", quality: "auto", fetch_format: "auto" },
    ],
  });
}

async function getUserStorageStats(userId) {
  const objectUserId = new mongoose.Types.ObjectId(userId);
  const rows = await Photo.aggregate([
    { $match: { user: objectUserId } },
    {
      $group: {
        _id: { $cond: [{ $eq: ["$isDeleted", true] }, "trash", "active"] },
        bytes: { $sum: { $ifNull: ["$fileSize", 0] } },
        count: { $sum: 1 },
      },
    },
  ]);

  let activeBytes = 0;
  let activeCount = 0;
  let trashBytes = 0;
  let trashCount = 0;

  for (const row of rows) {
    if (row._id === "trash") {
      trashBytes = row.bytes || 0;
      trashCount = row.count || 0;
    } else {
      activeBytes = row.bytes || 0;
      activeCount = row.count || 0;
    }
  }

  const usedBytes = activeBytes + trashBytes;
  const availableBytes = Math.max(0, STORAGE_LIMIT_BYTES - usedBytes);
  const usedPercent = Math.min(
    100,
    Number(((usedBytes / STORAGE_LIMIT_BYTES) * 100).toFixed(2))
  );

  return {
    activeBytes,
    activeCount,
    trashBytes,
    trashCount,
    usedBytes,
    limitBytes: STORAGE_LIMIT_BYTES,
    availableBytes,
    usedPercent,
  };
}

module.exports = {
  PHOTO_CATEGORIES,
  STORAGE_LIMIT_BYTES,
  MAX_UPLOAD_BATCH,
  DEFAULT_PHASH_THRESHOLD,
  DEFAULT_CONFIDENCE_THRESHOLD,
  computeSha256,
  validateImageBuffer,
  buildThumbnailUrl,
  getUserStorageStats,
};
