import { useState, type FormEvent } from "react";
import { assetUrl } from "../lib/assets";

interface Props {
  brand: { logo: string; name: string; tagline: string };
  notice?: string;
  onLogin: (email: string, password: string) => Promise<void>;
}

export default function LoginView({ brand, notice, onLogin }: Props) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;
    setError("");
    setSubmitting(true);
    try {
      await onLogin(email.trim(), password);
    } catch {
      setError("Email atau password salah, atau akun belum diaktifkan. Hubungi administrator.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="h-full min-h-screen flex items-center justify-center px-4 py-8" style={{ background: "var(--sidebar)" }}>
      <div className="w-full max-w-sm rounded-2xl p-6 shadow-2xl" style={{ background: "var(--card)" }}>
        <div className="text-center mb-7">
          <img
            src={assetUrl(brand.logo)}
            alt={brand.name}
            className="w-14 h-14 rounded-2xl object-cover mx-auto mb-3"
          />
          <div style={{ fontFamily: "'Outfit', sans-serif", fontWeight: 800, fontSize: 24 }}>
            {brand.name}
          </div>
          <div className="text-sm mt-1" style={{ color: "var(--muted-foreground)" }}>{brand.tagline}</div>
        </div>
        <h1 className="text-base font-bold mb-4">Masuk dengan akun karyawan</h1>
        {(notice || error) && (
          <div className="text-sm mb-4 px-3 py-2 rounded-lg" style={{ background: "#fef2f2", color: "#b91c1c" }}>
            {error || notice}
          </div>
        )}
        <form onSubmit={submit} className="flex flex-col gap-3">
          <label className="text-xs font-semibold">
            Email
            <input
              type="email"
              autoComplete="username"
              required
              maxLength={254}
              value={email}
              onChange={event => setEmail(event.target.value)}
              className="w-full mt-1.5 px-3 py-3 rounded-xl text-sm outline-none"
              style={{ background: "var(--background)", border: "1.5px solid var(--border)" }}
            />
          </label>
          <label className="text-xs font-semibold">
            Password
            <input
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={event => setPassword(event.target.value)}
              className="w-full mt-1.5 px-3 py-3 rounded-xl text-sm outline-none"
              style={{ background: "var(--background)", border: "1.5px solid var(--border)" }}
            />
          </label>
          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3 rounded-xl text-sm font-semibold text-white disabled:opacity-60"
            style={{ background: "var(--accent)" }}
          >
            {submitting ? "Memverifikasi..." : "Masuk"}
          </button>
        </form>
        <p className="text-center mt-5 text-xs" style={{ color: "var(--muted-foreground)" }}>
          {brand.name} POS v2.0
        </p>
      </div>
    </div>
  );
}
