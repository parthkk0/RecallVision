import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Columns2,
  Eye,
  EyeOff,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";

import api from "../services/api";

const formatBytes = (bytes = 0) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

const formatDate = (iso) =>
  iso ? new Date(iso).toLocaleString() : "Date unavailable";

function hammingHexDistance(h1, h2) {
  if (!h1 || !h2 || h1.length !== h2.length) return null;
  let dist = 0;
  for (let i = 0; i < h1.length; i += 1) {
    const xor = parseInt(h1[i], 16) ^ parseInt(h2[i], 16);
    dist += xor.toString(2).split("1").length - 1;
  }
  return dist;
}

export default function DuplicateManager({ onLibraryChanged }) {
  const [threshold, setThreshold] = useState(8);
  const [filterType, setFilterType] = useState("all");
  const [groups, setGroups] = useState([]);
  const [stats, setStats] = useState(null);
  const [phashAvailable, setPhashAvailable] = useState(true);
  const [phashError, setPhashError] = useState("");
  const [busy, setBusy] = useState(true);
  const [processingPending, setProcessingPending] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  // Per-group retained photo ID & selected photo IDs to delete
  const [retainedByGroup, setRetainedByGroup] = useState({});
  const [selectedIds, setSelectedIds] = useState(new Set());

  // Modals: preview, side-by-side comparison, delete confirmation
  const [previewPhoto, setPreviewPhoto] = useState(null);
  const [compareState, setCompareState] = useState(null); // { group, left, right }
  const [confirmModalOpen, setConfirmModalOpen] = useState(false);

  const loadDuplicates = useCallback(
    async (customThreshold = threshold) => {
      setBusy(true);
      setError("");
      try {
        const { data } = await api.get("/photos/duplicates", {
          params: { threshold: customThreshold },
        });
        const nextGroups = data.groups || [];
        setGroups(nextGroups);
        setStats(data.stats || null);
        setPhashAvailable(data.phashAvailable !== false);
        setPhashError(data.phashError || "");

        // Initialize retained photo per group
        const nextRetained = {};
        for (const group of nextGroups) {
          nextRetained[group.groupId] =
            group.suggestedKeepId || group.photos[0]?._id;
        }
        setRetainedByGroup(nextRetained);
        setSelectedIds(new Set());
      } catch (err) {
        setError(
          err.response?.data?.message || "Failed to scan for duplicate images."
        );
      } finally {
        setBusy(false);
      }
    },
    [threshold]
  );

  useEffect(() => {
    loadDuplicates(threshold);
  }, [loadDuplicates, threshold]);

  const filteredGroups = useMemo(() => {
    if (filterType === "all") return groups;
    return groups.filter((g) => g.type === filterType);
  }, [groups, filterType]);

  const allPhotosMap = useMemo(() => {
    const map = new Map();
    for (const g of groups) {
      for (const p of g.photos) {
        map.set(p._id, p);
      }
    }
    return map;
  }, [groups]);

  // Check if selecting `photoId` would violate "preserve at least 1 in every group"
  const wouldLeaveGroupEmpty = (photoId, candidateSet) => {
    for (const group of groups) {
      const ids = group.photos.map((p) => p._id);
      if (!ids.includes(photoId)) continue;
      const selectedInGroup = ids.filter((id) => candidateSet.has(id));
      if (selectedInGroup.length >= ids.length) {
        return true;
      }
    }
    return false;
  };

  const toggleSelect = (group, photoId) => {
    setError("");
    const retainedId = retainedByGroup[group.groupId];
    if (photoId === retainedId && !selectedIds.has(photoId)) {
      setError("Change the retained photo first before selecting this copy for deletion.");
      return;
    }

    const next = new Set(selectedIds);
    if (next.has(photoId)) {
      next.delete(photoId);
      setSelectedIds(next);
      return;
    }

    next.add(photoId);
    if (wouldLeaveGroupEmpty(photoId, next)) {
      setError("At least one image must be preserved in every duplicate group.");
      return;
    }
    setSelectedIds(next);
  };

  const chooseRetain = (group, photoId) => {
    setError("");
    setRetainedByGroup((prev) => ({
      ...prev,
      [group.groupId]: photoId,
    }));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.delete(photoId);
      return next;
    });
  };

  const selectRedundantExactInGroup = (group) => {
    setError("");
    const keepId = retainedByGroup[group.groupId] || group.suggestedKeepId;
    const next = new Set(selectedIds);
    for (const photo of group.photos) {
      if (photo._id === keepId) {
        next.delete(photo._id);
      } else {
        next.add(photo._id);
        if (wouldLeaveGroupEmpty(photo._id, next)) {
          next.delete(photo._id);
        }
      }
    }
    setSelectedIds(next);
  };

  const selectAllExactRedundant = () => {
    setError("");
    const next = new Set(selectedIds);
    for (const group of groups) {
      if (group.type !== "exact") continue;
      const keepId = retainedByGroup[group.groupId] || group.suggestedKeepId;
      for (const photo of group.photos) {
        if (photo._id !== keepId) {
          next.add(photo._id);
          if (wouldLeaveGroupEmpty(photo._id, next)) {
            next.delete(photo._id);
          }
        }
      }
    }
    setSelectedIds(next);
  };

  const excludeFromGroup = async (group, photo) => {
    setError("");
    setNotice("");
    try {
      const peerIds = group.photos
        .map((p) => p._id)
        .filter((id) => id !== photo._id);

      const { data } = await api.post(`/photos/${photo._id}/exclude-duplicate`, {
        peerIds,
        phashThreshold: threshold,
      });

      setGroups(data.groups || []);
      setStats(data.stats || null);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(photo._id);
        return next;
      });
      setNotice(`Excluded "${photo.originalFilename || photo.title}" from duplicate group.`);
      onLibraryChanged?.();
    } catch (err) {
      setError(
        err.response?.data?.message || "Could not exclude image from duplicate group."
      );
    }
  };

  const excludeComparePair = async (group, left, right) => {
    setError("");
    setNotice("");
    try {
      const { data } = await api.post(`/photos/${right._id}/exclude-duplicate`, {
        peerIds: [left._id],
        phashThreshold: threshold,
      });
      setGroups(data.groups || []);
      setStats(data.stats || null);
      setCompareState(null);
      setNotice("Marked pair as not duplicates and excluded from matching.");
      onLibraryChanged?.();
    } catch (err) {
      setError(err.response?.data?.message || "Could not exclude pair.");
    }
  };

  const runPendingProcessing = async () => {
    setProcessingPending(true);
    setError("");
    setNotice("");
    try {
      const { data } = await api.post("/photos/process-pending");
      setGroups(data.groups || []);
      setStats(data.stats || null);
      setNotice(
        `Processed ${data.processed || 0} pending image(s) for AI classification and PHash.`
      );
      onLibraryChanged?.();
    } catch (err) {
      setError(
        err.response?.data?.message || "Could not process pending images."
      );
    } finally {
      setProcessingPending(false);
    }
  };

  const executeSafeDelete = async (mode) => {
    const ids = Array.from(selectedIds);
    if (!ids.length) return;
    setDeleting(true);
    setError("");
    setNotice("");

    try {
      const { data } = await api.post("/photos/duplicates/delete", {
        photoIds: ids,
        mode,
        confirm: true,
        phashThreshold: threshold,
      });

      setGroups(data.groups || []);
      setStats(data.stats || null);
      setSelectedIds(new Set());
      setConfirmModalOpen(false);
      setNotice(data.message || "Selected duplicates processed.");
      onLibraryChanged?.();
    } catch (err) {
      setError(
        err.response?.data?.message || "Safe deletion failed."
      );
      setConfirmModalOpen(false);
    } finally {
      setDeleting(false);
    }
  };

  const openComparison = (group, targetPhoto) => {
    const keepId = retainedByGroup[group.groupId] || group.suggestedKeepId;
    let left = group.photos.find((p) => p._id === keepId) || group.photos[0];
    let right = targetPhoto;
    if (left._id === right._id) {
      right = group.photos.find((p) => p._id !== left._id) || group.photos[0];
    }
    setCompareState({ group, left, right });
  };

  const selectedList = Array.from(selectedIds)
    .map((id) => allPhotosMap.get(id))
    .filter(Boolean);

  const selectedBytes = selectedList.reduce(
    (sum, item) => sum + (item.fileSize || 0),
    0
  );

  const exactGroupCount = groups.filter((g) => g.type === "exact").length;

  return (
    <div className="space-y-6">
      {/* Top control bar */}
      <section className="rv-card rounded-2xl p-5">
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
          <div>
            <h2 className="rv-heading text-xl font-bold">
              Duplicate Management Center
            </h2>
            <p className="mt-1 text-sm rv-muted">
              Exact duplicates use SHA-256 content hashes. Near-duplicates use{" "}
              <code className="rounded bg-[var(--bg-hover)] px-1.5 py-0.5 text-xs">
                idealo/imagededup
              </code>{" "}
              PHash. Always inspect before deleting.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {/* PHash threshold */}
            <label className="flex items-center gap-3 rounded-xl border rv-border bg-[var(--bg-input)] px-3 py-2 text-xs">
              <span className="font-medium text-[var(--text-secondary)]">
                PHash max distance: <strong>{threshold}</strong>
              </span>
              <input
                type="range"
                min={0}
                max={16}
                step={1}
                value={threshold}
                onChange={(e) => setThreshold(Number(e.target.value))}
                aria-label="PHash distance threshold"
                className="w-24 accent-indigo-400"
              />
            </label>

            <button
              type="button"
              onClick={() => loadDuplicates(threshold)}
              disabled={busy}
              className="inline-flex items-center gap-2 rounded-xl border rv-border px-3.5 py-2 text-sm font-medium rv-muted transition hover:bg-[var(--bg-hover)]"
            >
              <RefreshCw size={15} className={busy ? "animate-spin" : ""} />
              Rescan
            </button>

            {stats?.unprocessedCount > 0 && (
              <button
                type="button"
                onClick={runPendingProcessing}
                disabled={processingPending}
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-500/15 px-3.5 py-2 text-sm font-medium text-indigo-400 transition hover:bg-indigo-500/25"
              >
                {processingPending ? (
                  <LoaderCircle size={15} className="animate-spin" />
                ) : (
                  <Sparkles size={15} />
                )}
                Analyze {stats.unprocessedCount} pending
              </button>
            )}
          </div>
        </div>

        {/* Filter tabs and bulk action */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] pt-4">
          <div className="flex flex-wrap gap-2">
            {[
              ["all", `All groups (${groups.length})`],
              ["exact", `Exact SHA-256 (${exactGroupCount})`],
              ["near", `Near PHash (${groups.length - exactGroupCount})`],
            ].map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilterType(key)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  filterType === key
                    ? "bg-indigo-500 text-white"
                    : "border rv-border rv-muted hover:bg-[var(--bg-hover)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {exactGroupCount > 0 && (
              <button
                type="button"
                onClick={selectAllExactRedundant}
                className="rounded-xl border rv-border px-3 py-2 text-xs font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)]"
              >
                Select all redundant exact copies
              </button>
            )}

            {selectedList.length > 0 && (
              <button
                type="button"
                onClick={() => setConfirmModalOpen(true)}
                className="inline-flex items-center gap-2 rounded-xl bg-red-500 px-4 py-2 text-xs font-semibold text-white transition hover:bg-red-600"
              >
                <Trash2 size={14} />
                Delete selected ({selectedList.length} · {formatBytes(selectedBytes)})
              </button>
            )}
          </div>
        </div>
      </section>

      {!phashAvailable && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-300">
          <AlertTriangle size={18} className="mt-0.5 shrink-0" />
          <div>
            <p className="font-semibold">Near-duplicate PHash engine offline</p>
            <p className="text-xs opacity-90">
              Start the Python AI service to scan near-duplicates with imagededup PHash.
              Exact SHA-256 duplicate detection remains active.{" "}
              {phashError ? `(${phashError})` : ""}
            </p>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-400">
          {error}
        </p>
      )}

      {notice && (
        <p role="status" className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-400">
          {notice}
        </p>
      )}

      {/* Groups list */}
      {busy ? (
        <div className="grid gap-4">
          {Array.from({ length: 2 }).map((_, i) => (
            <div
              key={i}
              className="h-48 animate-pulse rounded-2xl bg-[var(--bg-card)]"
            />
          ))}
        </div>
      ) : filteredGroups.length === 0 ? (
        <div className="rv-panel rounded-3xl border border-dashed rv-border px-6 py-14 text-center">
          <CheckCircle2 size={34} className="mx-auto mb-3 text-emerald-400" />
          <h3 className="rv-heading text-lg font-semibold">
            No duplicate groups detected
          </h3>
          <p className="mt-1 text-sm rv-muted">
            Your library has no matching duplicates at the current threshold (PHash distance ≤ {threshold}).
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {filteredGroups.map((group) => {
            const retainedId =
              retainedByGroup[group.groupId] || group.suggestedKeepId;
            const selectedInGroup = group.photos.filter((p) =>
              selectedIds.has(p._id)
            );

            return (
              <section
                key={group.groupId}
                className="rv-card overflow-hidden rounded-2xl p-5"
              >
                {/* Group header */}
                <div className="mb-4 flex flex-col justify-between gap-3 border-b border-[var(--border-subtle)] pb-4 sm:flex-row sm:items-center">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span
                      className={`rounded-full px-3 py-1 text-xs font-semibold ${
                        group.type === "exact"
                          ? "bg-rose-500/15 text-rose-400"
                          : "bg-amber-500/15 text-amber-400"
                      }`}
                    >
                      {group.type === "exact"
                        ? "Exact Duplicate · SHA-256"
                        : "Near Duplicate · imagededup PHash"}
                    </span>

                    <span className="text-sm font-semibold text-[var(--text-primary)]">
                      {group.count} images
                    </span>

                    <span className="text-xs rv-muted">
                      Potential savings: {formatBytes(group.reclaimableBytes)}
                    </span>

                    {group.type === "near" && (
                      <span className="rounded-md bg-[var(--bg-hover)] px-2 py-0.5 text-xs rv-muted">
                        Hamming dist {group.minDistance}–{group.maxDistance} · ≥{" "}
                        {group.minSimilarity}% match
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {group.type === "exact" && (
                      <button
                        type="button"
                        onClick={() => selectRedundantExactInGroup(group)}
                        className="rounded-lg border rv-border px-3 py-1.5 text-xs font-medium rv-muted transition hover:bg-[var(--bg-hover)]"
                      >
                        Select redundant copies
                      </button>
                    )}

                    {group.photos.length >= 2 && (
                      <button
                        type="button"
                        onClick={() => {
                          const second =
                            group.photos.find((p) => p._id !== retainedId) ||
                            group.photos[1];
                          openComparison(group, second);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-400/30 bg-indigo-500/10 px-3 py-1.5 text-xs font-medium text-indigo-400 transition hover:bg-indigo-500/20"
                      >
                        <Columns2 size={14} />
                        Compare side by side
                      </button>
                    )}
                  </div>
                </div>

                {group.type === "near" && (
                  <p className="mb-4 text-xs text-amber-400/90">
                    PHash results are potential visual duplicates (e.g., resized or recompressed copies). Inspect images side by side before confirming deletion.
                  </p>
                )}

                {/* Photos grid */}
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                  {group.photos.map((photo) => {
                    const isRetained = photo._id === retainedId;
                    const isSelected = selectedIds.has(photo._id);
                    const isLastUnselected =
                      !isSelected &&
                      selectedInGroup.length >= group.photos.length - 1;

                    return (
                      <article
                        key={photo._id}
                        className={`flex flex-col overflow-hidden rounded-xl border transition ${
                          isRetained
                            ? "border-emerald-500/50 bg-emerald-500/5"
                            : isSelected
                              ? "border-red-500/60 bg-red-500/5"
                              : "border-[var(--border-color)] bg-[var(--bg-input)]"
                        }`}
                      >
                        <div className="relative aspect-[4/3] bg-[var(--bg-hover)]">
                          <img
                            src={photo.thumbnailUrl || photo.imageUrl}
                            alt={photo.title}
                            className="h-full w-full object-cover"
                            loading="lazy"
                          />

                          {/* Select checkbox */}
                          <label
                            className={`absolute left-2.5 top-2.5 flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold backdrop-blur ${
                              isRetained
                                ? "bg-emerald-600/90 text-white"
                                : "cursor-pointer bg-black/70 text-white"
                            }`}
                          >
                            {isRetained ? (
                              <>
                                <ShieldCheck size={13} />
                                Keep
                              </>
                            ) : (
                              <>
                                <input
                                  type="checkbox"
                                  checked={isSelected}
                                  disabled={isLastUnselected}
                                  onChange={() => toggleSelect(group, photo._id)}
                                  className="accent-red-500"
                                />
                                Delete
                              </>
                            )}
                          </label>

                          {/* Preview button */}
                          <button
                            type="button"
                            onClick={() => setPreviewPhoto(photo)}
                            aria-label={`Preview ${photo.title}`}
                            className="absolute right-2.5 top-2.5 rounded-lg bg-black/70 p-1.5 text-white backdrop-blur hover:bg-black/90"
                          >
                            <Eye size={15} />
                          </button>
                        </div>

                        <div className="flex flex-1 flex-col justify-between p-3.5">
                          <div className="space-y-1.5 text-xs">
                            <p className="truncate text-sm font-semibold text-[var(--text-primary)]">
                              {photo.originalFilename || photo.title}
                            </p>

                            <div className="flex flex-wrap gap-1.5 text-[11px] rv-muted">
                              <span>{formatBytes(photo.fileSize)}</span>
                              <span>·</span>
                              <span>
                                {photo.imageWidth || "?"} × {photo.imageHeight || "?"}
                              </span>
                              <span>·</span>
                              <span>{photo.category}</span>
                            </div>

                            <p className="text-[11px] rv-subtle">
                              Uploaded: {formatDate(photo.createdAt)}
                            </p>

                            <div className="rounded-lg bg-[var(--bg-card)] p-2 font-mono text-[10px] rv-muted">
                              <div className="truncate">
                                SHA-256: {photo.sha256Hash?.slice(0, 16) || "—"}…
                              </div>
                              <div className="truncate">
                                PHash: {photo.perceptualHash || "—"}
                                {group.type === "near" &&
                                  photo.distanceToPrimary !== null &&
                                  !isRetained && (
                                    <span className="ml-1.5 text-amber-400">
                                      (dist {photo.distanceToPrimary} ·{" "}
                                      {photo.similarityToPrimary}%)
                                    </span>
                                  )}
                              </div>
                            </div>
                          </div>

                          <div className="mt-3 flex flex-wrap gap-1.5 pt-2">
                            {!isRetained && (
                              <button
                                type="button"
                                onClick={() => chooseRetain(group, photo._id)}
                                className="rounded-lg border border-emerald-500/40 px-2.5 py-1 text-xs font-medium text-emerald-400 hover:bg-emerald-500/10"
                              >
                                Set as Keep
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => openComparison(group, photo)}
                              className="inline-flex items-center gap-1 rounded-lg border rv-border px-2.5 py-1 text-xs rv-muted hover:bg-[var(--bg-hover)]"
                            >
                              <Columns2 size={12} />
                              Compare
                            </button>

                            <button
                              type="button"
                              onClick={() => excludeFromGroup(group, photo)}
                              className="inline-flex items-center gap-1 rounded-lg border rv-border px-2.5 py-1 text-xs rv-muted hover:bg-[var(--bg-hover)]"
                            >
                              <EyeOff size={12} />
                              Exclude
                            </button>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {/* Preview Modal */}
      {previewPhoto && (
        <div
          className="rv-modal-backdrop fixed inset-0 z-50 grid place-items-center p-4 backdrop-blur-sm"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setPreviewPhoto(null);
          }}
        >
          <div className="rv-modal max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-2xl p-5">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h3 className="font-semibold text-[var(--text-primary)]">
                  {previewPhoto.originalFilename || previewPhoto.title}
                </h3>
                <p className="text-xs rv-muted">
                  {previewPhoto.imageWidth} × {previewPhoto.imageHeight} ·{" "}
                  {formatBytes(previewPhoto.fileSize)} · {previewPhoto.category}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewPhoto(null)}
                className="rounded-lg p-2 rv-muted hover:bg-[var(--bg-hover)]"
              >
                <X size={18} />
              </button>
            </div>
            <img
              src={previewPhoto.imageUrl}
              alt={previewPhoto.title}
              className="max-h-[72vh] w-full rounded-xl bg-black/40 object-contain"
            />
          </div>
        </div>
      )}

      {/* Side-by-Side Comparison Modal */}
      {compareState && (
        <div
          className="rv-modal-backdrop fixed inset-0 z-50 grid place-items-center overflow-y-auto p-4 backdrop-blur-sm"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setCompareState(null);
          }}
        >
          <div className="rv-modal my-auto max-h-[94vh] w-full max-w-5xl overflow-y-auto rounded-2xl p-5 sm:p-6">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-semibold text-[var(--text-primary)]">
                  Side-by-Side Duplicate Comparison
                </h3>
                <p className="text-xs rv-muted">
                  {compareState.group.type === "exact"
                    ? "Exact SHA-256 content match (100% identical bytes)"
                    : (() => {
                        const dist = hammingHexDistance(
                          compareState.left.perceptualHash,
                          compareState.right.perceptualHash
                        );
                        if (dist === null) return "Near-duplicate comparison";
                        const sim = ((1 - dist / 64) * 100).toFixed(2);
                        return `imagededup PHash Hamming distance: ${dist} / 64 (${sim}% visual similarity)`;
                      })()}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCompareState(null)}
                className="rounded-lg p-2 rv-muted hover:bg-[var(--bg-hover)]"
              >
                <X size={20} />
              </button>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              {[
                { label: "Left (Retained / Primary)", item: compareState.left },
                { label: "Right (Candidate)", item: compareState.right },
              ].map(({ label, item }) => (
                <div
                  key={item._id + label}
                  className="rounded-xl border rv-border bg-[var(--bg-input)] p-3"
                >
                  <p className="mb-2 text-xs font-semibold text-indigo-400">
                    {label}
                  </p>
                  <div className="aspect-[4/3] overflow-hidden rounded-lg bg-black/30">
                    <img
                      src={item.imageUrl}
                      alt={item.title}
                      className="h-full w-full object-contain"
                    />
                  </div>
                  <div className="mt-3 space-y-1 text-xs">
                    <p className="truncate font-semibold text-[var(--text-primary)]">
                      {item.originalFilename || item.title}
                    </p>
                    <p className="rv-muted">
                      Size: {formatBytes(item.fileSize)} · Dimensions:{" "}
                      {item.imageWidth || "?"} × {item.imageHeight || "?"}
                    </p>
                    <p className="rv-muted">
                      Category: {item.category} (
                      {Math.round((item.confidenceScore || 0) * 100)}%)
                    </p>
                    <p className="rv-subtle">
                      Uploaded: {formatDate(item.createdAt)}
                    </p>
                    <p className="truncate font-mono text-[10px] rv-subtle">
                      SHA-256: {item.sha256Hash}
                    </p>
                    <p className="font-mono text-[10px] rv-subtle">
                      PHash: {item.perceptualHash || "—"}
                    </p>
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() =>
                  excludeComparePair(
                    compareState.group,
                    compareState.left,
                    compareState.right
                  )
                }
                className="rounded-xl border rv-border px-4 py-2 text-xs font-medium rv-muted hover:bg-[var(--bg-hover)]"
              >
                Not duplicates — Exclude pair
              </button>

              <button
                type="button"
                onClick={() => {
                  chooseRetain(compareState.group, compareState.left._id);
                  const next = new Set(selectedIds);
                  next.add(compareState.right._id);
                  if (!wouldLeaveGroupEmpty(compareState.right._id, next)) {
                    setSelectedIds(next);
                  }
                  setCompareState(null);
                }}
                className="rounded-xl bg-indigo-500 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-600"
              >
                Keep Left & Select Right for Deletion
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Explicit Safe Deletion Confirmation Modal */}
      {confirmModalOpen && (
        <div
          className="rv-modal-backdrop fixed inset-0 z-50 grid place-items-center p-4 backdrop-blur-sm"
          onMouseDown={(e) => {
            if (!deleting && e.target === e.currentTarget) {
              setConfirmModalOpen(false);
            }
          }}
        >
          <div className="rv-modal w-full max-w-lg rounded-2xl p-6">
            <div className="mb-4 flex items-center gap-3">
              <div className="rounded-xl bg-red-500/15 p-2.5 text-red-400">
                <AlertTriangle size={22} />
              </div>
              <div>
                <h3 className="text-lg font-semibold text-[var(--text-primary)]">
                  Confirm Duplicate Deletion
                </h3>
                <p className="text-xs rv-muted">
                  {selectedList.length} image(s) selected ·{" "}
                  {formatBytes(selectedBytes)} will be affected. At least one copy
                  in every group is preserved.
                </p>
              </div>
            </div>

            <div className="max-h-52 space-y-2 overflow-y-auto rounded-xl border rv-border bg-[var(--bg-input)] p-3">
              {selectedList.map((item) => (
                <div key={item._id} className="flex items-center gap-3 text-xs">
                  <img
                    src={item.thumbnailUrl || item.imageUrl}
                    alt={item.title}
                    className="h-10 w-10 rounded-lg object-cover"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-[var(--text-primary)]">
                      {item.originalFilename || item.title}
                    </p>
                    <p className="rv-muted">
                      {formatBytes(item.fileSize)} · {item.detectionType} duplicate
                    </p>
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmModalOpen(false)}
                className="rounded-xl border rv-border px-4 py-2.5 text-sm rv-muted hover:bg-[var(--bg-hover)]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => executeSafeDelete("trash")}
                className="rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-amber-400"
              >
                {deleting ? "Processing..." : "Move to Trash"}
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => executeSafeDelete("permanent")}
                className="rounded-xl bg-red-500 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-600"
              >
                {deleting ? "Deleting..." : "Delete Permanently"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
