import { useState } from "react";
import { Search, Sparkles } from "lucide-react";
import api from "../services/api";

export default function AISearch({ onResults }) {
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event) => {
    event.preventDefault();
    if (!query.trim()) return;

    setBusy(true);
    setError("");
    try {
      const response = await api.get("/photos/ai-search", { params: { q: query } });
      onResults(response.data.photos, query);
    } catch (err) {
      setError(err.response?.data?.message || "AI search is unavailable.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="rounded-2xl border border-indigo-300/20 bg-gradient-to-r from-indigo-400/10 to-violet-400/5 p-4 sm:p-5">
      <div className="mb-3 flex items-center gap-2 text-indigo-200">
        <Sparkles size={18} />
        <span className="text-sm font-semibold">AI visual search · Semester 2</span>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="flex flex-1 items-center gap-3 rounded-xl border border-white/10 bg-[#080d19]/70 px-4">
          <Search size={18} className="shrink-0 text-slate-500" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} maxLength={200}
            placeholder="Describe a photo, e.g. a red car near the beach"
            className="w-full bg-transparent py-3 text-sm outline-none" />
        </div>
        <button disabled={busy} className="rounded-xl bg-indigo-400 px-5 py-3 text-sm font-semibold text-slate-950 hover:bg-indigo-300">
          {busy ? "Searching..." : "Search with AI"}
        </button>
      </div>
      {error && <p className="mt-3 text-sm text-red-300">{error}</p>}
    </form>
  );
}
