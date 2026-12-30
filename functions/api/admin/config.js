// PUT /api/admin/config — 투표 열기/닫기 · 행사 타이틀/부제/공지 수정
import { json, fail, readJson } from '../../_lib/http.js';
import { requireAdmin } from '../../_lib/auth.js';
import { saveSettings, tidyAliases, ALIASES_MAX_LENGTH } from '../../_lib/settings.js';
import { tidyName, charLength } from '../../_lib/votes.js';

function has(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function strictBool(value) {
  if (value === true || value === 1 || value === '1' || value === 'true') return true;
  if (value === false || value === 0 || value === '0' || value === 'false') return false;
  return undefined;
}

export async function onRequestPut({ request, env }) {
  if (!env.DB) {
    return fail('서버 설정 오류: D1 바인딩(DB)이 연결되지 않았어요.', 500, { code: 'db_not_bound' });
  }
  const admin = await requireAdmin(request, env);
  if (!admin) return fail('관리자 로그인이 필요해요.', 401, { code: 'unauthorized' });

  const parsed = await readJson(request);
  if (parsed.error) return fail(parsed.error, 400);
  const body = parsed.data;
  const patch = {};

  if (has(body, 'title')) {
    const title = tidyName(body.title);
    if (!title) return fail('행사 타이틀을 입력해 주세요.', 400, { field: 'title' });
    if (charLength(title) > 60) return fail('타이틀은 60자까지 쓸 수 있어요.', 400, { field: 'title' });
    patch.title = title;
  }
  if (has(body, 'subtitle')) {
    const subtitle = tidyName(body.subtitle);
    if (!subtitle) return fail('부제를 입력해 주세요.', 400, { field: 'subtitle' });
    if (charLength(subtitle) > 80) return fail('부제는 80자까지 쓸 수 있어요.', 400, { field: 'subtitle' });
    patch.subtitle = subtitle;
  }
  if (has(body, 'notice')) {
    const notice = String(body.notice === null || body.notice === undefined ? '' : body.notice).trim();
    if (charLength(notice) > 300) return fail('공지는 300자까지 쓸 수 있어요.', 400, { field: 'notice' });
    patch.notice = notice;
  }
  if (has(body, 'open')) {
    const open = strictBool(body.open);
    if (open === undefined) return fail('open 값이 올바르지 않아요.', 400, { field: 'open' });
    patch.open = open;
  }
  if (has(body, 'aliases')) {
    if (body.aliases !== null && body.aliases !== undefined && typeof body.aliases !== 'string') {
      return fail('별칭 설정 형식이 올바르지 않아요.', 400, { field: 'aliases' });
    }
    const aliases = tidyAliases(body.aliases);
    if (charLength(aliases) > ALIASES_MAX_LENGTH) {
      return fail('별칭 설정은 ' + ALIASES_MAX_LENGTH + '자까지 쓸 수 있어요.', 400, { field: 'aliases' });
    }
    patch.aliases = aliases;
  }

  if (Object.keys(patch).length === 0) {
    return fail('바꿀 내용이 없어요.', 400);
  }

  try {
    const settings = await saveSettings(env, patch);
    return json({ ok: true, settings: settings, serverTime: new Date().toISOString() });
  } catch (err) {
    return fail('설정을 저장하지 못했어요.', 500, { code: 'save_failed' });
  }
}
