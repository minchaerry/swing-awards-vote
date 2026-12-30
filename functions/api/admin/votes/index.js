// GET  /api/admin/votes — 진행자용 전체 투표 내역 + 통계 + 설정
// POST /api/admin/votes — 진행자 전용 '투표 직접 추가' (관리자 인증 필수 · 중복 허용)
import { json, fail, readJson } from '../../../_lib/http.js';
import { requireAdmin } from '../../../_lib/auth.js';
import { getSettings } from '../../../_lib/settings.js';
import {
  mapVoteRow,
  aggregateVotes,
  parseAliases,
  validateVoteInput,
  VOTE_COLUMNS,
  ROLE_LABELS,
} from '../../../_lib/votes.js';

export async function onRequestGet({ request, env }) {
  if (!env.DB) {
    return fail('서버 설정 오류: D1 바인딩(DB)이 연결되지 않았어요.', 500, { code: 'db_not_bound' });
  }
  const admin = await requireAdmin(request, env);
  if (!admin) return fail('관리자 로그인이 필요해요.', 401, { code: 'unauthorized' });

  try {
    const settings = await getSettings(env);
    const query = await env.DB
      .prepare('SELECT ' + VOTE_COLUMNS + ' FROM votes ORDER BY created_at ASC, id ASC')
      .all();
    const rows = (query && query.results) || [];
    const aggregated = aggregateVotes(rows, settings.aliases);
    // 진행자 목록에는 원본 표기(targetName)를 그대로 두고, 별칭으로 합쳐진 상대 대표 닉네임(canonicalName)을 함께 알려 준다.
    const aliasMap = parseAliases(settings.aliases);
    const votes = rows
      .slice()
      .reverse()
      .map(function (row) {
        const vote = mapVoteRow(row);
        const hit = aliasMap.get(vote.targetKey);
        vote.canonicalName = hit ? hit.canonicalName : vote.targetName;
        return vote;
      });
    return json({
      ok: true,
      votes: votes,
      settings: settings,
      totals: aggregated.totals,
      rankings: aggregated.rankings,
      serverTime: new Date().toISOString(),
    });
  } catch (err) {
    return fail('투표 내역을 불러오지 못했어요.', 500, { code: 'list_failed' });
  }
}

// 관리자 전용 직접 추가.
// 일반 투표(POST /api/votes)와 달리:
//   · av_voted 쿠키를 검사하지 않고, 쿠키도 발급/변경하지 않는다.
//   · 닉네임 중복(duplicate_voter_name) 검사를 하지 않는다. (같은 사람이 여러 표 가능)
//   · 투표가 마감(open:false) 상태여도 추가할 수 있다.
// 입력값 정리·검증 규칙은 일반 투표와 같다.
export async function onRequestPost({ request, env }) {
  if (!env.DB) {
    return fail('서버 설정 오류: D1 바인딩(DB)이 연결되지 않았어요.', 500, { code: 'db_not_bound' });
  }
  const admin = await requireAdmin(request, env);
  if (!admin) return fail('관리자 로그인이 필요해요.', 401, { code: 'unauthorized' });

  const parsed = await readJson(request);
  if (parsed.error) return fail(parsed.error, 400);

  try {
    const settings = await getSettings(env);
    const check = validateVoteInput(parsed.data, settings, { allowClosed: true });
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
      return json(
        {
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
        },
        201
      );
    }
    // 관리자 추가는 av_voted 쿠키를 절대 건드리지 않는다 (Set-Cookie 없음)
    return json({ ok: true, vote: mapVoteRow(row) }, 201);
  } catch (err) {
    return fail('투표를 저장하지 못했어요. 잠시 후 다시 시도해 주세요.', 500, { code: 'vote_failed' });
  }
}
