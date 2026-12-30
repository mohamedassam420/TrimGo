'use client';
import { FormEvent, useEffect, useState } from 'react';

const API_BASE = (process.env.NEXT_PUBLIC_TRIMGO_API_URL || '').replace(/\/+$/, '');
const TOKEN_KEY = 'trimgo_admin_token_v1';

type Tab = 'barbers' | 'bookings' | 'users' | 'pricing' | 'payments' | 'refunds' | 'commissions' | 'complaints' | 'audit';

type Overview = {
  usersCount: number;
  verifiedBarbersCount: number;
  pendingBarbersCount: number;
  bookingsCount: number;
  activeBookingsCount: number;
  revenuePaise: number;
  commissionPaise: number;
  pendingRefundsCount: number;
  openComplaintsCount: number;
};

type BarberRow = {
  id: string;
  displayName: string;
  specialty: string;
  serviceArea: string;
  verificationStatus: string;
  documents?: { id: string }[];
};

type ReportPayload = {
  overview: Overview;
  users: { id: string; name: string; role: string; phone?: string; email?: string; isActive: boolean }[];
  bookings: { id: string; code: string; itemName: string; barberName: string; dateLabel: string; slot: string; totalPaise: number; status: string }[];
  payments: { id: string; receiptNumber: string; method: string; amountPaise: number; status: string; razorpaySignatureVerified: boolean }[];
  refunds: { id: string; bookingId: string; amountPaise: number; refundPct: number; reason: string; status: string }[];
  commissions: { id: string; bookingId: string; grossAmountPaise: number; commissionPaise: number; commissionPct: number; barberPayoutPaise: number; status: string; payoutReference?: string }[];
  complaints: { id: string; complaintCode: string; subject: string; severity: string; status: string }[];
  auditLogs: { id: string; createdAt: string; action: string; targetTable: string; targetId: string }[];
  settings: Record<string, number>;
};

const inr = (p?: number) => '₹' + Math.round((p || 0) / 100).toLocaleString('en-IN');

export default function AdminDashboardPage() {
  const [token, setToken] = useState('');
  const [stage, setStage] = useState<'login' | 'totp' | 'ready'>('login');
  const [email, setEmail] = useState('admin@trimgo.local');
  const [password, setPassword] = useState('');
  const [challengeToken, setChallengeToken] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [tab, setTab] = useState<Tab>('barbers');
  const [report, setReport] = useState<ReportPayload | null>(null);
  const [barbers, setBarbers] = useState<BarberRow[]>([]);
  const [integrations, setIntegrations] = useState<Record<string, unknown> | null>(null);
  const [statusMsg, setStatusMsg] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const apiUrl = (path: string) => (API_BASE ? `${API_BASE}${path}` : '');

  async function apiFetch(path: string, init: RequestInit = {}, overrideToken?: string) {
    if (!API_BASE) {
      throw new Error('Backend URL not configured yet. Set NEXT_PUBLIC_TRIMGO_API_URL in Vercel Environment Variables to your Render HTTPS URL.');
    }
    const authToken = overrideToken ?? token;
    const res = await fetch(apiUrl(path), {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        ...(init.headers || {}),
      },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  async function loadConsole(activeToken: string) {
    setError('');
    setBusy(true);
    try {
      const [rep, brb, intg] = await Promise.all([
        apiFetch('/api/admin/reports', {}, activeToken),
        apiFetch('/api/admin/barbers', {}, activeToken),
        fetch(apiUrl('/api/integrations/status')).then((r) => r.json()).catch(() => null),
      ]);
      setReport(rep);
      setBarbers(brb.barbers || []);
      setIntegrations(intg);
      setStage('ready');
    } catch (e) {
      setError((e as Error).message);
      setStage('login');
      if (typeof window !== 'undefined') window.localStorage.removeItem(TOKEN_KEY);
      setToken('');
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (typeof window === 'undefined' || !API_BASE) return;
    const saved = window.localStorage.getItem(TOKEN_KEY) || '';
    if (saved) {
      setToken(saved);
      void loadConsole(saved);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleStep1(e: FormEvent) {
    e.preventDefault();
    setError('');
    setStatusMsg('');
    setBusy(true);
    try {
      const res = await apiFetch('/api/auth/admin/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      }, '');
      setChallengeToken(res.challengeToken);
      if (res.devTotp) setTotpCode(res.devTotp);
      setStage('totp');
      setStatusMsg('Password accepted. Enter your 6-digit authenticator (TOTP) code.');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleVerify2fa(e: FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await apiFetch('/api/auth/admin/verify-2fa', {
        method: 'POST',
        body: JSON.stringify({ code: totpCode.trim() }),
      }, challengeToken);
      setToken(res.token);
      if (typeof window !== 'undefined') window.localStorage.setItem(TOKEN_KEY, res.token);
      setStatusMsg('2FA verified. Loading live console...');
      await loadConsole(res.token);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function reviewBarber(id: string, status: 'approved' | 'rejected' | 'suspended') {
    try {
      await apiFetch(`/api/admin/barbers/${id}/review`, {
        method: 'PATCH',
        body: JSON.stringify({ status, reason: status === 'rejected' ? 'Please re-upload clearer ID' : null }),
      });
      setStatusMsg(`Barber marked ${status}.`);
      await loadConsole(token);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  function logout() {
    setToken('');
    setReport(null);
    setBarbers([]);
    setStage('login');
    setPassword('');
    setTotpCode('');
    setStatusMsg('');
    if (typeof window !== 'undefined') window.localStorage.removeItem(TOKEN_KEY);
  }

  const cardStyle: React.CSSProperties = {
    background: 'linear-gradient(165deg, #1a1e28 0%, #12151b 100%)',
    border: '1px solid #2D3038',
    borderRadius: 18,
    padding: 22,
  };
  const inputStyle: React.CSSProperties = {
    width: '100%',
    boxSizing: 'border-box',
    padding: '11px 14px',
    borderRadius: 12,
    border: '1px solid #2D3038',
    background: '#0D0D0F',
    color: '#F7F1E3',
    marginTop: 6,
    marginBottom: 14,
    fontSize: 14,
  };
  const goldBtn: React.CSSProperties = {
    background: '#D4A747',
    color: '#0D0D0F',
    border: 'none',
    borderRadius: 12,
    padding: '11px 18px',
    fontWeight: 700,
    cursor: 'pointer',
    fontSize: 14,
  };
  const ghostBtn: React.CSSProperties = {
    background: 'transparent',
    color: '#F7F1E3',
    border: '1px solid #2D3038',
    borderRadius: 10,
    padding: '7px 12px',
    fontWeight: 600,
    cursor: 'pointer',
    fontSize: 12,
  };

  return (
    <main style={{ maxWidth: 1200, margin: '0 auto', padding: '28px 20px 64px' }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 24 }}>
        <div>
          <h1 style={{ color: '#D4A747', margin: 0, fontSize: 28 }}>TrimGo Admin Operations</h1>
          <p style={{ color: '#A9ABB4', margin: '4px 0 0', fontSize: 14 }}>
            Puducherry Phase 1 · 2FA-Protected Control Center
          </p>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          {API_BASE && (
            <>
              <a href={`${API_BASE}/home`} style={{ ...ghostBtn, textDecoration: 'none' }}>Customer App</a>
              <a href={`${API_BASE}/barber`} style={{ ...ghostBtn, textDecoration: 'none' }}>Barber Portal</a>
            </>
          )}
          {stage === 'ready' && (
            <>
              <button type="button" onClick={() => void loadConsole(token)} style={ghostBtn}>Refresh</button>
              <button type="button" onClick={logout} style={ghostBtn}>Logout</button>
            </>
          )}
        </div>
      </header>

      {!API_BASE && (
        <div style={{ ...cardStyle, borderColor: '#D4A747', marginBottom: 20 }}>
          <strong style={{ color: '#EFC05D', display: 'block', marginBottom: 6 }}>One Step Left to Connect Live Backend</strong>
          <p style={{ margin: 0, color: '#D2C5B1', fontSize: 14, lineHeight: 1.6 }}>
            In your Vercel project settings (<strong>Settings → Environment Variables</strong>), add:<br />
            <code style={{ color: '#EFC05D' }}>NEXT_PUBLIC_TRIMGO_API_URL=https://&lt;your-render-service&gt;.onrender.com</code><br />
            then click <strong>Redeploy</strong>.
          </p>
        </div>
      )}

      {error && (
        <div style={{ padding: '12px 16px', borderRadius: 12, border: '1px solid #D64545', background: 'rgba(214,69,69,0.14)', color: '#ffb3b3', marginBottom: 16 }}>
          {error}
        </div>
      )}
      {statusMsg && (
        <div style={{ padding: '12px 16px', borderRadius: 12, border: '1px solid #2E9E5B', background: 'rgba(46,158,91,0.14)', color: '#8DF9AC', marginBottom: 16 }}>
          {statusMsg}
        </div>
      )}

      {stage !== 'ready' ? (
        <section style={{ ...cardStyle, maxWidth: 460 }}>
          <h2 style={{ margin: '0 0 6px', fontSize: 20 }}>Admin Sign In (2-Step Verification)</h2>
          <p style={{ margin: '0 0 18px', color: '#A9ABB4', fontSize: 13 }}>
            Invite-only email, password, and 6-digit TOTP authenticator code required.
          </p>

          {stage === 'login' ? (
            <form onSubmit={handleStep1}>
              <label style={{ fontSize: 13, color: '#D2C5B1' }}>
                Admin Email
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required style={inputStyle} />
              </label>
              <label style={{ fontSize: 13, color: '#D2C5B1' }}>
                Password
                <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required placeholder="Enter admin password" style={inputStyle} />
              </label>
              <button type="submit" disabled={busy} style={{ ...goldBtn, width: '100%' }}>
                {busy ? 'Checking...' : 'Continue to 2FA'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleVerify2fa}>
              <label style={{ fontSize: 13, color: '#D2C5B1' }}>
                6-Digit Authenticator Code (TOTP)
                <input type="text" inputMode="numeric" maxLength={6} value={totpCode} onChange={(e) => setTotpCode(e.target.value)} required placeholder="123456" style={inputStyle} />
              </label>
              <div style={{ display: 'flex', gap: 10 }}>
                <button type="submit" disabled={busy} style={{ ...goldBtn, flex: 1 }}>
                  {busy ? 'Verifying...' : 'Verify 2FA & Sign In'}
                </button>
                <button type="button" onClick={() => setStage('login')} style={ghostBtn}>Back</button>
              </div>
            </form>
          )}
        </section>
      ) : report && (
        <>
          {integrations && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
              {Object.entries(integrations).map(([k, v]) => (
                <span key={k} style={{ padding: '4px 10px', borderRadius: 999, fontSize: 11, fontWeight: 700, background: 'rgba(212,167,71,0.16)', color: '#EFC05D' }}>
                  {k}: {String(v)}
                </span>
              ))}
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12, marginBottom: 22 }}>
            {[
              ['Users', report.overview.usersCount],
              ['Verified Barbers', report.overview.verifiedBarbersCount],
              ['Pending KYC', report.overview.pendingBarbersCount],
              ['Bookings', report.overview.bookingsCount],
              ['Revenue', inr(report.overview.revenuePaise)],
              ['Commission', inr(report.overview.commissionPaise)],
              ['Pending Refunds', report.overview.pendingRefundsCount],
              ['Open Complaints', report.overview.openComplaintsCount],
            ].map(([label, val]) => (
              <div key={String(label)} style={{ ...cardStyle, padding: 16 }}>
                <div style={{ fontSize: 11, color: '#A9ABB4', textTransform: 'uppercase' }}>{label}</div>
                <div style={{ fontSize: 24, fontWeight: 700, color: '#EFC05D', marginTop: 4 }}>{val}</div>
              </div>
            ))}
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 16 }}>
            {(['barbers', 'bookings', 'users', 'pricing', 'payments', 'refunds', 'commissions', 'complaints', 'audit'] as Tab[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTab(t)}
                style={{
                  padding: '8px 14px',
                  borderRadius: 999,
                  border: `1px solid ${tab === t ? '#D4A747' : '#2D3038'}`,
                  background: tab === t ? '#D4A747' : '#1A1D24',
                  color: tab === t ? '#0D0D0F' : '#F7F1E3',
                  fontWeight: 600,
                  fontSize: 12,
                  cursor: 'pointer',
                  textTransform: 'capitalize',
                }}
              >
                {t}
              </button>
            ))}
          </div>

          <section style={{ ...cardStyle, overflowX: 'auto' }}>
            {tab === 'barbers' && (
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr style={{ color: '#D4A747', textAlign: 'left', fontSize: 11, textTransform: 'uppercase' }}>
                    <th style={{ padding: 10 }}>Barber</th><th style={{ padding: 10 }}>Area</th><th style={{ padding: 10 }}>Status</th><th style={{ padding: 10 }}>Docs</th><th style={{ padding: 10 }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {barbers.map((b) => (
                    <tr key={b.id} style={{ borderTop: '1px solid rgba(255,255,255,0.06)' }}>
                      <td style={{ padding: 10 }}><strong>{b.displayName}</strong><br /><small style={{ color: '#A9ABB4' }}>{b.specialty}</small></td>
                      <td style={{ padding: 10 }}>{b.serviceArea}</td>
                      <td style={{ padding: 10 }}>{b.verificationStatus}</td>
                      <td style={{ padding: 10 }}>{b.documents?.length || 0} encrypted</td>
                      <td style={{ padding: 10, display: 'flex', gap: 6 }}>
                        <button type="button" onClick={() => void reviewBarber(b.id, 'approved')} style={{ ...goldBtn, padding: '6px 12px', fontSize: 12 }}>Approve</button>
                        <button type="button" onClick={() => void reviewBarber(b.id, 'rejected')} style={ghostBtn}>Reject</button>
                        <button type="button" onClick={() => void reviewBarber(b.id, 'suspended')} style={ghostBtn}>Suspend</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {tab === 'bookings' && <pre style={{ margin: 0, fontSize: 12, color: '#D2C5B1' }}>{JSON.stringify(report.bookings, null, 2)}</pre>}
            {tab === 'users' && <pre style={{ margin: 0, fontSize: 12, color: '#D2C5B1' }}>{JSON.stringify(report.users, null, 2)}</pre>}
            {tab === 'pricing' && <pre style={{ margin: 0, fontSize: 12, color: '#D2C5B1' }}>{JSON.stringify(report.settings, null, 2)}</pre>}
            {tab === 'payments' && <pre style={{ margin: 0, fontSize: 12, color: '#D2C5B1' }}>{JSON.stringify(report.payments, null, 2)}</pre>}
            {tab === 'refunds' && <pre style={{ margin: 0, fontSize: 12, color: '#D2C5B1' }}>{JSON.stringify(report.refunds, null, 2)}</pre>}
            {tab === 'commissions' && <pre style={{ margin: 0, fontSize: 12, color: '#D2C5B1' }}>{JSON.stringify(report.commissions, null, 2)}</pre>}
            {tab === 'complaints' && <pre style={{ margin: 0, fontSize: 12, color: '#D2C5B1' }}>{JSON.stringify(report.complaints, null, 2)}</pre>}
            {tab === 'audit' && <pre style={{ margin: 0, fontSize: 12, color: '#D2C5B1' }}>{JSON.stringify(report.auditLogs, null, 2)}</pre>}
          </section>
        </>
      )}
    </main>
  );
}
