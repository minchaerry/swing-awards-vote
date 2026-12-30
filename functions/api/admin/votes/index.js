// GET /api/admin/votes — 진행자용 전체 투표 내역 + 통계 + 설정
import { json, fail } from '../../../_lib/http.js';
import { requireAdmin } from '../../../_lib/auth.js';
import { getSettings } from '../../../_lib/settings.js';
import { mapVoteRow, aggregateVotes, parseAliases, VOTE_COLUMNS } from '../../../_lib/votes.js';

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
