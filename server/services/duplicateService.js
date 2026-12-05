const Photo = require("../models/Photo");
const { findPhashDuplicates } = require("./aiClient");
const {
  PHOTO_CATEGORIES,
  DEFAULT_PHASH_THRESHOLD,
  getUserStorageStats,
} = require("../utils/imageUtils");

function toIdString(value) {
  return value ? String(value) : "";
}

function isIgnoredPair(photoA, photoB) {
  const idA = toIdString(photoA._id);
  const idB = toIdString(photoB._id);
  const ignoredA = (photoA.ignoredDuplicateIds || []).map(toIdString);
  const ignoredB = (photoB.ignoredDuplicateIds || []).map(toIdString);
  return ignoredA.includes(idB) || ignoredB.includes(idA);
}

function buildConnectedComponents(ids, hasEdgeFn) {
  const visited = new Set();
  const components = [];

  for (const startId of ids) {
    if (visited.has(startId)) continue;
    const queue = [startId];
    visited.add(startId);
    const component = [];

    while (queue.length > 0) {
      const current = queue.shift();
      component.push(current);

      for (const candidate of ids) {
        if (!visited.has(candidate) && hasEdgeFn(current, candidate)) {
          visited.add(candidate);
          queue.push(candidate);
        }
      }
    }

    if (component.length >= 2) {
      components.push(component);
    }
  }

  return components;
}

function serializeGroupPhoto(photo, extra = {}) {
  return {
    _id: toIdString(photo._id),
    title: photo.title,
    originalFilename: photo.originalFilename || photo.title,
    imageUrl: photo.imageUrl,
    thumbnailUrl: photo.thumbnailUrl || photo.imageUrl,
    fileSize: photo.fileSize || 0,
    imageWidth: photo.imageWidth || 0,
    imageHeight: photo.imageHeight || 0,
    sha256Hash: photo.sha256Hash || "",
    perceptualHash: photo.perceptualHash || "",
    category: photo.category || "Others",
    confidenceScore: photo.confidenceScore || 0,
    classificationUncertain: Boolean(photo.classificationUncertain),
    categoryOverridden: Boolean(photo.categoryOverridden),
    processingStatus: photo.processingStatus || "pending",
    album: photo.album || "Uncategorized",
    createdAt: photo.createdAt,
    ...extra,
  };
}

async function analyzeUserDuplicates(userId, options = {}) {
  const phashThreshold =
    options.phashThreshold !== undefined && options.phashThreshold !== null
      ? Math.max(0, Math.min(64, Number.parseInt(options.phashThreshold, 10) || 0))
      : DEFAULT_PHASH_THRESHOLD;

  const persist = options.persist !== false;

  const activePhotos = await Photo.find({
    user: userId,
    isDeleted: { $ne: true },
  })
    .select("-embedding")
    .sort({ createdAt: 1 })
    .lean();

  const photoById = new Map(activePhotos.map((p) => [toIdString(p._id), p]));

  // 1. Custom SHA-256 Exact Duplicate Detection
  const shaBuckets = new Map();
  for (const photo of activePhotos) {
    if (!photo.sha256Hash) continue;
    const list = shaBuckets.get(photo.sha256Hash) || [];
    list.push(photo);
    shaBuckets.set(photo.sha256Hash, list);
  }

  const exactGroups = [];
  const exactGroupAssignments = new Map(); // photoId -> groupId

  for (const [sha, bucket] of shaBuckets.entries()) {
    if (bucket.length < 2) continue;
    const bucketIds = bucket.map((p) => toIdString(p._id));
    const components = buildConnectedComponents(bucketIds, (a, b) => {
      if (a === b) return false;
      return !isIgnoredPair(photoById.get(a), photoById.get(b));
    });

    components.forEach((compIds, idx) => {
      const members = compIds
        .map((id) => photoById.get(id))
        .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

      const keepPhoto = members[0];
      const keepId = toIdString(keepPhoto._id);
      const groupId = `exact-${sha.slice(0, 12)}${components.length > 1 ? `-${idx + 1}` : ""}`;

      let reclaimableBytes = 0;
      const serializedMembers = members.map((member) => {
        const id = toIdString(member._id);
        exactGroupAssignments.set(id, groupId);
        const isKeep = id === keepId;
        if (!isKeep) reclaimableBytes += member.fileSize || 0;
        return serializeGroupPhoto(member, {
          detectionType: "exact",
          isSuggestedKeep: isKeep,
          distanceToPrimary: 0,
          similarityToPrimary: 100,
        });
      });

      exactGroups.push({
        groupId,
        type: "exact",
        detectionMethod: "SHA-256",
        sha256Hash: sha,
        suggestedKeepId: keepId,
        count: serializedMembers.length,
        redundantCount: serializedMembers.length - 1,
        reclaimableBytes,
        minDistance: 0,
        maxDistance: 0,
        minSimilarity: 100,
        photos: serializedMembers,
        pairs: [],
      });
    });
  }

  // 2. Official idealo/imagededup PHash Near-Duplicate Detection
  const encodingMap = {};
  for (const photo of activePhotos) {
    if (photo.perceptualHash && photo.perceptualHash.length === 16) {
      encodingMap[toIdString(photo._id)] = photo.perceptualHash;
    }
  }

  let phashAvailable = true;
  let phashError = "";
  let rawPhashMatches = {};

  if (Object.keys(encodingMap).length >= 2) {
    try {
      const phashResponse = await findPhashDuplicates(encodingMap, phashThreshold);
      if (phashResponse && phashResponse.duplicates) {
        rawPhashMatches = phashResponse.duplicates;
      } else {
        phashAvailable = false;
        phashError = "AI service is unavailable for PHash comparison";
      }
    } catch (error) {
      phashAvailable = false;
      phashError = error.message;
    }
  }

  // Build symmetric edge map excluding exact-SHA256 pairs and user-excluded pairs.
  const nearAdj = new Map(); // id -> Map<otherId, { distance, similarity }>
  for (const [sourceId, matches] of Object.entries(rawPhashMatches)) {
    const sourcePhoto = photoById.get(sourceId);
    if (!sourcePhoto) continue;

    for (const match of matches) {
      const targetId = toIdString(match.id);
      if (!targetId || targetId === sourceId) continue;
      const targetPhoto = photoById.get(targetId);
      if (!targetPhoto) continue;

      // Exact SHA-256 duplicates are already handled in Exact groups.
      if (
        sourcePhoto.sha256Hash &&
        targetPhoto.sha256Hash &&
        sourcePhoto.sha256Hash === targetPhoto.sha256Hash
      ) {
        continue;
      }

      if (isIgnoredPair(sourcePhoto, targetPhoto)) continue;

      if (!nearAdj.has(sourceId)) nearAdj.set(sourceId, new Map());
      if (!nearAdj.has(targetId)) nearAdj.set(targetId, new Map());

      const edge = {
        distance: Number(match.distance),
        similarity: Number(match.similarity),
      };
      nearAdj.get(sourceId).set(targetId, edge);
      nearAdj.get(targetId).set(sourceId, edge);
    }
  }

  const nearNodeIds = Array.from(nearAdj.keys());
  const nearComponents = buildConnectedComponents(nearNodeIds, (a, b) =>
    Boolean(nearAdj.get(a)?.has(b))
  );

  const nearGroups = [];
  const nearGroupAssignments = new Map(); // photoId -> groupId

  for (const compIds of nearComponents) {
    const members = compIds
      .map((id) => photoById.get(id))
      .sort((a, b) => {
        const resA = (a.imageWidth || 0) * (a.imageHeight || 0);
        const resB = (b.imageWidth || 0) * (b.imageHeight || 0);
        if (resB !== resA) return resB - resA;
        if ((b.fileSize || 0) !== (a.fileSize || 0)) {
          return (b.fileSize || 0) - (a.fileSize || 0);
        }
        return new Date(a.createdAt) - new Date(b.createdAt);
      });

    const keepPhoto = members[0];
    const keepId = toIdString(keepPhoto._id);
    const stableIds = [...compIds].sort();
    const groupId = `near-${stableIds[0].slice(-8)}-${stableIds.length}`;

    const pairs = [];
    let minDistance = 64;
    let maxDistance = 0;
    let minSimilarity = 100;

    for (let i = 0; i < members.length; i += 1) {
      for (let j = i + 1; j < members.length; j += 1) {
        const idA = toIdString(members[i]._id);
        const idB = toIdString(members[j]._id);
        const edge = nearAdj.get(idA)?.get(idB);
        if (edge) {
          pairs.push({
            aId: idA,
            bId: idB,
            distance: edge.distance,
            similarity: edge.similarity,
          });
          if (edge.distance < minDistance) minDistance = edge.distance;
          if (edge.distance > maxDistance) maxDistance = edge.distance;
          if (edge.similarity < minSimilarity) minSimilarity = edge.similarity;
        }
      }
    }

    let reclaimableBytes = 0;
    const serializedMembers = members.map((member) => {
      const id = toIdString(member._id);
      nearGroupAssignments.set(id, groupId);
      const isKeep = id === keepId;
      if (!isKeep) reclaimableBytes += member.fileSize || 0;

      const edgeToKeep = nearAdj.get(id)?.get(keepId);
      const memberEdges = Array.from(nearAdj.get(id)?.values() || []);
      const bestEdge = memberEdges.sort((a, b) => a.distance - b.distance)[0];

      return serializeGroupPhoto(member, {
        detectionType: "near",
        isSuggestedKeep: isKeep,
        distanceToPrimary: isKeep ? 0 : edgeToKeep?.distance ?? bestEdge?.distance ?? null,
        similarityToPrimary: isKeep ? 100 : edgeToKeep?.similarity ?? bestEdge?.similarity ?? null,
        bestMatchDistance: bestEdge?.distance ?? null,
        bestMatchSimilarity: bestEdge?.similarity ?? null,
      });
    });

    nearGroups.push({
      groupId,
      type: "near",
      detectionMethod: "imagededup PHash",
      suggestedKeepId: keepId,
      count: serializedMembers.length,
      redundantCount: serializedMembers.length - 1,
      reclaimableBytes,
      minDistance: pairs.length ? minDistance : 0,
      maxDistance: pairs.length ? maxDistance : 0,
      minSimilarity: pairs.length ? minSimilarity : 100,
      photos: serializedMembers,
      pairs,
    });
  }

  // Persist duplicateGroupId & duplicateType on active photos
  if (persist && activePhotos.length > 0) {
    const bulkOps = [];
    for (const photo of activePhotos) {
      const id = toIdString(photo._id);
      const exactGroupId = exactGroupAssignments.get(id);
      const nearGroupId = nearGroupAssignments.get(id);

      const nextGroupId = exactGroupId || nearGroupId || null;
      const nextType = exactGroupId ? "exact" : nearGroupId ? "near" : "none";

      if (
        photo.duplicateGroupId !== nextGroupId ||
        photo.duplicateType !== nextType
      ) {
        bulkOps.push({
          updateOne: {
            filter: { _id: photo._id },
            update: {
              $set: {
                duplicateGroupId: nextGroupId,
                duplicateType: nextType,
              },
            },
          },
        });
      }
    }

    if (bulkOps.length > 0) {
      await Photo.bulkWrite(bulkOps);
    }
  }

  // Compute summary stats
  const categoryCounts = {};
  for (const cat of PHOTO_CATEGORIES) {
    categoryCounts[cat] = 0;
  }
  let unprocessedCount = 0;

  for (const photo of activePhotos) {
    const cat = PHOTO_CATEGORIES.includes(photo.category)
      ? photo.category
      : "Others";
    categoryCounts[cat] += 1;
    if (!photo.sha256Hash || !photo.perceptualHash || photo.processingStatus !== "completed") {
      unprocessedCount += 1;
    }
  }

  const exactRedundantCount = exactGroups.reduce((sum, g) => sum + g.redundantCount, 0);
  const nearRedundantCount = nearGroups.reduce((sum, g) => sum + g.redundantCount, 0);
  const exactInvolvedCount = exactGroupAssignments.size;
  const nearInvolvedCount = nearGroupAssignments.size;
  const totalUploaded = activePhotos.length;
  const uniqueCount = Math.max(0, totalUploaded - exactRedundantCount);

  const storage = await getUserStorageStats(userId);

  return {
    phashThreshold,
    phashAvailable,
    phashError,
    stats: {
      totalUploaded,
      uniqueCount,
      exactDuplicateCount: exactRedundantCount,
      exactInvolvedCount,
      exactGroupCount: exactGroups.length,
      nearDuplicateCount: nearRedundantCount,
      nearInvolvedCount,
      nearGroupCount: nearGroups.length,
      unprocessedCount,
      categoryCounts,
      storage,
    },
    groups: [...exactGroups, ...nearGroups],
  };
}

function validateSafeDuplicateDeletion(groups, photoIdsToDelete) {
  const deleteSet = new Set(photoIdsToDelete.map(toIdString));
  const violations = [];

  for (const group of groups) {
    const groupPhotoIds = group.photos.map((p) => toIdString(p._id));
    const targetedInGroup = groupPhotoIds.filter((id) => deleteSet.has(id));
    if (targetedInGroup.length > 0 && targetedInGroup.length >= groupPhotoIds.length) {
      violations.push({
        groupId: group.groupId,
        type: group.type,
        message: `Cannot delete all ${groupPhotoIds.length} images in ${group.type} duplicate group ${group.groupId}. At least one image must be retained.`,
      });
    }
  }

  return violations;
}

module.exports = {
  analyzeUserDuplicates,
  validateSafeDuplicateDeletion,
};
