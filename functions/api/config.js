// GET /api/config — 공개 투표 설정 + 누적 투표 수
import { json, fail } from '../_lib/http.js';
import { getSettings, getVoteCount } from '../_lib/settings.js';

export async function onRequestGet({ env }) {
  if (!env.DB) {
    return fail('서버 설정 오류: D1 바인딩(DB)이 연결되지 않았어요.', 500, { code: 'db_not_bound' });
  }
  try {
    const settings = await getSettings(env);
    const totalVotes = await getVoteCount(env);
    return json({
      ok: true,
      settings: settings,
      totalVotes: totalVotes,
      serverTime: new Date().toISOString(),
    });
  } catch (err) {
    return fail(
      '투표 설정을 불러오지 못했어요. schema.sql이 D1에 적용됐는지 확인해 주세요.',
      500,
      { code: 'config_failed' }
    );
  }
}
