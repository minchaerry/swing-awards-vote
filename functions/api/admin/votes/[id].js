// DELETE /api/admin/votes/:id — 이상 투표·테스트 투표 삭제
import { json, fail } from '../../../_lib/http.js';
import { requireAdmin } from '../../../_lib/auth.js';

function parseId(params) {
  const raw = params && params.id;
  if (!/^\d+$/.test(String(raw || ''))) return null;
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export async function onRequestDelete({ request, env, params }) {
  if (!env.DB) {
    return fail('서버 설정 오류: D1 바인딩(DB)이 연결되지 않았어요.', 500, { code: 'db_not_bound' });
  }
  const admin = await requireAdmin(request, env);
  if (!admin) return fail('관리자 로그인이 필요해요.', 401, { code: 'unauthorized' });

  const id = parseId(params);
  if (!id) return fail('투표 번호가 올바르지 않아요.', 400);

  try {
    const existing = await env.DB.prepare('SELECT id FROM votes WHERE id = ?').bind(id).first();
    if (!existing) return fail('투표 내역을 찾을 수 없어요.', 404, { code: 'not_found' });
    await env.DB.prepare('DELETE FROM votes WHERE id = ?').bind(id).run();
    return json({ ok: true, id: id });
  } catch (err) {
    return fail('투표를 삭제하지 못했어요.', 500, { code: 'delete_failed' });
  }
}
