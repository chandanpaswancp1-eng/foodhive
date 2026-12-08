// Public Neon Auth settings for the browser.
// NEON_AUTH_BASE_URL is the branch's Managed Better Auth URL (written by
// `neon deploy` / `neon env pull`). It is a public endpoint, not a secret:
// the browser talks to it directly, and Neon only accepts trusted origins.
const authConfig = () => {
  const url = (process.env.NEON_AUTH_BASE_URL || '').trim();
  return { enabled: /^https:\/\//.test(url), authUrl: /^https:\/\//.test(url) ? url : null };
};

module.exports = (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.status(200).json(authConfig());
};
module.exports.authConfig = authConfig;
