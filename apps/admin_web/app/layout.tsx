import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'TrimGo Admin — Puducherry Operations',
  description: '2FA-protected admin portal for users, barber approvals, bookings, pricing, payments, refunds, commissions, complaints, and reports.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, background: '#0D0D0F', color: '#F7F1E3', fontFamily: 'Inter, system-ui, sans-serif' }}>
        {children}
      </body>
    </html>
  );
}
