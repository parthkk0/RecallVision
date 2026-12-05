import { useCallback, useEffect, useState } from "react";
import { RotateCcw, Trash2 } from "lucide-react";

import api from "../services/api";

const formatBytes = (bytes = 0) => {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

export default function TrashBin({ onChanged }) {
  const [photos, setPhotos] = useState([]);
  const [busy, setBusy] = useState(true);
  const [workingId, setWorkingId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadTrash = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      const { data } = await api.get("/photos/trash");
      setPhotos(data.photos || []);
    } catch (err) {
      setError(err.response?.data?.message || "Could not load Trash.");
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    loadTrash();
  }, [loadTrash]);

  const restorePhoto = async (photo) => {
    setWorkingId(photo._id);
    setError("");
    setNotice("");
    try {
      await api.post(`/photos/${photo._id}/restore`);
      setNotice(`Restored "${photo.originalFilename || photo.title}" to gallery.`);
      await loadTrash();
      onChanged?.();
    } catch (err) {
      setError(err.response?.data?.message || "Could not restore photo.");
    } finally {
      setWorkingId("");
    }
  };

  const deleteForever = async (photo) => {
    const ok = window.confirm(
      `Permanently delete "${photo.originalFilename || photo.title}"? This frees ${formatBytes(
        photo.fileSize
      )} and cannot be undone.`
    );
    if (!ok) return;

    setWorkingId(photo._id);
    setError("");
    setNotice("");
    try {
      await api.delete(`/photos/${photo._id}`);
      setNotice("Image permanently deleted.");
      await loadTrash();
      onChanged?.();
    } catch (err) {
      setError(err.response?.data?.message || "Permanent deletion failed.");
    } finally {
      setWorkingId("");
    }
  };

  const emptyTrash = async () => {
    if (!photos.length) return;
    const ok = window.confirm(
      `Permanently delete all ${photos.length} image(s) in Trash? This cannot be undone.`
    );
    if (!ok) return;

    setWorkingId("all");
    setError("");
    setNotice("");
    try {
      const { data } = await api.delete("/photos/trash/empty", {
        params: { confirm: "true" },
      });
      setNotice(data.message || "Trash emptied.");
      await loadTrash();
      onChanged?.();
    } catch (err) {
      setError(err.response?.data?.message || "Failed to empty Trash.");
    } finally {
      setWorkingId("");
    }
  };

  return (
    <div className="space-y-5">
      <section className="rv-card flex flex-wrap items-center justify-between gap-4 rounded-2xl p-5">
        <div>
          <h2 className="rv-heading text-xl font-bold">Recycle Bin / Trash</h2>
          <p className="mt-1 text-sm rv-muted">
            Trashed photos can be restored to your gallery or permanently deleted to reclaim storage quota.
          </p>
        </div>

        {photos.length > 0 && (
          <button
            type="button"
            disabled={workingId === "all"}
            onClick={emptyTrash}
            className="inline-flex items-center gap-2 rounded-xl bg-red-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-red-600"
          >
            <Trash2 size={15} />
            Empty Trash ({photos.length})
          </button>
        )}
      </section>

      {error && (
        <p role="alert" className="rounded-xl bg-red-500/10 p-3 text-sm text-red-400">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="rounded-xl bg-emerald-500/10 p-3 text-sm text-emerald-400">
          {notice}
        </p>
      )}

      {busy ? (
        <div className="h-40 animate-pulse rounded-2xl bg-[var(--bg-card)]" />
      ) : photos.length === 0 ? (
        <div className="rv-panel rounded-3xl border border-dashed rv-border px-6 py-14 text-center">
          <Trash2 size={32} className="mx-auto mb-3 rv-subtle" />
          <h3 className="rv-heading text-lg font-semibold">Trash is empty</h3>
          <p className="mt-1 text-sm rv-muted">
            Deleted images moved to Trash will appear here before permanent removal.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {photos.map((photo) => (
            <article
              key={photo._id}
              className="rv-card overflow-hidden rounded-2xl"
            >
              <div className="aspect-[4/3] bg-[var(--bg-hover)]">
                <img
                  src={photo.thumbnailUrl || photo.imageUrl}
                  alt={photo.title}
                  className="h-full w-full object-cover opacity-80"
                />
              </div>
              <div className="p-4">
                <p className="truncate font-semibold text-[var(--text-primary)]">
                  {photo.originalFilename || photo.title}
                </p>
                <p className="mt-1 text-xs rv-muted">
                  {formatBytes(photo.fileSize)} · {photo.category || "Others"}
                </p>
                <p className="mt-0.5 text-[11px] rv-subtle">
                  Trashed:{" "}
                  {photo.deletedAt
                    ? new Date(photo.deletedAt).toLocaleString()
                    : "Recently"}
                </p>

                <div className="mt-3 flex gap-2">
                  <button
                    type="button"
                    disabled={workingId === photo._id}
                    onClick={() => restorePhoto(photo)}
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-emerald-500/40 px-3 py-2 text-xs font-medium text-emerald-400 hover:bg-emerald-500/10"
                  >
                    <RotateCcw size={13} />
                    Restore
                  </button>
                  <button
                    type="button"
                    disabled={workingId === photo._id}
                    onClick={() => deleteForever(photo)}
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-red-500/40 px-3 py-2 text-xs font-medium text-red-400 hover:bg-red-500/10"
                  >
                    <Trash2 size={13} />
                    Delete Forever
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
