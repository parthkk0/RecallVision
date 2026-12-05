
require("dotenv").config();

const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");

const connectDB = require("./config/db");
const authRoutes = require("./routes/authRoutes");
const photoRoutes = require("./routes/photoRoutes");

const app = express();

app.use(helmet());

app.use(
  cors({
    origin: process.env.CLIENT_URL || "http://localhost:5173",
    methods: ["GET", "POST", "PATCH", "DELETE"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);

app.use(express.json({ limit: "20kb" }));

app.get("/", (req, res) => {
  res.json({
    name: "RecallVision API",
    status: "running",
  });
});

// Separate rate limits for registration and login.
// Development limits are more generous for testing.
const isProduction = process.env.NODE_ENV === "production";

const registerLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: isProduction ? 5 : 30,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: {
    message: "Too many registration attempts. Please try again later.",
  },
});

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: isProduction ? 10 : 60,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: {
    message: "Too many login attempts. Please try again later.",
  },
});

// Apply limits only to the relevant POST endpoints.
app.use("/api/auth/register", registerLimiter);
app.use("/api/auth/login", loginLimiter);

// Session checks (/me) are not affected by these two limiters.
app.use("/api/auth", authRoutes);

// Photo API
app.use("/api/photos", photoRoutes);

// Central error handler
app.use((err, req, res, next) => {
  console.error(err);

  if (err instanceof require("multer").MulterError) {
    let message = "Invalid upload";
    if (err.code === "LIMIT_FILE_SIZE") {
      message = "Image must be 5 MB or smaller";
    } else if (err.code === "LIMIT_FILE_COUNT") {
      const maxBatch = Number(process.env.MAX_UPLOAD_BATCH) || 5;
      message = `Maximum ${maxBatch} images allowed per upload operation`;
    }
    return res.status(400).json({ message });
  }

  if (
    err.message === "Only JPG, PNG, and WEBP images are allowed" ||
    err.message === "Only JPG, PNG, and WEBP profile pictures are allowed"
  ) {
    return res.status(400).json({
      message: err.message,
    });
  }

  const statusCode = Number.isInteger(err.status) ? err.status : 500;

  return res.status(statusCode).json({
    message:
      statusCode >= 500 && process.env.NODE_ENV === "production"
        ? "An unexpected server error occurred"
        : err.message || "Internal server error",
  });
});

const PORT = process.env.PORT || 5000;

connectDB()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`RecallVision API running on port ${PORT}`);
    });
  })
  .catch((error) => {
    console.error("Server startup failed:", error.message);
    process.exit(1);
  });
