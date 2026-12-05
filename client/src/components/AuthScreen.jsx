import { useState } from "react";
import { Images, LockKeyhole, Mail, UserRound } from "lucide-react";
import { useAuth } from "../context/AuthContext";


export default function AuthScreen() {
  const { login, register } = useAuth();
  const [mode, setMode] = useState("login");
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const change = (event) => {
    setForm((current) => ({ ...current, [event.target.name]: event.target.value }));
  };

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError("");

    try {
      if (mode === "register") await register(form);
      else await login({ email: form.email, password: form.password });
    } catch (err) {
      setError(err.response?.data?.message || "Could not authenticate. Check the API connection.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="min-h-screen grid place-items-center px-4 py-10">
      <section className="w-full max-w-md rounded-3xl border border-white/10 bg-white/[0.04] p-8 shadow-2xl shadow-black/30">
        <div className="mb-8 flex items-center gap-3">
          <div className="rounded-2xl bg-indigo-400/15 p-3 text-indigo-300"><Images size={25} /></div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">RecallVision</h1>
            <p className="text-sm text-slate-400">Your memories, easier to find.</p>
          </div>
        </div>

        <h2 className="text-xl font-semibold">{mode === "login" ? "Welcome back" : "Create your account"}</h2>
        <p className="mt-1 text-sm text-slate-400">
          {mode === "login" ? "Sign in to open your personal photo library." : "Start building your private visual library."}
        </p>

        <form onSubmit={submit} className="mt-6 space-y-4">
          {mode === "register" && (
            <label className="block">
              <span className="mb-2 block text-sm text-slate-300">Full name</span>
              <span className="flex items-center gap-3 rounded-xl border border-white/10 bg-black/20 px-3">
                <UserRound size={17} className="text-slate-500" />
                <input name="name" value={form.name} onChange={change} required maxLength={80}
                  className="w-full bg-transparent py-3 outline-none" placeholder="Your name" />
              </span>
            </label>
          )}

          <label className="block">
            <span className="mb-2 block text-sm text-slate-300">Email</span>
            <span className="flex items-center gap-3 rounded-xl border border-white/10 bg-black/20 px-3">
              <Mail size={17} className="text-slate-500" />
              <input type="email" name="email" value={form.email} onChange={change} required
                className="w-full bg-transparent py-3 outline-none" placeholder="you@example.com" />
            </span>
          </label>

          <label className="block">
            <span className="mb-2 block text-sm text-slate-300">Password</span>
            <span className="flex items-center gap-3 rounded-xl border border-white/10 bg-black/20 px-3">
              <LockKeyhole size={17} className="text-slate-500" />
              <input type="password" name="password" value={form.password} onChange={change} required minLength={8}
                className="w-full bg-transparent py-3 outline-none" placeholder="At least 8 characters" />
            </span>
          </label>

          {error && <p role="alert" className="rounded-lg bg-red-400/10 p-3 text-sm text-red-300">{error}</p>}

          <button disabled={busy} className="w-full rounded-xl bg-indigo-400 px-4 py-3 font-semibold text-slate-950 transition hover:bg-indigo-300">
            {busy ? "Please wait..." : mode === "login" ? "Sign in" : "Create account"}
          </button>
        </form>

        <p className="mt-6 text-center text-sm text-slate-400">
          {mode === "login" ? "New to RecallVision?" : "Already have an account?"}{" "}
          <button className="font-semibold text-indigo-300 hover:text-indigo-200"
            onClick={() => { setMode(mode === "login" ? "register" : "login"); setError(""); }}>
            {mode === "login" ? "Create account" : "Sign in"}
          </button>
        </p>
      </section>
    </main>
  );
}
