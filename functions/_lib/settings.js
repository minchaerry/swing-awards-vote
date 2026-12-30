// 어워즈 설정 기본값 · 읽기/쓰기 · 투표 수 집계

export const DEFAULT_SETTINGS = {
  title: '스프 어워드',
  subtitle: '최애 리더 · 팔뤄 투표',
  notice: '',
  open: true,
};

// 예전 기본값(초기 시드) — 저장돼 있으면 공식 포스터 카피로 옮긴다.
export const LEGACY_DEFAULTS = {
  title: '연말파티 어워즈',
  subtitle: '올해의 최애 리더 · 팔뤄 투표',
};

export const SETTING_KEYS = Object.keys(DEFAULT_SETTINGS);

function parseStored(value, fallback) {
  if (value === null || value === undefined) return fallback;
  try {
    const parsed = JSON.parse(value);
    if (parsed === null || parsed === undefined) return fallback;
    return parsed;
  } catch (e) {
    return value;
  }
}

function toBool(value, fallback) {
  if (value === true || value === 'true' || value === 1 || value === '1') return true;
  if (value === false || value === 'false' || value === 0 || value === '0') return false;
  return fallback;
}

export function coerceSettings(raw) {
  const src = raw || {};
  const merged = {};
  SETTING_KEYS.forEach(function (key) {
    merged[key] = src[key] !== undefined && src[key] !== null ? src[key] : DEFAULT_SETTINGS[key];
  });
  let title = String(merged.title).replace(/\s+/g, ' ').trim().slice(0, 60);
  let subtitle = String(merged.subtitle).replace(/\s+/g, ' ').trim().slice(0, 80);
  if (title === LEGACY_DEFAULTS.title) title = DEFAULT_SETTINGS.title;
  if (subtitle === LEGACY_DEFAULTS.subtitle) subtitle = DEFAULT_SETTINGS.subtitle;
  return {
    title: title || DEFAULT_SETTINGS.title,
    subtitle: subtitle || DEFAULT_SETTINGS.subtitle,
    notice: String(merged.notice || '').trim().slice(0, 300),
    open: toBool(merged.open, true),
  };
}

export async function getSettings(env) {
  const result = await env.DB.prepare('SELECT key, value FROM settings').all();
  const raw = {};
  const rows = (result && result.results) || [];
  rows.forEach(function (row) {
    raw[row.key] = parseStored(row.value, undefined);
  });
  return coerceSettings(raw);
}

export async function saveSettings(env, patch) {
  const nowIso = new Date().toISOString();
  const payload = Object.assign({}, patch, { updatedAt: nowIso });
  const statements = Object.keys(payload).map(function (key) {
    return env.DB
      .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .bind(key, JSON.stringify(payload[key]));
  });
  if (statements.length > 0) {
    if (typeof env.DB.batch === 'function') {
      await env.DB.batch(statements);
    } else {
      for (let i = 0; i < statements.length; i++) await statements[i].run();
    }
  }
  return getSettings(env);
}

export async function getVoteCount(env) {
  const row = await env.DB.prepare('SELECT COUNT(*) AS total FROM votes').first();
  return row ? Number(row.total) || 0 : 0;
}
