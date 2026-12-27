CREATE TABLE state_rows (
  domain TEXT NOT NULL,
  key TEXT NOT NULL,
  position INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (domain, key)
);
CREATE TABLE transitions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  domain TEXT NOT NULL,
  key TEXT NOT NULL,
  field TEXT NOT NULL,
  before TEXT,
  after TEXT,
  reason TEXT NOT NULL,
  action TEXT,
  at REAL NOT NULL
);
CREATE INDEX transitions_by_key ON transitions (domain, key, at);
