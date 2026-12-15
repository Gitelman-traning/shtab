-- Постоянные числовые адреса на gitelman.team. Существующие маршруты
-- server.js остаются на сайте и при недоступности Штаба.
CREATE TABLE IF NOT EXISTS site_short_links (
  code INTEGER PRIMARY KEY CHECK (code BETWEEN 15 AND 999999999),
  url TEXT NOT NULL UNIQUE,
  created_at TEXT,
  created_by TEXT
);

INSERT INTO site_short_links(code, url) VALUES
  (15, 'https://t.me/PotokGitelmanabot?start=15rules'),
  (16, 'https://t.me/PotokGitelmanabot?start=rustem'),
  (17, 'https://t.me/PotokGitelmanabot?start=partnershipguide'),
  (3572, 'https://click.tgtrack.ru/45d1cb58d673ba?post=3572'),
  (39135, 'https://wa.me/77010439135?text=%D0%AF%20%D0%BE%D1%82%20%D0%90%D0%BB%D0%B5%D0%BA%D1%81%D0%B5%D1%8F%20%D0%93%D0%BE%D0%BB%D1%83%D0%B1%D0%B5%D0%B2%D0%B0%20%2C%20%D1%82%D1%80%D0%B5%D0%BD%D0%B8%D0%BD%D0%B3%20%D0%9A%D0%BE%D0%BC%D0%B0%D0%BD%D0%B4%D0%B0'),
  (39136, 'https://wa.me/77010439135?text=%D0%AF%20%D0%BE%D1%82%20%D0%90%D0%B1%D0%B4%D1%83%D1%80%D0%B0%D1%88%D0%B8%D0%B4%D0%B0%2C%20%D0%B4%D0%B5%D1%82%D0%B0%D0%BB%D0%B8%20%D1%82%D1%80%D0%B5%D0%BD%D0%B8%D0%BD%D0%B3%D0%B0%20%D0%9A%D0%BE%D0%BC%D0%B0%D0%BD%D0%B4%D0%B0')
ON CONFLICT(code) DO NOTHING;
