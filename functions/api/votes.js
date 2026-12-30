// POST /api/votes — 최애 리더 / 팔뤄 투표 1건 접수
import { json, fail, readJson } from '../_lib/http.js';
import { getSettings } from '../_lib/settings.js';
import {
  validateVoteInput,
  mapVoteRow,
  VOTE_COLUMNS,
  ROLE_LABELS,
} from '../_lib/votes.js';

export async function onRequestPost({ request, env }) {
  if (!env.DB) {
    return fail('서버 설정 오류: D1 바인딩(DB)이 연결되지 않았어요.', 500, { code: 'db_not_bound' });
  }
  const parsed = await readJson(request);
  if (parsed.error) return fail(parsed.error, 400);

  try {
    const settings = await getSettings(env);
    const check = validateVoteInput(parsed.data, settings);
    if (check.error) {
      const extra = {};
      if (check.field) extra.field = check.field;
      if (check.code) extra.code = check.code;
      return fail(check.error, check.status || 400, extra);
    }

    const value = check.value;
    const createdAt = new Date().toISOString();
    const result = await env.DB
      .prepare(
        'INSERT INTO votes (voter_name, is_anonymous, target_role, target_name, target_key, message, created_at) ' +
          'VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      .bind(
        value.voterName,
        value.isAnonymous ? 1 : 0,
        value.targetRole,
        value.targetName,
        value.targetKey,
        value.message,
        createdAt
      )
      .run();

    let id = result && result.meta && result.meta.last_row_id ? Number(result.meta.last_row_id) : null;
    let row = null;
    if (id) {
      row = await env.DB
        .prepare('SELECT ' + VOTE_COLUMNS + ' FROM votes WHERE id = ?')
        .bind(id)
        .first();
    }
    if (!row) {
      // last_row_id를 돌려주지 않는 드라이버를 위한 안전장치
      const lastRow = await env.DB.prepare('SELECT last_insert_rowid() AS id').first();
      id = lastRow ? Number(lastRow.id) : null;
      if (id) {
        row = await env.DB
          .prepare('SELECT ' + VOTE_COLUMNS + ' FROM votes WHERE id = ?')
          .bind(id)
          .first();
      }
    }
    if (!row) {
      return json({
        ok: true,
        vote: {
          id: id,
          voterName: value.voterName,
          isAnonymous: value.isAnonymous,
          targetRole: value.targetRole,
          roleLabel: ROLE_LABELS[value.targetRole],
          targetName: value.targetName,
          targetKey: value.targetKey,
          message: value.message,
          createdAt: createdAt,
        },
      }, 201);
    }
    return json({ ok: true, vote: mapVoteRow(row) }, 201);
  } catch (err) {
    return fail('투표를 저장하지 못했어요. 잠시 후 다시 시도해 주세요.', 500, { code: 'vote_failed' });
  }
}
