'use client';
import { useEffect, useState } from 'react';

const API_BASE = process.env.NEXT_PUBLIC_TRIMGO_API_URL || 'http://localhost:4173';

export default function AdminDashboardPage() {
  const [overview, setOverview] = useState<Record<string, number> | null>(null);
  const [error, setError] = useState<string>('');

  useEffect(() => {
    const token = typeof window !== 'undefined' ? window.localStorage.getItem('trimgo_auth_token_v1') : '';
    if (!token) {
      setError('Sign in with Admin Email + Password + TOTP 2FA first.');
      return;
    }
    fetch(`${API_BASE}/api/admin/overview`, { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => {
        if (!ok) setError(d.error || 'Admin 2FA required');
        else setOverview(d);
      })
      .catch((e) => setError(String(e.message)));
  }, []);

  return (
    <main style={{ maxWidth: 1180, margin: '0 auto', padding: '32px 24px' }}>
      <h1 style={{ color: '#D4A747', marginBottom: 6 }}>TrimGo Admin Operations</h1>
      <p style={{ color: '#A9ABB4', marginTop: 0 }}>
        Live interactive admin dashboard is also mounted directly at <a href={`${API_BASE}/admin`} style={{ color: '#EFC05D' }}>{API_BASE}/admin</a>.
      </p>
      {error && (
        <div style={{ padding: 16, borderRadius: 12, border: '1px solid #D4A747', background: '#1A1D24' }}>
          {error}
        </div>
      )}
      {overview && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 14 }}>
          {Object.entries(overview).map(([k, v]) => (
            <div key={k} style={{ padding: 16, borderRadius: 14, background: '#1A1D24', border: '1px solid #2D3038' }}>
              <div style={{ fontSize: 11, color: '#A9ABB4', textTransform: 'uppercase' }}>{k}</div>
              <div style={{ fontSize: 24, fontWeight: 700, color: '#EFC05D', marginTop: 4 }}>{v}</div>
            </div>
          ))}
        </div>
      )}
    </main>
  );
}
