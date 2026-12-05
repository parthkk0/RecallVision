const mongoose = require("mongoose");

const photoSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 150
    },
    imageUrl: {
      type: String,
      required: true
    },
    publicId: {
      type: String,
      required: true
    },
    album: {
      type: String,
      trim: true,
      maxlength: 100,
      default: "Uncategorized"
    },
    tags: {
      type: [String],
      default: []
    },
    embedding: {
      type: [Number],
      default: undefined
    },
    takenAt: {
      type: Date,
      default: null
    }
  },
  { timestamps: true }
);

photoSchema.index({ user: 1, createdAt: -1 });
photoSchema.index({ user: 1, album: 1 });
photoSchema.index({ user: 1, tags: 1 });

module.exports = mongoose.model("Photo", photoSchema);
