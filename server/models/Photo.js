const mongoose = require("mongoose");

const PHOTO_CATEGORIES = [
  "Bikes / Motorcycles",
  "Cars",
  "Phones",
  "Bags",
  "Others",
];

const photoSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 150,
    },
    originalFilename: {
      type: String,
      trim: true,
      maxlength: 255,
      default: "",
    },
    imageUrl: {
      type: String,
      required: true,
    },
    thumbnailUrl: {
      type: String,
      default: "",
    },
    publicId: {
      type: String,
      required: true,
    },
    mimeType: {
      type: String,
      default: "",
    },
    fileSize: {
      type: Number,
      default: 0,
      min: 0,
    },
    imageWidth: {
      type: Number,
      default: 0,
      min: 0,
    },
    imageHeight: {
      type: Number,
      default: 0,
      min: 0,
    },
    sha256Hash: {
      type: String,
      default: "",
      index: true,
    },
    perceptualHash: {
      type: String,
      default: "",
      index: true,
    },
    category: {
      type: String,
      enum: PHOTO_CATEGORIES,
      default: "Others",
      index: true,
    },
    confidenceScore: {
      type: Number,
      default: 0,
      min: 0,
      max: 1,
    },
    classificationUncertain: {
      type: Boolean,
      default: false,
    },
    classificationLabel: {
      type: String,
      default: "",
    },
    categoryOverridden: {
      type: Boolean,
      default: false,
    },
    processingStatus: {
      type: String,
      enum: ["pending", "completed", "partial", "failed"],
      default: "pending",
    },
    processingError: {
      type: String,
      default: "",
    },
    duplicateGroupId: {
      type: String,
      default: null,
      index: true,
    },
    duplicateType: {
      type: String,
      enum: ["none", "exact", "near"],
      default: "none",
    },
    ignoredDuplicateIds: {
      type: [mongoose.Schema.Types.ObjectId],
      default: [],
    },
    isDeleted: {
      type: Boolean,
      default: false,
      index: true,
    },
    deletedAt: {
      type: Date,
      default: null,
    },
    album: {
      type: String,
      trim: true,
      maxlength: 100,
      default: "Uncategorized",
    },
    tags: {
      type: [String],
      default: [],
    },
    embedding: {
      type: [Number],
      default: undefined,
    },
    takenAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

photoSchema.index({ user: 1, createdAt: -1 });
photoSchema.index({ user: 1, album: 1 });
photoSchema.index({ user: 1, tags: 1 });
photoSchema.index({ user: 1, isDeleted: 1, createdAt: -1 });
photoSchema.index({ user: 1, isDeleted: 1, category: 1 });
photoSchema.index({ user: 1, isDeleted: 1, sha256Hash: 1 });

photoSchema.statics.CATEGORIES = PHOTO_CATEGORIES;

module.exports = mongoose.model("Photo", photoSchema);
