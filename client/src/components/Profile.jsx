
import { useEffect, useRef, useState } from "react";
import {
  Camera,
  LoaderCircle,
  LockKeyhole,
  Save,
  ShieldCheck,
  UserRound,
  X,
} from "lucide-react";
import { Turnstile } from "@marsidev/react-turnstile";

import api from "../services/api";
import { useAuth } from "../context/AuthContext";
import { useTheme } from "../context/ThemeContext";

const MAX_AVATAR_SIZE = 5 * 1024 * 1024;

const ACCEPTED_AVATAR_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
];

// Clean accidental spaces or surrounding quotes in the environment value.
const TURNSTILE_SITE_KEY = String(
  import.meta.env.VITE_TURNSTILE_SITE_KEY || ""
)
  .trim()
  .replace(/^["']|["']$/g, "");

export default function Profile() {
  const { user, updateUser } = useAuth();
  const { isDark } = useTheme();

  const fileInputRef = useRef(null);

  const [name, setName] = useState(user?.name || "");
  const [avatarPreview, setAvatarPreview] = useState(
    user?.profilePicture || ""
  );
  const [avatarFile, setAvatarFile] = useState(null);

  const [profileBusy, setProfileBusy] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [passwordBusy, setPasswordBusy] = useState(false);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const [turnstileToken, setTurnstileToken] = useState("");
  const [turnstileKey, setTurnstileKey] = useState(0);

  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  // Synchronize profile data when AuthContext changes.
  useEffect(() => {
    setName(user?.name || "");

    if (!avatarFile) {
      setAvatarPreview(user?.profilePicture || "");
    }
  }, [user, avatarFile]);

  // Release temporary avatar preview URLs.
  useEffect(() => {
    return () => {
      if (avatarPreview?.startsWith("blob:")) {
        URL.revokeObjectURL(avatarPreview);
      }
    };
  }, [avatarPreview]);

  const clearNotices = () => {
    setError("");
    setMessage("");
  };

  const resetTurnstile = () => {
    setTurnstileToken("");
    setTurnstileKey((key) => key + 1);
  };

  // Select and validate profile picture.
  const chooseAvatar = (event) => {
    const selected = event.target.files?.[0];

    event.target.value = "";

    if (!selected) return;

    clearNotices();

    if (!ACCEPTED_AVATAR_TYPES.includes(selected.type)) {
      setError("Choose a JPG, PNG, or WEBP image.");
      return;
    }

    if (selected.size > MAX_AVATAR_SIZE) {
      setError("Profile picture must be 5 MB or smaller.");
      return;
    }

    setAvatarFile(selected);
    setAvatarPreview(URL.createObjectURL(selected));
  };

  // Update display name.
  const saveProfile = async (event) => {
    event.preventDefault();
    clearNotices();

    const trimmedName = name.trim();

    if (!trimmedName) {
      setError("Display name cannot be empty.");
      return;
    }

    setProfileBusy(true);

    try {
      const { data } = await api.patch("/auth/profile", {
        name: trimmedName,
      });

      updateUser(data.user);
      setMessage("Profile details updated.");
    } catch (err) {
      setError(
        err.response?.data?.message ||
          "Could not update profile."
      );
    } finally {
      setProfileBusy(false);
    }
  };

  // Upload avatar to Cloudinary through backend.
  const uploadAvatar = async () => {
    if (!avatarFile) return;

    clearNotices();

    const formData = new FormData();
    formData.append("avatar", avatarFile);

    setAvatarBusy(true);

    try {
      const { data } = await api.post(
        "/auth/profile/avatar",
        formData
      );

      updateUser(data.user);
      setAvatarFile(null);

      setMessage("Profile picture updated.");
    } catch (err) {
      setError(
        err.response?.data?.message ||
          "Could not upload profile picture."
      );
    } finally {
      setAvatarBusy(false);
    }
  };

  // Change password with Cloudflare verification.
  const changePassword = async (event) => {
    event.preventDefault();
    clearNotices();

    if (newPassword.length < 8 || newPassword.length > 72) {
      setError(
        "New password must be between 8 and 72 characters."
      );
      return;
    }

    if (newPassword !== confirmPassword) {
      setError(
        "New password and confirmation do not match."
      );
      return;
    }

    if (!turnstileToken) {
      setError("Complete the Cloudflare verification first.");
      return;
    }

    setPasswordBusy(true);

    try {
      const { data } = await api.patch(
        "/auth/change-password",
        {
          currentPassword,
          newPassword,
          turnstileToken,
        }
      );

      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");

      setMessage(
        data.message || "Password changed successfully."
      );
    } catch (err) {
      setError(
        err.response?.data?.message ||
          "Could not change password."
      );
    } finally {
      setPasswordBusy(false);
      resetTurnstile();
    }
  };

  const inputClass =
    "mt-2 w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] px-3 py-3 text-[var(--text-primary)] outline-none transition placeholder:text-[var(--text-muted)] focus:border-indigo-400";

  const labelClass =
    "block text-sm font-medium text-[var(--text-secondary)]";

  return (
    <main className="rv-app min-h-screen px-4 py-8 sm:px-6">
      <div className="mx-auto max-w-4xl space-y-6">

        {/* Page heading */}
        <header>
          <h1 className="text-2xl font-bold text-[var(--text-primary)]">
            Profile settings
          </h1>

          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Manage your personal information and account security.
          </p>
        </header>

        {/* Notifications */}
        {error && (
          <p
            role="alert"
            className="rounded-xl border border-red-500/20 bg-red-500/10 p-3 text-sm text-red-500"
          >
            {error}
          </p>
        )}

        {message && (
          <p
            role="status"
            className="rounded-xl border border-green-500/20 bg-green-500/10 p-3 text-sm text-green-600"
          >
            {message}
          </p>
        )}

        {/* Personal information */}
        <section className="rv-card rounded-2xl border border-[var(--border-color)] p-5 sm:p-6">
          <div className="mb-5 flex items-center gap-2">
            <UserRound size={19} className="text-indigo-500" />

            <h2 className="font-semibold text-[var(--text-primary)]">
              Personal information
            </h2>
          </div>

          {/* Avatar */}
          <div className="mb-6 flex flex-wrap items-center gap-5">
            <div className="relative">
              <div className="grid h-24 w-24 place-items-center overflow-hidden rounded-full border border-[var(--border-color)] bg-[var(--bg-hover)]">
                {avatarPreview ? (
                  <img
                    src={avatarPreview}
                    alt="Profile"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <UserRound
                    size={38}
                    className="text-[var(--text-muted)]"
                  />
                )}
              </div>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                aria-label="Choose profile picture"
                className="absolute bottom-0 right-0 rounded-full bg-indigo-500 p-2 text-white shadow-lg hover:bg-indigo-600"
              >
                <Camera size={16} />
              </button>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={chooseAvatar}
              />
            </div>

            <div className="min-w-0 flex-1">
              <p className="font-semibold text-[var(--text-primary)]">
                {user?.name || "RecallVision user"}
              </p>

              <p className="mt-1 break-all text-sm text-[var(--text-secondary)]">
                {user?.email}
              </p>

              <p className="mt-2 text-xs text-[var(--text-muted)]">
                JPG, PNG or WEBP · Maximum 5 MB
              </p>

              {avatarFile && (
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={uploadAvatar}
                    disabled={avatarBusy}
                    className="inline-flex items-center gap-2 rounded-lg bg-indigo-500 px-3 py-2 text-sm font-semibold text-white hover:bg-indigo-600 disabled:opacity-50"
                  >
                    {avatarBusy ? (
                      <LoaderCircle
                        size={16}
                        className="animate-spin"
                      />
                    ) : (
                      <Save size={16} />
                    )}

                    {avatarBusy ? "Uploading..." : "Save picture"}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setAvatarFile(null);
                      setAvatarPreview(
                        user?.profilePicture || ""
                      );
                    }}
                    className="inline-flex items-center gap-2 rounded-lg border border-[var(--border-color)] px-3 py-2 text-sm text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                  >
                    <X size={16} />
                    Cancel
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Profile form */}
          <form onSubmit={saveProfile} className="space-y-4">
            <label className={labelClass}>
              Display name

              <input
                className={inputClass}
                value={name}
                onChange={(event) =>
                  setName(event.target.value)
                }
                maxLength={80}
                required
              />
            </label>

            <label className={labelClass}>
              Email address

              <input
                className={`${inputClass} cursor-not-allowed opacity-70`}
                value={user?.email || ""}
                readOnly
              />
            </label>

            <button
              type="submit"
              disabled={
                profileBusy ||
                !name.trim() ||
                name.trim() === user?.name
              }
              className="rounded-xl bg-indigo-500 px-5 py-3 text-sm font-semibold text-white hover:bg-indigo-600 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {profileBusy ? "Saving..." : "Save profile"}
            </button>
          </form>
        </section>

        {/* Change password */}
        <section className="rv-card rounded-2xl border border-[var(--border-color)] p-5 sm:p-6">
          <div className="mb-5 flex items-center gap-2">
            <LockKeyhole size={19} className="text-indigo-500" />

            <h2 className="font-semibold text-[var(--text-primary)]">
              Change password
            </h2>
          </div>

          <form onSubmit={changePassword} className="space-y-4">

            <label className={labelClass}>
              Current password

              <input
                className={inputClass}
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(event) =>
                  setCurrentPassword(event.target.value)
                }
                required
              />
            </label>

            <label className={labelClass}>
              New password

              <input
                className={inputClass}
                type="password"
                autoComplete="new-password"
                minLength={8}
                maxLength={72}
                value={newPassword}
                onChange={(event) =>
                  setNewPassword(event.target.value)
                }
                required
              />
            </label>

            <label className={labelClass}>
              Confirm new password

              <input
                className={inputClass}
                type="password"
                autoComplete="new-password"
                minLength={8}
                maxLength={72}
                value={confirmPassword}
                onChange={(event) =>
                  setConfirmPassword(event.target.value)
                }
                required
              />
            </label>

            {/* Cloudflare Turnstile */}
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] p-4">
              <div className="mb-3 flex items-center gap-2 text-sm font-medium text-[var(--text-primary)]">
                <ShieldCheck
                  size={17}
                  className="text-indigo-500"
                />

                Security verification
              </div>

              {TURNSTILE_SITE_KEY ? (
                <Turnstile
                  key={turnstileKey}
                  siteKey={TURNSTILE_SITE_KEY}
                  onSuccess={(token) => {
                    setTurnstileToken(token);
                    setError("");
                  }}
                  onExpire={() => {
                    setTurnstileToken("");
                  }}
                  onError={() => {
                    setTurnstileToken("");
                    setError(
                      "Cloudflare CAPTCHA could not load. Check your Site Key and allowed hostnames in Cloudflare."
                    );
                  }}
                  options={{
                    theme: isDark ? "dark" : "light",
                    size: "flexible",
                  }}
                />
              ) : (
                <p className="text-sm text-amber-600">
                  Turnstile Site Key is missing. Add
                  VITE_TURNSTILE_SITE_KEY to client/.env and
                  restart Vite.
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={passwordBusy || !turnstileToken}
              className="inline-flex items-center gap-2 rounded-xl bg-indigo-500 px-5 py-3 text-sm font-semibold text-white hover:bg-indigo-600 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {passwordBusy ? (
                <LoaderCircle
                  size={17}
                  className="animate-spin"
                />
              ) : (
                <LockKeyhole size={17} />
              )}

              {passwordBusy
                ? "Updating password..."
                : "Update password"}
            </button>
          </form>
        </section>
      </div>
    </main>
  );
}
