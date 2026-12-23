-- Monthly reconciled lead cohorts independent from amo-youtube full replacements.
CREATE TABLE IF NOT EXISTS yt_report_month (
  month TEXT PRIMARY KEY,
  through TEXT NOT NULL,
  payload TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS yt_report_alert (
  day TEXT PRIMARY KEY,
  sent_at TEXT NOT NULL
);
