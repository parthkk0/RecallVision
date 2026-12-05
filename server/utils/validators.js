function normalizeTags(value) {
  let parsed = value;

  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value || "[]");
    } catch {
      throw new Error("Tags must be a valid JSON array");
    }
  }

  if (!Array.isArray(parsed) || parsed.length > 20) {
    throw new Error("Provide up to 20 tags");
  }

  const tags = parsed.map((tag) => {
    if (typeof tag !== "string") throw new Error("Each tag must be text");
    const clean = tag.trim().toLowerCase();
    if (clean.length > 40) throw new Error("Each tag must be 40 characters or less");
    return clean;
  }).filter(Boolean);

  return [...new Set(tags)];
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

module.exports = { normalizeTags, escapeRegex };
