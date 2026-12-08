import { defineConfig } from "@neon/config/v1";

// Neon project jolly-haze-86862905, branch production (linked with
// `neon link --project-id jolly-haze-86862905 --branch production` in this folder).
// One function copies the live dashboard's GrubCENTER (Motor City) and
// Atlas / UrbanPiper (Jaddaf) data into this project's tables every 10 minutes.
export default defineConfig({
  auth: true,
  functions: {
    fhsync: { name: "FoodHive Grubtech + Atlas sync", source: "src/index.js" },
  },
  triggers: {
    "fhsync-every-10-min": { type: "schedule", function: "fhsync", cron: "*/10 * * * *", functionPath: "/sync" },
  },
});
