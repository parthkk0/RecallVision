const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const axios = require("axios");
const multer = require("multer");
const User = require("../models/User");
const protect = require("../middleware/auth");
const cloudinary = require("../config/cloudinary");

const router = express.Router();

const avatarUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    const allowed = ["image/jpeg", "image/png", "image/webp"];
    if (!allowed.includes(file.mimetype)) {
      return cb(new Error("Only JPG, PNG, and WEBP profile pictures are allowed"));
    }
    cb(null, true);
  },
});

function issueToken(userId) {
  return jwt.sign(
    { sub: userId.toString() },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || "20d" }
  );
}

function publicUser(user) {
  return {
    id: user._id,
    name: user.name,
    email: user.email,
    profilePicture: user.profilePicture || "",
  };
}

async function verifyTurnstile(token, remoteIp) {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) {
    const error = new Error("Server CAPTCHA verification is not configured.");
    error.status = 503;
    throw error;
  }
  if (!token || typeof token !== "string" || token.length > 2048) {
    const error = new Error("Complete the CAPTCHA verification.");
    error.status = 400;
    throw error;
  }

  const body = new URLSearchParams({
    secret,
    response: token,
  });
  if (remoteIp) body.set("remoteip", remoteIp);

  const response = await axios.post(
    "https://challenges.cloudflare.com/turnstile/v0/siteverify",
    body.toString(),
    {
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      timeout: 10000,
    }
  );

  if (!response.data?.success) {
    const error = new Error("CAPTCHA verification failed. Please try again.");
    error.status = 400;
    throw error;
  }
}

function uploadAvatarToCloudinary(buffer) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: "recallvision/profile-pictures",
        resource_type: "image",
        allowed_formats: ["jpg", "jpeg", "png", "webp"],
        transformation: [{ width: 512, height: 512, crop: "limit" }],
      },
      (error, result) => {
        if (error) return reject(error);
        resolve(result);
      }
    );
    stream.end(buffer);
  });
}

router.post("/register", async (req, res, next) => {
  try {
    const name = String(req.body.name || "").trim();
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");

    if (!name || name.length > 80) {
      return res.status(400).json({ message: "Name is required (maximum 80 characters)" });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      return res.status(400).json({ message: "Enter a valid email address" });
    }
    if (password.length < 8 || password.length > 72) {
      return res.status(400).json({ message: "Password must be 8–72 characters" });
    }

    const exists = await User.findOne({ email }).lean();
    if (exists) return res.status(409).json({ message: "Email is already registered" });

    const hashed = await bcrypt.hash(password, 12);
    const user = await User.create({ name, email, password: hashed });

    return res.status(201).json({
      token: issueToken(user._id),
      user: publicUser(user),
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ message: "Email is already registered" });
    }
    next(error);
  }
});

router.post("/login", async (req, res, next) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");

    const user = await User.findOne({ email }).select("+password");
    if (!user || !(await bcrypt.compare(password, user.password))) {
      return res.status(401).json({ message: "Invalid email or password" });
    }

    return res.json({
      token: issueToken(user._id),
      user: publicUser(user),
    });
  } catch (error) {
    next(error);
  }
});

router.get("/me", protect, async (req, res, next) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user) return res.status(404).json({ message: "User not found" });
    res.json({ user: publicUser(user) });
  } catch (error) {
    next(error);
  }
});

// Update the authenticated user's display name.
router.patch("/profile", protect, async (req, res, next) => {
  try {
    const name = String(req.body.name || "").trim();
    if (!name || name.length > 80) {
      return res.status(400).json({ message: "Name is required (maximum 80 characters)." });
    }

    const user = await User.findByIdAndUpdate(
      req.user.id,
      { $set: { name } },
      { new: true, runValidators: true }
    );

    if (!user) return res.status(404).json({ message: "User not found." });
    return res.json({ message: "Profile updated.", user: publicUser(user) });
  } catch (error) {
    next(error);
  }
});

// Upload/replace profile picture. The file is stored in the existing Cloudinary account.
router.post("/profile/avatar", protect, avatarUpload.single("avatar"), async (req, res, next) => {
  let uploaded;
  try {
    if (!req.file) {
      return res.status(400).json({ message: "Choose a profile picture to upload." });
    }

    const user = await User.findById(req.user.id).select("+profilePicturePublicId");
    if (!user) return res.status(404).json({ message: "User not found." });

    uploaded = await uploadAvatarToCloudinary(req.file.buffer);

    const previousPublicId = user.profilePicturePublicId;
    user.profilePicture = uploaded.secure_url;
    user.profilePicturePublicId = uploaded.public_id;
    await user.save();

    if (previousPublicId) {
      cloudinary.uploader.destroy(previousPublicId).catch((cleanupError) => {
        console.error("Old profile picture cleanup failed:", cleanupError.message);
      });
    }

    return res.json({ message: "Profile picture updated.", user: publicUser(user) });
  } catch (error) {
    if (uploaded?.public_id) {
      cloudinary.uploader.destroy(uploaded.public_id).catch(() => {});
    }
    next(error);
  }
});

// Verify CAPTCHA and current password before changing the password.
router.patch("/change-password", protect, async (req, res, next) => {
  try {
    const currentPassword = String(req.body.currentPassword || "");
    const newPassword = String(req.body.newPassword || "");
    const turnstileToken = req.body.turnstileToken;

    if (!currentPassword || currentPassword.length > 72) {
      return res.status(400).json({ message: "Enter your current password." });
    }
    if (newPassword.length < 8 || newPassword.length > 72) {
      return res.status(400).json({ message: "New password must be 8–72 characters." });
    }
    if (currentPassword === newPassword) {
      return res.status(400).json({ message: "New password must differ from your current password." });
    }

    await verifyTurnstile(turnstileToken, req.ip);

    const user = await User.findById(req.user.id).select("+password");
    if (!user) return res.status(404).json({ message: "User not found." });

    const matches = await bcrypt.compare(currentPassword, user.password);
    if (!matches) {
      return res.status(401).json({ message: "Current password is incorrect." });
    }

    user.password = await bcrypt.hash(newPassword, 12);
    await user.save();

    return res.json({ message: "Password changed successfully. You can continue using your current session." });
  } catch (error) {
    if (error.response) {
      return res.status(502).json({ message: "Could not verify CAPTCHA right now. Please try again." });
    }
    next(error);
  }
});

module.exports = router;
