import { useState, type FormEvent } from 'react';
import { api, ApiError } from '../api';
import type { PublicUser } from '../types';

interface AuthPanelProps {
  user: PublicUser | null;
  returnLabel?: string | null;
  onAuthenticated: (token: string, user: PublicUser) => void;
  onLogout: () => void;
}

export function AuthPanel({ user, returnLabel, onAuthenticated, onLogout }: AuthPanelProps) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (user) {
    return (
      <section aria-label="Account" className="rounded-2xl border border-slate-800 bg-slate-900/90 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs uppercase tracking-wider text-emerald-400">Signed in</p>
            <p className="text-base font-semibold text-white">{user.name}</p>
            <p className="text-xs text-slate-400">
              {user.email} · role: <span className="font-medium text-slate-200">{user.role}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onLogout}
            className="min-h-11 rounded-xl border border-slate-700 bg-slate-800 px-4 text-sm font-medium text-slate-100 hover:bg-slate-700"
          >
            Sign out
          </button>
        </div>
      </section>
    );
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const result =
        mode === 'signup'
          ? await api.signup({ name: name.trim(), email: email.trim(), password })
          : await api.login({ email: email.trim(), password });
      onAuthenticated(result.token, result.user);
      setPassword('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section aria-label="Sign in or sign up" className="rounded-2xl border border-slate-800 bg-slate-900/90 p-4">
      {returnLabel && (
        <p className="mb-3 rounded-xl border border-emerald-800/70 bg-emerald-950/50 px-3 py-2 text-xs text-emerald-200">
          Sign in to return to <span className="font-semibold">{returnLabel}</span>. Your draft is saved.
        </p>
      )}
      <div className="mb-4 flex gap-2" role="tablist" aria-label="Auth mode">
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'login'}
          onClick={() => {
            setMode('login');
            setError(null);
          }}
          className={`min-h-11 flex-1 rounded-xl px-3 text-sm font-medium transition ${
            mode === 'login' ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
          }`}
        >
          Log in
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'signup'}
          onClick={() => {
            setMode('signup');
            setError(null);
          }}
          className={`min-h-11 flex-1 rounded-xl px-3 text-sm font-medium transition ${
            mode === 'signup' ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
          }`}
        >
          Sign up
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-3">
        {mode === 'signup' && (
          <div>
            <label htmlFor="auth-name" className="mb-1 block text-xs font-medium text-slate-300">
              Name
            </label>
            <input
              id="auth-name"
              type="text"
              required
              autoComplete="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="min-h-11 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm text-white placeholder-slate-500"
              placeholder="Your stadium display name"
            />
          </div>
        )}

        <div>
          <label htmlFor="auth-email" className="mb-1 block text-xs font-medium text-slate-300">
            Email
          </label>
          <input
            id="auth-email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="min-h-11 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm text-white placeholder-slate-500"
            placeholder="you@example.com"
          />
        </div>

        <div>
          <label htmlFor="auth-password" className="mb-1 block text-xs font-medium text-slate-300">
            Password {mode === 'signup' ? '(min 8 characters)' : ''}
          </label>
          <input
            id="auth-password"
            type="password"
            required
            minLength={mode === 'signup' ? 8 : 1}
            autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="min-h-11 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm text-white placeholder-slate-500"
            placeholder="Enter password"
          />
        </div>

        {error && (
          <p role="alert" className="rounded-xl border border-rose-800 bg-rose-950/60 px-3 py-2 text-xs text-rose-200">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="min-h-11 w-full rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-60"
        >
          {submitting ? 'Please wait...' : mode === 'signup' ? 'Create fan account' : 'Log in'}
        </button>
      </form>
    </section>
  );
}
