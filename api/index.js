// Vercel Serverless Function entrypoint for all /api/* routes
const { loadEnv } = require('../backend/env');
loadEnv();

const { handleApiRequest } = require('../backend/router');
const { loadDb } = require('../backend/store');
const { hydrateDbFromSupabase } = require('../backend/supabase_sync');

let initPromise = null;
function ensureHydrated() {
  if (!initPromise) {
    const db = loadDb();
    initPromise = hydrateDbFromSupabase(db).catch(() => null);
  }
  return initPromise;
}

module.exports = async (req, res) => {
  await ensureHydrated();
  const proto = req.headers['x-forwarded-proto'] || 'https';
  const host = req.headers.host || 'localhost';
  const reqUrl = new URL(req.url || '/api/health', `${proto}://${host}`);
  await handleApiRequest(req, res, reqUrl);
};
