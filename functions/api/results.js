// GET /api/results — 실시간 랭킹 + 한 마디 피드
import { json, fail } from '../_lib/http.js';
import { getSettings } from '../_lib/settings.js';
import { aggregateVotes, VOTE_COLUMNS } from '../_lib/votes.js';

export async function onRequestGet({ env }) {
  if (!env.DB) {
    return fail('서버 설정 오류: D1 바인딩(DB)이 연결되지 않았어요.', 500, { code: 'db_not_bound' });
  }
  try {
    const settings = await getSettings(env);
    const query = await env.DB
      .prepare('SELECT ' + VOTE_COLUMNS + ' FROM votes ORDER BY created_at ASC, id ASC')
      .all();
    const rows = (query && query.results) || [];
    const aggregated = aggregateVotes(rows);
    return json({
      ok: true,
      settings: settings,
      totals: aggregated.totals,
      rankings: aggregated.rankings,
      messages: aggregated.messages,
      serverTime: new Date().toISOString(),
    });
  } catch (err) {
    return fail(
      '결과를 불러오지 못했어요. schema.sql이 D1에 적용됐는지 확인해 주세요.',
      500,
      { code: 'results_failed' }
    );
  }
}
