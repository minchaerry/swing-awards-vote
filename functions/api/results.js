// GET /api/results — 실시간 랭킹 + 한 마디 피드
import { json, fail } from '../_lib/http.js';
import { getSettings, toPublicSettings } from '../_lib/settings.js';
import { aggregateVotes, toPublicResults, VOTE_COLUMNS } from '../_lib/votes.js';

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
    const aggregated = aggregateVotes(rows, settings.aliases);
    // 공개 결과에는 닉네임 첫 글자만 남기고 나머지는 모자이크 처리 + 후보 키는 익명 해시로 내려보낸다.
    // (설정 응답에는 aliases를 절대 포함하지 않는다 — 별칭 규칙이 새어나가면 닉네임 정체가 드러난다)
    const publicResults = toPublicResults(aggregated);
    return json({
      ok: true,
      settings: toPublicSettings(settings),
      totals: publicResults.totals,
      rankings: publicResults.rankings,
      messages: publicResults.messages,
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
