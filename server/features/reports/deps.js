// What the reports need from parts of the app that have not moved into features yet (stock, purchases, kitchen, cash).
// server/index.js fills this in once, at start-up (registerReports). Each later sprint moves one of these into its own feature,
// and the report files then import it from there instead.
export const deps = {};
export const useReportDeps = d => Object.assign(deps, d);
