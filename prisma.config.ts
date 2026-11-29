import "dotenv/config";
import { defineConfig } from "prisma/config";

// Prisma CLI settings. Migrations use the direct (unpooled) Neon connection;
// the app itself connects through the pooled DATABASE_URL (api/_lib/db.js).
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: {
    url: process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL || "",
  },
});
