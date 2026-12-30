// GET /api/config — 공개 투표 설정 + 누적 투표 수
import { json, fail, getCookie } from '../_lib/http.js';
import { getSettings, getVoteCount, toPublicSettings } from '../_lib/settings.js';

export const VOTED_COOKIE = 'av_voted';

export async function onRequestGet({ request, env }) {
  if (!env.DB) {
    return fail('서버 설정 오류: D1 바인딩(DB)이 연결되지 않았어요.', 500, { code: 'db_not_bound' });
  }
  try {
    const settings = await getSettings(env);
    const totalVotes = await getVoteCount(env);
    // 이 브라우저가 이미 투표했는지(av_voted 쿠키 존재 여부)를 페이지 로드 시 바로 알려 준다.
    const alreadyVoted = !!(request && getCookie(request, VOTED_COOKIE));
    return json({
      ok: true,
      settings: toPublicSettings(settings),
      totalVotes: totalVotes,
      alreadyVoted: alreadyVoted,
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
