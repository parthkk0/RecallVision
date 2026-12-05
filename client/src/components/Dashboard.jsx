
import { useCallback, useEffect, useState } from "react";
import {
  Images,
  LogOut,
  Plus,
  Search,
  SlidersHorizontal,
  UserRound,
} from "lucide-react";

import api from "../services/api";
import { useAuth } from "../context/AuthContext";

import ThemeToggle from "./ThemeToggle";
import UploadPanel from "./UploadPanel";
import PhotoCard from "./PhotoCard";
import Profile from "./Profile";

export default function Dashboard() {
  const { user, logout } = useAuth();

  const [photos, setPhotos] = useState([]);
  const [albums, setAlbums] = useState([]);
  const [search, setSearch] = useState("");
  const [album, setAlbum] = useState("");
  const [showUpload, setShowUpload] = useState(false);
  const [busy, setBusy] = useState(true);
  const [notice, setNotice] = useState("");
  const [activeView, setActiveView] = useState("gallery");

  // Load photos and albums whenever filters change.
  const loadPhotos = useCallback(async () => {
    setBusy(true);
    setNotice("");

    try {
      const [photoResponse, albumResponse] = await Promise.all([
        api.get("/photos", {
          params: {
            search: search.trim(),
            album,
            limit: 60,
          },
        }),
        api.get("/photos/albums"),
      ]);

      setPhotos(photoResponse.data.photos || []);
      setAlbums(albumResponse.data.albums || []);
    } catch (error) {
      setNotice(
        error.response?.data?.message ||
          "Could not load your photo library."
      );
    } finally {
      setBusy(false);
    }
  }, [search, album]);

  // Debounce text searches to avoid unnecessary API requests.
  useEffect(() => {
    if (activeView !== "gallery") return;

    const timer = setTimeout(() => {
      loadPhotos();
    }, 300);

    return () => clearTimeout(timer);
  }, [loadPhotos, activeView]);

  const clearFilters = () => {
    setSearch("");
    setAlbum("");
  };

  const hasFilters = Boolean(search || album);

  return (
    <main className="rv-app min-h-screen">
      {/* Header */}
      <header className="rv-header sticky top-0 z-30 border-b">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-4 sm:px-6">

          {/* Brand */}
          <a
            href="/"
            className="flex items-center gap-3 shrink-0"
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
                activeView === "profile"
                  ? "Back to gallery"
                  : "Open profile"
              }
              title={
                activeView === "profile"
                  ? "Back to gallery"
                  : "Profile"
              }
              className={`flex items-center gap-2 rounded-xl border rv-border p-2 text-sm rv-muted transition hover:bg-[var(--bg-hover)] ${
                activeView === "profile"
                  ? "bg-[var(--bg-hover)]"
                  : ""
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
      {activeView === "gallery" ? (
        <>
          <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-10">

            {/* Hero section */}
            <section className="mb-8 flex flex-col justify-between gap-5 md:flex-row md:items-end">
              <div>
                <p className="mb-2 text-sm font-medium text-indigo-500">
                  YOUR PERSONAL PHOTO SPACE
                </p>

                <h1 className="rv-heading text-3xl font-bold tracking-tight sm:text-4xl">
                  Every memory, within reach.
                </h1>

                <p className="mt-2 max-w-xl rv-muted">
                  Keep your photographs organized today. Find them by what you
                  remember tomorrow.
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

            {/* Search and album filters */}
            <section className="mb-6 grid gap-3 sm:grid-cols-[1fr_auto]">

              {/* Search */}
              <div className="flex items-center gap-3 rounded-xl border rv-border bg-[var(--bg-card)] px-4">
                <Search
                  size={18}
                  className="shrink-0 rv-subtle"
                />

                <input
                  type="search"
                  value={search}
                  onChange={(event) => {
                    setSearch(event.target.value);
                    setAlbum("");
                  }}
                  placeholder="Search titles, albums, or tags..."
                  aria-label="Search photographs"
                  className="w-full bg-transparent py-3.5 text-sm text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
                />
              </div>

              {/* Album filter */}
              <div className="flex items-center gap-2 rounded-xl border rv-border bg-[var(--bg-card)] px-3">
                <SlidersHorizontal
                  size={17}
                  className="shrink-0 rv-subtle"
                />

                <select
                  value={album}
                  onChange={(event) => {
                    setAlbum(event.target.value);
                    setSearch("");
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
                  {album || "All memories"}
                </h2>

                <p className="text-sm rv-subtle">
                  {busy
                    ? "Loading photographs..."
                    : `${photos.length} photo${
                        photos.length === 1 ? "" : "s"
                      } shown`}
                </p>
              </div>

              <span className="text-xs rv-subtle">
                Newest first
              </span>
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

              /* Photo gallery */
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

              /* Empty state */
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
      ) : (

        /* Profile page */
        <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-10">
          <Profile />
        </div>
      )}

      {/* Footer */}
      <footer className="border-t rv-border px-4 py-6 text-center text-xs rv-subtle">
        RecallVision · Your memories, easier to find.
      </footer>
    </main>
  );
}
