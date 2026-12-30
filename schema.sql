-- 스윙프렌즈 연말파티 어워즈 투표 웹앱 · Cloudflare D1 스키마
-- Cloudflare 대시보드 → Storage & Databases → D1 → 해당 DB → Console 에 붙여 넣고 실행하세요.
-- (또는 터미널: npx wrangler d1 execute <D1_이름> --remote --file=./schema.sql)

-- 1) 투표 내역 (1인 1표 · 최애 1명: 리더 또는 팔뤄)
CREATE TABLE IF NOT EXISTS votes (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  voter_name    TEXT    NOT NULL DEFAULT '익명',           -- 보낸 사람 닉네임 (익명이면 '익명')
  is_anonymous  INTEGER NOT NULL DEFAULT 0 CHECK (is_anonymous IN (0, 1)),
  target_role   TEXT    NOT NULL CHECK (target_role IN ('leader', 'follower')),  -- leader: 최애 리더 · follower: 최애 팔뤄
  target_name   TEXT    NOT NULL,                          -- 입력한 표기 그대로 (앞뒤 공백 정리 후)
  target_key    TEXT    NOT NULL,                          -- 공백 제거 + 소문자 + NFKC 정규화 키 (같은 사람 집계용)
  message       TEXT    NOT NULL DEFAULT '',               -- 한 마디 (최대 300자, 빈 값 가능)
  created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_votes_role_key ON votes (target_role, target_key);
CREATE INDEX IF NOT EXISTS idx_votes_created  ON votes (created_at, id);

-- 2) 행사 설정 (key-value, 값은 JSON 텍스트)
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- 기본 설정 (관리자 페이지에서 그대로 바꿀 수 있습니다)
INSERT OR IGNORE INTO settings (key, value) VALUES
  ('title',     '"연말파티 어워즈"'),
  ('subtitle',  '"올해의 최애 리더 · 팔뤄 투표"'),
  ('notice',    '""'),
  ('open',      'true'),
  ('updatedAt', '""');

-- 같은 DB를 다시 세팅해야 할 때(투표 내역을 지우고 새로 시작):
-- DROP TABLE IF EXISTS votes;
