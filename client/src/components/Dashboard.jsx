import { useCallback, useEffect, useState } from "react";
import {
  Copy,
  HardDrive,
  Images,
  LogOut,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  UserRound,
} from "lucide-react";

import api from "../services/api";
import { useAuth } from "../context/AuthContext";

import ThemeToggle from "./ThemeToggle";
import UploadPanel from "./UploadPanel";
import PhotoCard from "./PhotoCard";
import Profile from "./Profile";
import DuplicateManager from "./DuplicateManager";
import TrashBin from "./TrashBin";

const CATEGORIES = [
  "Bikes / Motorcycles",
  "Cars",
  "Phones",
  "Bags",
  "Others",
];

const formatBytes = (bytes = 0) => {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

export default function Dashboard() {
  const { user, logout } = useAuth();

  const [photos, setPhotos] = useState([]);
  const [albums, setAlbums] = useState([]);
  const [stats, setStats] = useState(null);
  const [search, setSearch] = useState("");
  const [album, setAlbum] = useState("");
  const [category, setCategory] = useState("");
  const [showUpload, setShowUpload] = useState(false);
  const [busy, setBusy] = useState(true);
  const [notice, setNotice] = useState("");
  const [activeView, setActiveView] = useState("gallery");

  const loadStats = useCallback(async () => {
    try {
      const { data } = await api.get("/photos/stats");
      setStats(data.stats || null);
    } catch {
      // Stats failure should not block gallery rendering
    }
  }, []);

  // Load photos, albums, and dashboard stats whenever filters change.
  const loadPhotos = useCallback(async () => {
    setBusy(true);
    setNotice("");

    try {
      const [photoResponse, albumResponse] = await Promise.all([
        api.get("/photos", {
          params: {
            search: search.trim(),
            album,
            category,
            limit: 60,
          },
        }),
        api.get("/photos/albums"),
      ]);

      setPhotos(photoResponse.data.photos || []);
      setAlbums(albumResponse.data.albums || []);
      loadStats();
    } catch (error) {
      setNotice(
        error.response?.data?.message || "Could not load your photo library."
      );
    } finally {
      setBusy(false);
    }
  }, [search, album, category, loadStats]);

  useEffect(() => {
    if (activeView !== "gallery") {
      loadStats();
      return;
    }

    const timer = setTimeout(() => {
      loadPhotos();
    }, 250);

    return () => clearTimeout(timer);
  }, [loadPhotos, loadStats, activeView]);

  const clearFilters = () => {
    setSearch("");
    setAlbum("");
    setCategory("");
  };

  const hasFilters = Boolean(search || album || category);
  const storage = stats?.storage;
  const duplicateBadgeCount =
    (stats?.exactGroupCount || 0) + (stats?.nearGroupCount || 0);
  const trashCount = storage?.trashCount || 0;

  return (
    <main className="rv-app min-h-screen">
      {/* Header */}
      <header className="rv-header sticky top-0 z-30 border-b">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-4 sm:px-6">
          {/* Brand */}
          <a
            href="/"
            className="flex shrink-0 items-center gap-3"
            aria-label="RecallVision Home"
          >
            <img
              src="/logo.png"
              alt="RecallVision logo"
              className="h-11 w-11 object-contain"
            />
            <span className="text-xl font-bold tracking-tight text-[var(--text-primary)]">
              RecallVision
            </span>
          </a>

          {/* Header actions */}
          <div className="flex items-center gap-2 sm:gap-3">
            <span className="hidden text-sm rv-muted sm:block">
              Hi, {user?.name}
            </span>

            {/* Profile navigation */}
            <button
              type="button"
              onClick={() =>
                setActiveView((current) =>
                  current === "profile" ? "gallery" : "profile"
                )
              }
              aria-label={
                activeView === "profile" ? "Back to gallery" : "Open profile"
              }
              title={activeView === "profile" ? "Back to gallery" : "Profile"}
              className={`flex items-center gap-2 rounded-xl border rv-border p-2 text-sm rv-muted transition hover:bg-[var(--bg-hover)] ${
                activeView === "profile" ? "bg-[var(--bg-hover)]" : ""
              }`}
            >
              {user?.profilePicture ? (
                <img
                  src={user.profilePicture}
                  alt="Profile"
                  className="h-7 w-7 rounded-full object-cover"
                />
              ) : (
                <UserRound size={18} />
              )}

              <span className="hidden sm:inline">
                {activeView === "profile" ? "Gallery" : "Profile"}
              </span>
            </button>

            {/* Theme toggle */}
            <ThemeToggle />

            {/* Logout */}
            <button
              type="button"
              onClick={logout}
              title="Sign out"
              aria-label="Sign out"
              className="rounded-xl border rv-border p-2.5 rv-muted transition hover:bg-[var(--bg-hover)] hover:text-red-500"
            >
              <LogOut size={18} />
            </button>
          </div>
        </div>
      </header>

      {/* Main content */}
      {activeView === "profile" ? (
        <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-10">
          <Profile />
        </div>
      ) : (
        <>
          <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-10">
            {/* Hero section */}
            <section className="mb-6 flex flex-col justify-between gap-5 md:flex-row md:items-end">
              <div>
                <p className="mb-2 text-sm font-medium text-indigo-500">
                  YOUR PERSONAL PHOTO SPACE
                </p>
                <h1 className="rv-heading text-3xl font-bold tracking-tight sm:text-4xl">
                  Every memory, within reach.
                </h1>
                <p className="mt-2 max-w-xl rv-muted">
                  Auto-classified by AI, checked for exact & visual duplicates,
                  and protected within your 500 MB storage quota.
                </p>
              </div>

              <button
                type="button"
                onClick={() => setShowUpload(true)}
                className="flex items-center justify-center gap-2 rounded-xl bg-indigo-400 px-5 py-3 font-semibold text-slate-950 transition hover:bg-indigo-300"
              >
                <Plus size={19} />
                Add a memory
              </button>
            </section>

            {/* View navigation tabs */}
            <nav className="mb-6 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setActiveView("gallery")}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium transition ${
                  activeView === "gallery"
                    ? "bg-indigo-500 text-white"
                    : "rv-card rv-muted hover:bg-[var(--bg-hover)]"
                }`}
              >
                <Images size={16} />
                Gallery
              </button>

              <button
                type="button"
                onClick={() => setActiveView("duplicates")}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium transition ${
                  activeView === "duplicates"
                    ? "bg-indigo-500 text-white"
                    : "rv-card rv-muted hover:bg-[var(--bg-hover)]"
                }`}
              >
                <Copy size={16} />
                Duplicates
                {duplicateBadgeCount > 0 && (
                  <span className="rounded-full bg-amber-400/20 px-2 py-0.5 text-xs font-semibold text-amber-300">
                    {duplicateBadgeCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setActiveView("trash")}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium transition ${
                  activeView === "trash"
                    ? "bg-indigo-500 text-white"
                    : "rv-card rv-muted hover:bg-[var(--bg-hover)]"
                }`}
              >
                <Trash2 size={16} />
                Trash
                {trashCount > 0 && (
                  <span className="rounded-full bg-red-400/20 px-2 py-0.5 text-xs font-semibold text-red-300">
                    {trashCount}
                  </span>
                )}
              </button>
            </nav>

            {/* Dashboard Stats & Storage Overview */}
            {stats && (
              <section className="mb-7 space-y-3">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                  <div className="rv-card rounded-2xl p-4">
                    <p className="text-xs rv-muted">Total Uploaded</p>
                    <p className="mt-1 text-2xl font-bold">
                      {stats.totalUploaded}
                    </p>
                  </div>

                  <div className="rv-card rounded-2xl p-4">
                    <p className="text-xs rv-muted">Total Unique</p>
                    <p className="mt-1 text-2xl font-bold text-emerald-400">
                      {stats.uniqueCount}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => setActiveView("duplicates")}
                    className="rv-card rounded-2xl p-4 text-left transition hover:border-indigo-400/50"
                  >
                    <p className="text-xs rv-muted">Exact Duplicates</p>
                    <p className="mt-1 text-2xl font-bold text-rose-400">
                      {stats.exactDuplicateCount}
                    </p>
                    <p className="text-[11px] rv-subtle">
                      {stats.exactGroupCount} group(s)
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveView("duplicates")}
                    className="rv-card rounded-2xl p-4 text-left transition hover:border-indigo-400/50"
                  >
                    <p className="text-xs rv-muted">Near Duplicates</p>
                    <p className="mt-1 text-2xl font-bold text-amber-400">
                      {stats.nearDuplicateCount}
                    </p>
                    <p className="text-[11px] rv-subtle">
                      {stats.nearGroupCount} PHash group(s)
                    </p>
                  </button>

                  <div className="rv-card col-span-2 rounded-2xl p-4">
                    <div className="flex items-center justify-between text-xs">
                      <span className="inline-flex items-center gap-1.5 rv-muted">
                        <HardDrive size={14} className="text-indigo-400" />
                        Storage Usage
                      </span>
                      <span className="font-semibold text-[var(--text-primary)]">
                        {formatBytes(storage?.usedBytes)} /{" "}
                        {formatBytes(storage?.limitBytes)}
                      </span>
                    </div>

                    <div className="mt-2 h-2 overflow-hidden rounded-full bg-[var(--bg-hover)]">
                      <div
                        className={`h-full rounded-full transition-all ${
                          (storage?.usedPercent || 0) > 85
                            ? "bg-red-400"
                            : "bg-indigo-400"
                        }`}
                        style={{ width: `${storage?.usedPercent || 0}%` }}
                      />
                    </div>

                    <div className="mt-1.5 flex justify-between text-[11px] rv-subtle">
                      <span>
                        Available: {formatBytes(storage?.availableBytes)}
                      </span>
                      {storage?.trashBytes > 0 && (
                        <span>Trash: {formatBytes(storage.trashBytes)}</span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Images by AI Category */}
                <div className="rv-card flex flex-wrap items-center gap-2 rounded-2xl px-4 py-3">
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium rv-muted">
                    <Sparkles size={14} className="text-indigo-400" />
                    Categories:
                  </span>

                  <button
                    type="button"
                    onClick={() => {
                      setCategory("");
                      setActiveView("gallery");
                    }}
                    className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                      !category && activeView === "gallery"
                        ? "bg-indigo-500 text-white"
                        : "bg-[var(--bg-hover)] rv-muted hover:text-[var(--text-primary)]"
                    }`}
                  >
                    All ({stats.totalUploaded})
                  </button>

                  {CATEGORIES.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => {
                        setCategory((curr) => (curr === cat ? "" : cat));
                        setActiveView("gallery");
                      }}
                      className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                        category === cat && activeView === "gallery"
                          ? "bg-indigo-500 text-white"
                          : "bg-[var(--bg-hover)] rv-muted hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {cat} ({stats.categoryCounts?.[cat] || 0})
                    </button>
                  ))}
                </div>
              </section>
            )}

            {activeView === "duplicates" ? (
              <DuplicateManager onLibraryChanged={loadStats} />
            ) : activeView === "trash" ? (
              <TrashBin
                onChanged={() => {
                  loadStats();
                  loadPhotos();
                }}
              />
            ) : (
              <>
                {/* Search, category, and album filters */}
                <section className="mb-6 grid gap-3 sm:grid-cols-[1fr_auto_auto]">
                  {/* Search */}
                  <div className="flex items-center gap-3 rounded-xl border rv-border bg-[var(--bg-card)] px-4">
                    <Search size={18} className="shrink-0 rv-subtle" />
                    <input
                      type="search"
                      value={search}
                      onChange={(event) => {
                        setSearch(event.target.value);
                      }}
                      placeholder="Search titles, filenames, albums, categories, or tags..."
                      aria-label="Search photographs"
                      className="w-full bg-transparent py-3.5 text-sm text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
                    />
                  </div>

                  {/* Category filter */}
                  <div className="flex items-center gap-2 rounded-xl border rv-border bg-[var(--bg-card)] px-3">
                    <Sparkles size={16} className="shrink-0 rv-subtle" />
                    <select
                      value={category}
                      onChange={(event) => setCategory(event.target.value)}
                      aria-label="Filter by AI category"
                      className="min-w-36 bg-transparent py-3 text-sm text-[var(--text-primary)] outline-none"
                    >
                      <option value="">All categories</option>
                      {CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Album filter */}
                  <div className="flex items-center gap-2 rounded-xl border rv-border bg-[var(--bg-card)] px-3">
                    <SlidersHorizontal size={17} className="shrink-0 rv-subtle" />
                    <select
                      value={album}
                      onChange={(event) => {
                        setAlbum(event.target.value);
                      }}
                      aria-label="Filter by album"
                      className="min-w-32 bg-transparent py-3 text-sm text-[var(--text-primary)] outline-none"
                    >
                      <option value="">All albums</option>
                      {albums.map((name) => (
                        <option key={name} value={name}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </div>
                </section>

                {/* Clear filters */}
                {hasFilters && (
                  <div className="mb-6">
                    <button
                      type="button"
                      onClick={clearFilters}
                      className="rounded-lg border rv-border px-3 py-2 text-sm rv-muted transition hover:bg-[var(--bg-hover)]"
                    >
                      Clear filters
                    </button>
                  </div>
                )}

                {/* Gallery heading */}
                <div className="mb-4 flex items-center justify-between">
                  <div>
                    <h2 className="rv-heading text-lg font-semibold">
                      {category || album || "All memories"}
                    </h2>
                    <p className="text-sm rv-subtle">
                      {busy
                        ? "Loading photographs..."
                        : `${photos.length} photo${
                            photos.length === 1 ? "" : "s"
                          } shown`}
                    </p>
                  </div>
                  <span className="text-xs rv-subtle">Newest first</span>
                </div>

                {/* Error message */}
                {notice && (
                  <p role="alert" className="mb-4 text-sm text-red-500">
                    {notice}
                  </p>
                )}

                {/* Loading state */}
                {busy ? (
                  <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4">
                    {Array.from({ length: 8 }).map((_, index) => (
                      <div
                        key={index}
                        className="aspect-[4/3] animate-pulse rounded-2xl bg-[var(--bg-card)]"
                      />
                    ))}
                  </div>
                ) : photos.length > 0 ? (
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                    {photos.map((photo) => (
                      <PhotoCard
                        key={photo._id}
                        photo={photo}
                        onChanged={loadPhotos}
                      />
                    ))}
                  </div>
                ) : (
                  <div className="rv-panel rounded-3xl border border-dashed rv-border px-6 py-16 text-center">
                    <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-indigo-400/10 text-indigo-500">
                      <Images size={25} />
                    </div>
                    <h3 className="rv-heading text-lg font-semibold">
                      No memories found
                    </h3>
                    <p className="mt-2 text-sm rv-muted">
                      {hasFilters
                        ? "Try another search or clear your filters."
                        : "Upload your first photograph to start your library."}
                    </p>
                    {!hasFilters && (
                      <button
                        type="button"
                        onClick={() => setShowUpload(true)}
                        className="mt-5 rounded-xl bg-indigo-400 px-4 py-2.5 font-semibold text-slate-950 transition hover:bg-indigo-300"
                      >
                        Upload first photo
                      </button>
                    )}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Upload modal */}
          {showUpload && (
            <UploadPanel
              onClose={() => setShowUpload(false)}
              onUploaded={() => {
                setShowUpload(false);
                loadPhotos();
              }}
            />
          )}
        </>
      )}

      {/* Footer */}
      <footer className="border-t rv-border px-4 py-6 text-center text-xs rv-subtle">
        RecallVision · Your memories, easier to find.
      </footer>
    </main>
  );
}
