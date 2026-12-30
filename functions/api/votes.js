// POST /api/votes — 최애 리더 / 팔뤄 투표 1건 접수
import { json, fail, readJson, getCookie } from '../_lib/http.js';
import { getSettings } from '../_lib/settings.js';
import {
  validateVoteInput,
  mapVoteRow,
  normalizeKey,
  VOTE_COLUMNS,
  ROLE_LABELS,
} from '../_lib/votes.js';

// 1인 1표 쿠키 (IP 차단 없음 — 같은 와이파이를 여러 명이 써도 각자 브라우저 기준으로 한 표씩)
export const VOTED_COOKIE = 'av_voted';
export const VOTED_MAX_AGE = 60 * 60 * 24 * 30; // 30일

export function makeVotedToken() {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch (e) {
    // 아래 fallback
  }
  return 'v' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
}

export function votedCookieHeader(request, token) {
  let secure = '';
  try {
    if (new URL(request.url).protocol === 'https:') secure = '; Secure';
  } catch (e) {
    // URL을 못 읽으면 Secure 없이
  }
  return (
    VOTED_COOKIE + '=' + token + '; Path=/; Max-Age=' + VOTED_MAX_AGE + '; HttpOnly; SameSite=Lax' + secure
  );
}

export async function onRequestPost({ request, env }) {
  if (!env.DB) {
    return fail('서버 설정 오류: D1 바인딩(DB)이 연결되지 않았어요.', 500, { code: 'db_not_bound' });
  }

  // 이미 이 브라우저로 투표한 기록이 있으면 거절 (쿠키 기반 · IP 기반 차단 아님)
  if (getCookie(request, VOTED_COOKIE)) {
    return fail('이미 투표하셨어요. 한 사람당 한 표만 가능해요.', 409, { code: 'already_voted' });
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

    // 닉네임으로 투표한 경우, 같은 닉네임(공백·대소문자·전각 변형 포함)으로 이미 투표했는지 확인
    // (익명 투표는 모두 '익명'으로 저장되므로 닉네임 중복 검사를 하지 않는다)
    if (!value.isAnonymous) {
      const voterKey = normalizeKey(value.voterName);
      const existing = await env.DB.prepare('SELECT voter_name FROM votes WHERE is_anonymous = 0').all();
      const rows = (existing && existing.results) || [];
      const duplicated = rows.some(function (row) {
        return normalizeKey(row.voter_name) === voterKey;
      });
      if (duplicated) {
        return fail('이미 투표한 닉네임이에요. 한 사람당 한 표만 가능해요!', 409, {
          code: 'duplicate_voter_name',
          field: 'voterName',
        });
      }
    }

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
    const cookieHeader = { 'set-cookie': votedCookieHeader(request, makeVotedToken()) };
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
      }, 201, cookieHeader);
    }
    return json({ ok: true, vote: mapVoteRow(row) }, 201, cookieHeader);
  } catch (err) {
    return fail('투표를 저장하지 못했어요. 잠시 후 다시 시도해 주세요.', 500, { code: 'vote_failed' });
  }
}
