/* One Prisma client per function instance, connected to Neon Postgres
 * through node-postgres. DATABASE_URL is Neon's pooled (-pooler) string,
 * which suits short serverless requests. attachDatabasePool lets Vercel
 * Fluid compute close idle connections before it suspends an instance. */
const { PrismaClient } = require('@prisma/client');
const { PrismaPg } = require('@prisma/adapter-pg');
const { Pool } = require('pg');
const { attachDatabasePool } = require('@vercel/functions');

let prisma = null;

function db() {
  if (prisma) return prisma;
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set (Neon Postgres connection string)');
  // pg already treats sslmode=require as verify-full; say so, which also
  // silences its warning about the meaning changing in pg 9.
  const connectionString = url.replace(/sslmode=(require|prefer|verify-ca)\b/, 'sslmode=verify-full');
  const pool = new Pool({ connectionString, max: 5, idleTimeoutMillis: 5000, connectionTimeoutMillis: 15000 });
  try { attachDatabasePool(pool); } catch (_) { /* not on Vercel */ }
  prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
  return prisma;
}

module.exports = { db };
