import { useEffect, useState } from "react";
import {
  CalendarDays,
  MoreHorizontal,
  Pencil,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";

import api from "../services/api";

const CATEGORIES = [
  "Bikes / Motorcycles",
  "Cars",
  "Phones",
  "Bags",
  "Others",
];

const formatBytes = (bytes = 0) => {
  if (!bytes) return "";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

export default function PhotoCard({ photo, onChanged }) {
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [menu, setMenu] = useState(false);
  const [title, setTitle] = useState(photo.title || "");
  const [album, setAlbum] = useState(photo.album || "Uncategorized");
  const [category, setCategory] = useState(photo.category || "Others");
  const [tags, setTags] = useState(
    Array.isArray(photo.tags) ? photo.tags.join(", ") : ""
  );
  const [busy, setBusy] = useState(false);

  // Keep form values synchronized if the photo changes.
  useEffect(() => {
    setTitle(photo.title || "");
    setAlbum(photo.album || "Uncategorized");
    setCategory(photo.category || "Others");
    setTags(Array.isArray(photo.tags) ? photo.tags.join(", ") : "");
  }, [photo]);

  const remove = async (mode) => {
    setBusy(true);
    try {
      await api.delete(`/photos/${photo._id}`, {
        params: { mode },
      });
      setMenu(false);
      setConfirmDelete(false);
      onChanged?.();
    } catch (error) {
      window.alert(
        error.response?.data?.message || "Could not delete photo."
      );
    } finally {
      setBusy(false);
    }
  };

  const save = async (event) => {
    event.preventDefault();
    if (!title.trim()) return;

    setBusy(true);
    try {
      const payload = {
        title: title.trim(),
        album: album.trim() || "Uncategorized",
        tags: tags
          .split(",")
          .map((tag) => tag.trim())
          .filter(Boolean),
      };

      if (category !== (photo.category || "Others")) {
        payload.category = category;
      }

      await api.patch(`/photos/${photo._id}`, payload);
      setEditing(false);
      onChanged?.();
    } catch (error) {
      window.alert(
        error.response?.data?.message || "Could not update photo."
      );
    } finally {
      setBusy(false);
    }
  };

  const closeEditor = () => {
    if (busy) return;
    setEditing(false);
    setTitle(photo.title || "");
    setAlbum(photo.album || "Uncategorized");
    setCategory(photo.category || "Others");
    setTags(Array.isArray(photo.tags) ? photo.tags.join(", ") : "");
  };

  const confidencePct = Math.round((photo.confidenceScore || 0) * 100);

  return (
    <>
      {/* PHOTO CARD */}
      <article className="group overflow-hidden rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] text-[var(--text-primary)] transition hover:-translate-y-1 hover:shadow-xl">
        {/* Image */}
        <div className="relative aspect-[4/3] overflow-hidden bg-[var(--bg-hover)]">
          <img
            src={photo.thumbnailUrl || photo.imageUrl}
            alt={photo.title || "Photograph"}
            loading="lazy"
            className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
          />

          {/* Duplicate badge */}
          {photo.duplicateType && photo.duplicateType !== "none" && (
            <span
              className={`absolute left-3 top-3 rounded-full px-2.5 py-1 text-[11px] font-semibold backdrop-blur ${
                photo.duplicateType === "exact"
                  ? "bg-rose-600/85 text-white"
                  : "bg-amber-500/90 text-slate-950"
              }`}
            >
              {photo.duplicateType === "exact" ? "Exact Dup" : "Near Dup"}
            </span>
          )}

          {/* Options menu */}
          <div className="absolute right-3 top-3">
            <button
              type="button"
              onClick={() => setMenu((current) => !current)}
              aria-label="Photo options"
              aria-expanded={menu}
              className="rounded-full bg-black/65 p-2 text-white backdrop-blur transition hover:bg-black/85"
            >
              <MoreHorizontal size={18} />
            </button>

            {menu && (
              <div className="absolute right-0 z-20 mt-2 w-44 overflow-hidden rounded-xl border border-[var(--border-color)] bg-[var(--bg-modal)] p-1 text-[var(--text-primary)] shadow-xl">
                <button
                  type="button"
                  onClick={() => {
                    setEditing(true);
                    setMenu(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm transition hover:bg-[var(--bg-hover)]"
                >
                  <Pencil size={15} />
                  Edit details
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setConfirmDelete(true);
                    setMenu(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-red-500 transition hover:bg-[var(--bg-hover)]"
                >
                  <Trash2 size={15} />
                  Delete
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Photo details */}
        <div className="p-4">
          <h3 className="truncate font-semibold text-[var(--text-primary)]">
            {photo.title}
          </h3>

          {/* AI Category & Confidence */}
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
            <span className="inline-flex items-center gap-1 rounded-full bg-indigo-500/15 px-2.5 py-0.5 font-medium text-indigo-400">
              <Sparkles size={11} />
              {photo.category || "Others"}
              {photo.categoryOverridden
                ? " · Manual"
                : confidencePct > 0
                  ? ` · ${confidencePct}%`
                  : ""}
            </span>

            {photo.classificationUncertain && !photo.categoryOverridden && (
              <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] text-amber-400">
                Uncertain
              </span>
            )}
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)]">
            <span className="rounded-full bg-[var(--bg-hover)] px-2 py-0.5">
              {photo.album || "Uncategorized"}
            </span>

            <span className="flex items-center gap-1">
              <CalendarDays size={12} />
              {photo.createdAt
                ? new Date(photo.createdAt).toLocaleDateString()
                : "Date unavailable"}
            </span>

            {photo.fileSize > 0 && (
              <span className="text-[11px] text-[var(--text-muted)]">
                {formatBytes(photo.fileSize)}
                {photo.imageWidth ? ` · ${photo.imageWidth}×${photo.imageHeight}` : ""}
              </span>
            )}
          </div>

          {/* Tags */}
          <div className="mt-3 flex flex-wrap gap-1.5">
            {(Array.isArray(photo.tags) ? photo.tags : []).map((tag) => (
              <span
                key={tag}
                className="rounded-md bg-[var(--bg-hover)] px-2 py-1 text-xs text-[var(--text-secondary)]"
              >
                #{tag}
              </span>
            ))}
          </div>
        </div>
      </article>

      {/* EDIT PHOTO MODAL */}
      {editing && (
        <div
          className="fixed inset-0 z-[60] grid place-items-center overflow-y-auto bg-black/70 p-4 backdrop-blur-sm"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeEditor();
          }}
        >
          <form
            onSubmit={save}
            className="my-auto w-full max-w-md rounded-2xl border border-[var(--border-color)] bg-[var(--bg-modal)] p-6 text-[var(--text-primary)] shadow-2xl"
          >
            <div className="mb-5 flex items-center justify-between">
              <h3 className="text-lg font-semibold text-[var(--text-primary)]">
                Edit photo details
              </h3>

              <button
                type="button"
                onClick={closeEditor}
                disabled={busy}
                aria-label="Close editor"
                className="rounded-lg p-2 text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)]"
              >
                <X size={20} />
              </button>
            </div>

            <label className="mb-4 block text-sm text-[var(--text-secondary)]">
              Title
              <input
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                required
                maxLength={150}
                disabled={busy}
                className="mt-2 w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-input)] p-3 text-[var(--text-primary)] outline-none transition placeholder:text-[var(--text-muted)] focus:border-indigo-400"
              />
            </label>

            <label className="mb-4 block text-sm text-[var(--text-secondary)]">
              AI Category (manual correction is preserved)
              <select
                value={category}
                onChange={(event) => setCategory(event.target.value)}
                disabled={busy}
                className="mt-2 w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-input)] p-3 text-[var(--text-primary)] outline-none transition focus:border-indigo-400"
              >
                {CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </label>

            <label className="mb-4 block text-sm text-[var(--text-secondary)]">
              Album
              <input
                value={album}
                onChange={(event) => setAlbum(event.target.value)}
                maxLength={100}
                disabled={busy}
                className="mt-2 w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-input)] p-3 text-[var(--text-primary)] outline-none transition placeholder:text-[var(--text-muted)] focus:border-indigo-400"
              />
            </label>

            <label className="mb-5 block text-sm text-[var(--text-secondary)]">
              Tags
              <input
                value={tags}
                onChange={(event) => setTags(event.target.value)}
                disabled={busy}
                placeholder="friends, travel, college"
                className="mt-2 w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-input)] p-3 text-[var(--text-primary)] outline-none transition placeholder:text-[var(--text-muted)] focus:border-indigo-400"
              />
            </label>

            <button
              type="submit"
              disabled={busy || !title.trim()}
              className="w-full rounded-lg bg-indigo-500 p-3 font-semibold text-white transition hover:bg-indigo-600 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? "Saving..." : "Save changes"}
            </button>
          </form>
        </div>
      )}

      {/* SAFE DELETE CONFIRMATION MODAL */}
      {confirmDelete && (
        <div
          className="fixed inset-0 z-[60] grid place-items-center bg-black/70 p-4 backdrop-blur-sm"
          onMouseDown={(event) => {
            if (!busy && event.target === event.currentTarget) {
              setConfirmDelete(false);
            }
          }}
        >
          <div className="w-full max-w-md rounded-2xl border border-[var(--border-color)] bg-[var(--bg-modal)] p-6 text-[var(--text-primary)] shadow-2xl">
            <h3 className="text-lg font-semibold">Delete "{photo.title}"?</h3>
            <p className="mt-2 text-sm text-[var(--text-secondary)]">
              Choose whether to move this photo to Trash (recoverable) or delete it permanently from storage.
            </p>
            <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmDelete(false)}
                className="rounded-xl border border-[var(--border-color)] px-4 py-2 text-sm text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => remove("trash")}
                className="rounded-xl bg-amber-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-amber-400"
              >
                {busy ? "Working..." : "Move to Trash"}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => remove("permanent")}
                className="rounded-xl bg-red-500 px-4 py-2 text-sm font-semibold text-white hover:bg-red-600"
              >
                {busy ? "Deleting..." : "Delete Permanently"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
