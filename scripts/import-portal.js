#!/usr/bin/env node
// Loads aggregator payouts read from the partner portals (data/agg_portal.json)
// into the dashboard; same steps and flags as scripts/import-mailbox.js:
//   node scripts/import-portal.js data/agg_portal.json [--local|--prod]
process.argv.push('--portal');
require('./import-mailbox.js');
