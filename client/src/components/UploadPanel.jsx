import { useCallback, useEffect, useRef, useState } from "react";
import {
  ImagePlus,
  UploadCloud,
  X,
  Images,
  Play,
  Pause,
  RotateCcw,
  Trash2,
  CheckCircle2,
  AlertCircle,
  LoaderCircle,
  HardDrive,
} from "lucide-react";

import api from "../services/api";

const MAX_FILE_SIZE = 5 * 1024 * 1024;
const MAX_FILES = 5;
const CONCURRENCY = 2;

const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp"];

const formatBytes = (bytes) => {
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(0)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

const getTitle = (filename) =>
  filename.replace(/\.[^.]+$/, "").slice(0, 150);

const getTags = (value) =>
  JSON.stringify(
    value
      .split(",")
      .map((tag) => tag.trim())
      .filter(Boolean)
  );

async function getFileHash(file) {
  if (!globalThis.crypto?.subtle) return null;

  const buffer = await file.arrayBuffer();
  const hashBuffer = await crypto.subtle.digest("SHA-256", buffer);

  return Array.from(new Uint8Array(hashBuffer))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export default function UploadPanel({ onUploaded, onClose }) {
  const inputRef = useRef(null);
  const bulkInputRef = useRef(null);

  const controllersRef = useRef(new Map());
  const queueRef = useRef([]);
  const cursorRef = useRef(0);
  const pausedRef = useRef(false);
  const cancelledRef = useRef(false);
  const runningRef = useRef(false);
  const resumeRef = useRef([]);
  const succeededInRunRef = useRef(0);

  const [mode, setMode] = useState("single");
  const [storage, setStorage] = useState(null);
  const [confidenceThreshold, setConfidenceThreshold] = useState(0.4);

  // Single upload state
  const [file, setFile] = useState(null);
  const [title, setTitle] = useState("");
  const [album, setAlbum] = useState("Uncategorized");
  const [tags, setTags] = useState("");
  const [singleBusy, setSingleBusy] = useState(false);

  // Bulk upload state
  const [bulkFiles, setBulkFiles] = useState([]);
  const [bulkAlbum, setBulkAlbum] = useState("Uncategorized");
  const [bulkTags, setBulkTags] = useState("");
  const [bulkRunning, setBulkRunning] = useState(false);
  const [paused, setPaused] = useState(false);
  const [dragging, setDragging] = useState(false);

  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  useEffect(() => {
    api
      .get("/photos/stats")
      .then(({ data }) => {
        if (data?.stats?.storage) setStorage(data.stats.storage);
        if (data?.config?.defaultConfidenceThreshold) {
          setConfidenceThreshold(data.config.defaultConfidenceThreshold);
        }
      })
      .catch(() => {});
  }, []);

  const completedCount = bulkFiles.filter(
    (item) => item.status === "success"
  ).length;

  const failedCount = bulkFiles.filter(
    (item) => item.status === "failed"
  ).length;

  const cancelledCount = bulkFiles.filter(
    (item) => item.status === "cancelled"
  ).length;

  const overallProgress =
    bulkFiles.length > 0
      ? Math.round(
          bulkFiles.reduce((total, item) => total + item.progress, 0) /
            bulkFiles.length
        )
      : 0;

  const finishedCount = bulkFiles.filter((item) =>
    ["success", "failed", "cancelled"].includes(item.status)
  ).length;

  const updateBulkFile = useCallback((id, changes) => {
    setBulkFiles((current) =>
      current.map((item) =>
        item.id === id ? { ...item, ...changes } : item
      )
    );
  }, []);

  const stopWorkers = useCallback(() => {
    cancelledRef.current = true;
    pausedRef.current = false;

    resumeRef.current.forEach((resolve) => resolve());
    resumeRef.current = [];

    controllersRef.current.forEach((controller) => {
      controller.abort();
    });

    controllersRef.current.clear();
  }, []);

  useEffect(() => {
    return () => {
      stopWorkers();
    };
  }, [stopWorkers]);

  const chooseSingleFile = (selected) => {
    if (!selected) return;

    if (!ALLOWED_TYPES.includes(selected.type)) {
      setError("Choose a JPG, PNG, or WEBP image.");
      return;
    }

    if (selected.size > MAX_FILE_SIZE) {
      setError("Image must be 5 MB or smaller.");
      return;
    }

    if (storage && selected.size > storage.availableBytes) {
      setError(
        `Not enough storage remaining (${formatBytes(
          storage.availableBytes
        )} available). Delete unused images or empty Trash.`
      );
      return;
    }

    setFile(selected);
    setTitle(getTitle(selected.name));
    setError("");
    setSuccess("");
  };

  const submitSingle = async (event) => {
    event.preventDefault();

    if (!file) {
      setError("Choose an image first.");
      return;
    }

    const data = new FormData();
    data.append("photo", file);
    data.append("title", title.trim());
    data.append("album", album.trim() || "Uncategorized");
    data.append("tags", getTags(tags));
    data.append("confidenceThreshold", String(confidenceThreshold));

    setSingleBusy(true);
    setError("");
    setSuccess("");

    try {
      const res = await api.post("/photos/upload", data);
      const uploadedPhoto = res.data?.photo;
      if (res.data?.stats?.storage) setStorage(res.data.stats.storage);
      setSuccess(
        uploadedPhoto
          ? `Uploaded & classified as ${uploadedPhoto.category} (${Math.round(
              (uploadedPhoto.confidenceScore || 0) * 100
            )}%).`
          : "Photograph uploaded successfully."
      );

      onUploaded?.();
      onClose?.();
    } catch (err) {
      setError(err.response?.data?.message || "Upload failed.");
    } finally {
      setSingleBusy(false);
    }
  };

  const addBulkFiles = async (selectedFiles) => {
    if (bulkRunning) return;

    setError("");
    setSuccess("");

    const candidates = Array.from(selectedFiles || []);
    const validFiles = [];

    for (const selected of candidates) {
      if (!ALLOWED_TYPES.includes(selected.type)) continue;
      if (selected.size > MAX_FILE_SIZE) continue;
      validFiles.push(selected);
    }

    if (!validFiles.length) {
      setError("No valid JPG, PNG, or WEBP images under 5 MB were selected.");
      return;
    }

    const availableSlots = MAX_FILES - bulkFiles.length;
    if (availableSlots <= 0) {
      setError(`Maximum ${MAX_FILES} images allowed per upload operation.`);
      return;
    }

    const selected = validFiles.slice(0, availableSlots);
    if (validFiles.length > availableSlots) {
      setError(
        `Only ${availableSlots} additional image(s) added. Upload batches are limited to ${MAX_FILES} images.`
      );
    }

    const existingNames = new Set(bulkFiles.map((item) => item.name));
    const existingHashes = new Set(
      bulkFiles.map((item) => item.hash).filter(Boolean)
    );

    const newItems = [];
    let batchBytes = bulkFiles.reduce((s, item) => s + item.size, 0);

    for (const image of selected) {
      if (existingNames.has(image.name)) continue;

      if (storage && batchBytes + image.size > storage.availableBytes) {
        setError(
          `Adding "${image.name}" would exceed the 500 MB storage limit (${formatBytes(
            storage.availableBytes
          )} available).`
        );
        break;
      }

      let hash = null;
      try {
        hash = await getFileHash(image);
      } catch {
        // Optional client preview hash
      }

      const sameHashInQueue = Boolean(hash && existingHashes.has(hash));
      if (hash) existingHashes.add(hash);
      existingNames.add(image.name);
      batchBytes += image.size;

      newItems.push({
        id: `${image.name}-${image.size}-${image.lastModified}-${Math.random()}`,
        file: image,
        name: image.name,
        size: image.size,
        hash,
        sameHashInQueue,
        preview: URL.createObjectURL(image),
        status: "queued",
        progress: 0,
        error: "",
        resultInfo: "",
      });
    }

    if (newItems.length) {
      setBulkFiles((current) => [...current, ...newItems]);
    } else if (!error) {
      setError("Selected filenames are already in the queue.");
    }
  };

  const removeBulkFile = (id) => {
    if (bulkRunning) return;

    setBulkFiles((current) => {
      const item = current.find((entry) => entry.id === id);
      if (item?.preview) URL.revokeObjectURL(item.preview);
      return current.filter((entry) => entry.id !== id);
    });
  };

  const clearQueue = () => {
    if (bulkRunning) return;

    bulkFiles.forEach((item) => {
      URL.revokeObjectURL(item.preview);
    });

    setBulkFiles([]);
    setError("");
    setSuccess("");
  };

  const waitIfPaused = async () => {
    while (pausedRef.current && !cancelledRef.current) {
      await new Promise((resolve) => {
        resumeRef.current.push(resolve);
      });
    }
  };

  const uploadOne = async (item) => {
    const controller = new AbortController();
    controllersRef.current.set(item.id, controller);

    updateBulkFile(item.id, {
      status: "uploading",
      progress: 0,
      error: "",
      resultInfo: "",
    });

    const data = new FormData();
    data.append("photo", item.file);
    data.append("title", getTitle(item.name));
    data.append("album", bulkAlbum.trim() || "Uncategorized");
    data.append("tags", getTags(bulkTags));
    data.append("confidenceThreshold", String(confidenceThreshold));

    try {
      const response = await api.post("/photos/upload", data, {
        signal: controller.signal,
        onUploadProgress: (event) => {
          if (!event.total) return;
          const progress = Math.round((event.loaded / event.total) * 100);
          updateBulkFile(item.id, {
            progress: Math.min(progress, 99),
          });
        },
      });

      const uploaded = response.data?.photo;
      if (response.data?.stats?.storage) {
        setStorage(response.data.stats.storage);
      }
      succeededInRunRef.current += 1;

      const infoParts = [];
      if (uploaded?.category) {
        infoParts.push(
          `${uploaded.category} (${Math.round(
            (uploaded.confidenceScore || 0) * 100
          )}%)`
        );
      }
      if (uploaded?.duplicateType === "exact") infoParts.push("Exact Dup");
      if (uploaded?.duplicateType === "near") infoParts.push("Near Dup");

      updateBulkFile(item.id, {
        status: "success",
        progress: 100,
        error: "",
        resultInfo: infoParts.join(" · "),
      });
    } catch (err) {
      if (controller.signal.aborted || cancelledRef.current) {
        updateBulkFile(item.id, {
          status: "cancelled",
          error: "Upload cancelled.",
        });
      } else {
        updateBulkFile(item.id, {
          status: "failed",
          error:
            err.response?.data?.message || err.message || "Upload failed.",
        });
      }
    } finally {
      controllersRef.current.delete(item.id);
    }
  };

  const startBulkUpload = async (retryOnly = false) => {
    if (runningRef.current) return;

    const pending = bulkFiles.filter((item) =>
      retryOnly ? item.status === "failed" : item.status === "queued"
    );

    if (!pending.length) {
      setError("There are no images waiting to upload.");
      return;
    }

    runningRef.current = true;
    cancelledRef.current = false;
    pausedRef.current = false;
    succeededInRunRef.current = 0;
    setPaused(false);
    setBulkRunning(true);
    setError("");
    setSuccess("");

    queueRef.current = pending;
    cursorRef.current = 0;

    const worker = async () => {
      while (!cancelledRef.current) {
        await waitIfPaused();
        if (cancelledRef.current) break;

        const index = cursorRef.current++;
        if (index >= queueRef.current.length) break;

        await uploadOne(queueRef.current[index]);
      }
    };

    try {
      await Promise.all(
        Array.from(
          { length: Math.min(CONCURRENCY, pending.length) },
          () => worker()
        )
      );
    } finally {
      runningRef.current = false;
      setBulkRunning(false);
      setPaused(false);

      if (succeededInRunRef.current > 0) {
        onUploaded?.();
      }

      if (cancelledRef.current) {
        setSuccess("Pending uploads were cancelled.");
      } else {
        setSuccess("Upload and AI analysis completed.");
      }
    }
  };

  const pauseUploads = () => {
    pausedRef.current = true;
    setPaused(true);
  };

  const resumeUploads = () => {
    pausedRef.current = false;
    setPaused(false);
    resumeRef.current.forEach((resolve) => resolve());
    resumeRef.current = [];
  };

  const cancelUploads = () => {
    stopWorkers();
    setBulkFiles((current) =>
      current.map((item) =>
        ["queued", "uploading"].includes(item.status)
          ? { ...item, status: "cancelled", error: "Upload cancelled." }
          : item
      )
    );
  };

  const retryFailed = () => {
    setBulkFiles((current) =>
      current.map((item) =>
        item.status === "failed"
          ? { ...item, status: "queued", progress: 0, error: "" }
          : item
      )
    );
    setError("");
  };

  const handleDrop = (event) => {
    event.preventDefault();
    setDragging(false);
    addBulkFiles(event.dataTransfer.files);
  };

  const statusIcon = (status) => {
    switch (status) {
      case "success":
        return <CheckCircle2 size={17} className="text-green-400" />;
      case "failed":
        return <AlertCircle size={17} className="text-red-400" />;
      case "uploading":
        return (
          <LoaderCircle size={17} className="animate-spin text-indigo-300" />
        );
      case "cancelled":
        return <X size={17} className="text-[var(--text-secondary)]" />;
      default:
        return (
          <UploadCloud size={17} className="text-[var(--text-secondary)]" />
        );
    }
  };

  const canClose = !singleBusy && !bulkRunning;

  return (
    <div className="rv-modal-backdrop fixed inset-0 z-50 grid place-items-center overflow-y-auto p-3 backdrop-blur-sm sm:p-5">
      <div className="rv-upload-panel rv-modal my-auto max-h-[94vh] w-full max-w-3xl overflow-y-auto rounded-3xl border border-[var(--border-color)] p-5 text-[var(--text-primary)] shadow-2xl sm:p-7">
        {/* Header */}
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="text-xl font-semibold text-[var(--text-primary)]">
              Add memories
            </h2>
            <p className="text-sm text-[var(--text-secondary)]">
              Upload 1 image or up to {MAX_FILES} images per batch (5 MB max each).
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={!canClose}
            aria-label="Close upload window"
            className="rounded-lg p-2 text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] disabled:opacity-40"
          >
            <X />
          </button>
        </div>

        {/* Storage & AI Threshold Bar */}
        <div className="mb-5 grid gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3.5 sm:grid-cols-2">
          <div className="flex items-center gap-2.5 text-xs">
            <HardDrive size={16} className="shrink-0 text-indigo-400" />
            <div>
              <p className="font-medium text-[var(--text-primary)]">
                {storage
                  ? `${formatBytes(storage.usedBytes)} used of ${formatBytes(
                      storage.limitBytes
                    )}`
                  : "500 MB storage quota"}
              </p>
              {storage && (
                <p className="text-[var(--text-muted)]">
                  {formatBytes(storage.availableBytes)} available
                </p>
              )}
            </div>
          </div>

          <label className="flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
            <span>
              AI threshold:{" "}
              <strong className="text-[var(--text-primary)]">
                {Math.round(confidenceThreshold * 100)}%
              </strong>
            </span>
            <input
              type="range"
              min={0.2}
              max={0.85}
              step={0.05}
              value={confidenceThreshold}
              disabled={singleBusy || bulkRunning}
              onChange={(e) => setConfidenceThreshold(Number(e.target.value))}
              className="w-28 accent-indigo-400"
            />
          </label>
        </div>

        {/* Mode tabs */}
        <div className="mb-6 grid grid-cols-2 gap-2 rounded-xl bg-[var(--bg-hover)] p-1">
          <button
            type="button"
            onClick={() => setMode("single")}
            disabled={bulkRunning || singleBusy}
            className={`flex items-center justify-center gap-2 rounded-lg px-3 py-3 text-sm font-medium transition ${
              mode === "single"
                ? "bg-indigo-500 text-white shadow"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-card)]"
            }`}
          >
            <ImagePlus size={17} />
            Single upload
          </button>

          <button
            type="button"
            onClick={() => setMode("bulk")}
            disabled={bulkRunning || singleBusy}
            className={`flex items-center justify-center gap-2 rounded-lg px-3 py-3 text-sm font-medium transition ${
              mode === "bulk"
                ? "bg-indigo-500 text-white shadow"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-card)]"
            }`}
          >
            <Images size={17} />
            Batch upload (up to {MAX_FILES})
          </button>
        </div>

        {/* SINGLE UPLOAD */}
        {mode === "single" && (
          <form onSubmit={submitSingle}>
            <input
              ref={inputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={(event) =>
                chooseSingleFile(event.target.files?.[0])
              }
            />

            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="flex min-h-36 w-full flex-col items-center justify-center rounded-2xl border border-dashed border-indigo-300/40 bg-indigo-300/5 p-5 text-center transition hover:bg-indigo-300/10"
            >
              {file ? (
                <ImagePlus size={30} className="text-indigo-300" />
              ) : (
                <UploadCloud size={30} className="text-indigo-300" />
              )}

              <span className="mt-3 font-medium">
                {file ? `${file.name} (${formatBytes(file.size)})` : "Choose an image"}
              </span>

              <span className="mt-1 text-xs text-[var(--text-secondary)]">
                JPG, PNG, WEBP · Maximum 5 MB · Auto-classified & hashed
              </span>
            </button>

            <div className="mt-5 grid gap-4">
              <label className="text-sm text-[var(--text-secondary)]">
                Photo title
                <input
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  required
                  maxLength={150}
                  className="mt-2 w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] px-3 py-3 text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-indigo-400"
                />
              </label>

              <label className="text-sm text-[var(--text-secondary)]">
                Album
                <input
                  value={album}
                  onChange={(event) => setAlbum(event.target.value)}
                  maxLength={100}
                  className="mt-2 w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] px-3 py-3 text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-indigo-400"
                />
              </label>

              <label className="text-sm text-[var(--text-secondary)]">
                Tags{" "}
                <span className="text-[var(--text-muted)]">
                  (comma separated)
                </span>
                <input
                  value={tags}
                  onChange={(event) => setTags(event.target.value)}
                  placeholder="bike, trip, outdoor"
                  className="mt-2 w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] px-3 py-3 text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-indigo-400"
                />
              </label>
            </div>

            <button
              type="submit"
              disabled={singleBusy || !file || !title.trim()}
              className="mt-5 w-full rounded-xl bg-indigo-400 px-4 py-3 font-semibold text-slate-950 transition hover:bg-indigo-300 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {singleBusy ? "Uploading & analyzing..." : "Upload photograph"}
            </button>
          </form>
        )}

        {/* BULK UPLOAD */}
        {mode === "bulk" && (
          <div className="space-y-5">
            <input
              ref={bulkInputRef}
              type="file"
              multiple
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={(event) => {
                addBulkFiles(event.target.files);
                event.target.value = "";
              }}
            />

            <div
              onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={handleDrop}
              className={`rounded-2xl border border-dashed p-6 text-center transition ${
                dragging
                  ? "border-indigo-300 bg-indigo-300/10"
                  : "border-indigo-300/40 bg-indigo-300/5"
              }`}
            >
              <UploadCloud size={36} className="mx-auto text-indigo-300" />
              <h3 className="mt-3 font-semibold">
                Drag and drop up to {MAX_FILES} photographs
              </h3>
              <p className="mt-1 text-sm text-[var(--text-secondary)]">
                JPG, PNG, or WEBP · Max 5 MB each · Automatically classified & checked for duplicates
              </p>

              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  disabled={bulkRunning || bulkFiles.length >= MAX_FILES}
                  onClick={() => bulkInputRef.current?.click()}
                  className="flex items-center gap-2 rounded-xl bg-indigo-400 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-indigo-300 disabled:opacity-50"
                >
                  <Images size={17} />
                  Select photographs ({bulkFiles.length}/{MAX_FILES})
                </button>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm text-[var(--text-secondary)]">
                Common album
                <input
                  value={bulkAlbum}
                  onChange={(event) => setBulkAlbum(event.target.value)}
                  maxLength={100}
                  disabled={bulkRunning}
                  className="mt-2 w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] px-3 py-3 text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-indigo-400 disabled:opacity-50"
                />
              </label>

              <label className="text-sm text-[var(--text-secondary)]">
                Common tags{" "}
                <span className="text-[var(--text-muted)]">
                  (comma separated)
                </span>
                <input
                  value={bulkTags}
                  onChange={(event) => setBulkTags(event.target.value)}
                  placeholder="vehicles, review"
                  disabled={bulkRunning}
                  className="mt-2 w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] px-3 py-3 text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-indigo-400 disabled:opacity-50"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                ["Selected", `${bulkFiles.length}/${MAX_FILES}`],
                ["Uploaded", completedCount],
                ["Failed", failedCount],
                ["Cancelled", cancelledCount],
              ].map(([label, value]) => (
                <div
                  key={label}
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3"
                >
                  <p className="text-xs text-[var(--text-secondary)]">{label}</p>
                  <p className="mt-1 text-xl font-semibold">{value}</p>
                </div>
              ))}
            </div>

            {bulkFiles.length > 0 && (
              <div>
                <div className="mb-2 flex justify-between text-sm">
                  <span className="text-slate-300">Overall upload progress</span>
                  <span className="font-medium text-indigo-300">
                    {overallProgress}%
                  </span>
                </div>
                <div
                  className="h-2 overflow-hidden rounded-full bg-[var(--bg-hover)]"
                  role="progressbar"
                  aria-valuenow={overallProgress}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div
                    className="h-full rounded-full bg-indigo-400 transition-all"
                    style={{ width: `${overallProgress}%` }}
                  />
                </div>
                <p className="mt-2 text-xs text-[var(--text-muted)]">
                  {finishedCount} of {bulkFiles.length} uploads finished
                </p>
              </div>
            )}

            {bulkFiles.length > 0 && (
              <div>
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="font-semibold">
                    Upload queue ({bulkFiles.length}/{MAX_FILES})
                  </h3>
                  <button
                    type="button"
                    disabled={bulkRunning}
                    onClick={clearQueue}
                    className="text-xs text-slate-400 hover:text-red-400 disabled:opacity-40"
                  >
                    Clear queue
                  </button>
                </div>

                <div className="max-h-60 space-y-2 overflow-y-auto pr-1">
                  {bulkFiles.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] p-2.5"
                    >
                      <img
                        src={item.preview}
                        alt={item.name}
                        className="h-14 w-14 rounded-lg object-cover"
                      />

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <p className="truncate text-sm font-medium text-[var(--text-primary)]">
                            {item.name}
                          </p>
                          {statusIcon(item.status)}
                        </div>

                        <p className="mt-1 text-xs text-[var(--text-muted)]">
                          {formatBytes(item.size)} · {item.status}
                          {item.resultInfo ? ` · ${item.resultInfo}` : ""}
                          {item.sameHashInQueue && item.status === "queued"
                            ? " · Exact match in queue"
                            : ""}
                        </p>

                        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[var(--bg-hover)]">
                          <div
                            className={`h-full rounded-full transition-all ${
                              item.status === "failed"
                                ? "bg-red-400"
                                : item.status === "success"
                                  ? "bg-green-400"
                                  : "bg-indigo-400"
                            }`}
                            style={{ width: `${item.progress}%` }}
                          />
                        </div>

                        {item.error && (
                          <p className="mt-1 text-xs text-red-300">
                            {item.error}
                          </p>
                        )}
                      </div>

                      {!bulkRunning && (
                        <button
                          type="button"
                          onClick={() => removeBulkFile(item.id)}
                          aria-label={`Remove ${item.name}`}
                          className="rounded-lg p-2 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-red-500"
                        >
                          <Trash2 size={16} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              {!bulkRunning ? (
                <button
                  type="button"
                  disabled={!bulkFiles.some((item) => item.status === "queued")}
                  onClick={() => startBulkUpload(false)}
                  className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-indigo-400 px-4 py-3 font-semibold text-slate-950 hover:bg-indigo-300 disabled:opacity-50"
                >
                  <UploadCloud size={18} />
                  Start upload & AI analysis
                </button>
              ) : (
                <>
                  {!paused ? (
                    <button
                      type="button"
                      onClick={pauseUploads}
                      className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-amber-400 px-4 py-3 font-semibold text-slate-950"
                    >
                      <Pause size={18} />
                      Pause
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={resumeUploads}
                      className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-green-400 px-4 py-3 font-semibold text-slate-950"
                    >
                      <Play size={18} />
                      Resume
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={cancelUploads}
                    className="rounded-xl border border-red-400/30 px-4 py-3 text-sm text-red-300 hover:bg-red-400/10"
                  >
                    Cancel
                  </button>
                </>
              )}

              {!bulkRunning && failedCount > 0 && (
                <button
                  type="button"
                  onClick={retryFailed}
                  className="flex items-center justify-center gap-2 rounded-xl border border-[var(--border-color)] px-4 py-3 text-sm text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                >
                  <RotateCcw size={17} />
                  Reset failed
                </button>
              )}
            </div>

            {!bulkRunning && failedCount > 0 && (
              <button
                type="button"
                onClick={() => startBulkUpload(true)}
                className="w-full rounded-xl border border-indigo-300/30 bg-indigo-300/10 px-4 py-3 text-sm font-semibold text-indigo-200 hover:bg-indigo-300/20"
              >
                Retry failed uploads ({failedCount})
              </button>
            )}
          </div>
        )}

        {error && (
          <p
            role="alert"
            className="mt-4 rounded-xl bg-red-400/10 p-3 text-sm text-red-300"
          >
            {error}
          </p>
        )}

        {success && (
          <p
            role="status"
            className="mt-4 rounded-xl bg-green-400/10 p-3 text-sm text-green-300"
          >
            {success}
          </p>
        )}

        <p className="mt-5 text-center text-xs text-[var(--text-muted)]">
          RecallVision · Secure personal photo storage
        </p>
      </div>
    </div>
  );
}
