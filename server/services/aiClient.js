const axios = require("axios");
const FormData = require("form-data");

function getAiServiceUrl() {
  const raw = String(process.env.AI_SERVICE_URL || "").trim();
  if (raw.toLowerCase() === "disabled" || raw.toLowerCase() === "none") {
    return "";
  }
  return (raw || "http://localhost:8000").replace(/\/+$/, "");
}

function buildImageForm(buffer, mimetype, filename = "upload.jpg") {
  const form = new FormData();
  const ext = (mimetype && mimetype.split("/")[1]) || "jpg";
  form.append("file", buffer, {
    filename: filename || `upload.${ext}`,
    contentType: mimetype || "image/jpeg",
  });
  return form;
}

async function checkAiHealth() {
  const baseUrl = getAiServiceUrl();
  if (!baseUrl) return { available: false, reason: "AI service disabled" };

  try {
    const response = await axios.get(`${baseUrl}/`, { timeout: 5000 });
    return { available: true, ...response.data };
  } catch (error) {
    return { available: false, reason: error.message };
  }
}

async function classifyImageBuffer(buffer, mimetype, confidenceThreshold) {
  const baseUrl = getAiServiceUrl();
  if (!baseUrl) return null;

  const form = buildImageForm(buffer, mimetype);
  const params = {};
  if (
    confidenceThreshold !== undefined &&
    confidenceThreshold !== null &&
    !Number.isNaN(Number(confidenceThreshold))
  ) {
    params.confidence_threshold = Number(confidenceThreshold);
  }

  const response = await axios.post(`${baseUrl}/classify-image`, form, {
    headers: form.getHeaders(),
    params,
    timeout: 60000,
    maxBodyLength: 6 * 1024 * 1024,
  });

  return response.data;
}

async function encodePhashBuffer(buffer, mimetype) {
  const baseUrl = getAiServiceUrl();
  if (!baseUrl) return null;

  const form = buildImageForm(buffer, mimetype);
  const response = await axios.post(`${baseUrl}/phash/encode`, form, {
    headers: form.getHeaders(),
    timeout: 60000,
    maxBodyLength: 6 * 1024 * 1024,
  });

  return response.data;
}

async function findPhashDuplicates(encodingMap, maxDistanceThreshold) {
  const baseUrl = getAiServiceUrl();
  if (!baseUrl) return null;

  const response = await axios.post(
    `${baseUrl}/phash/find-duplicates`,
    {
      encoding_map: encodingMap,
      max_distance_threshold: maxDistanceThreshold,
    },
    { timeout: 60000 }
  );

  return response.data;
}

async function createClipEmbedding(buffer, mimetype) {
  const baseUrl = getAiServiceUrl();
  if (!baseUrl) return undefined;

  const form = buildImageForm(buffer, mimetype);
  const response = await axios.post(`${baseUrl}/embed-image`, form, {
    headers: form.getHeaders(),
    timeout: 120000,
    maxBodyLength: 6 * 1024 * 1024,
  });

  return response.data.embedding;
}

async function createClipTextEmbedding(query) {
  const baseUrl = getAiServiceUrl();
  if (!baseUrl) {
    const err = new Error("AI search is not enabled.");
    err.status = 503;
    throw err;
  }

  const response = await axios.post(
    `${baseUrl}/embed-text`,
    { query },
    { timeout: 60000 }
  );
  return response.data.embedding;
}

module.exports = {
  getAiServiceUrl,
  checkAiHealth,
  classifyImageBuffer,
  encodePhashBuffer,
  findPhashDuplicates,
  createClipEmbedding,
  createClipTextEmbedding,
};
