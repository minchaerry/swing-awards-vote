// API 검증: 실제 Pages Functions 핸들러를 node:sqlite(D1 어댑터)로 실행
// 실행: node tests/api.test.mjs
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createD1 } from './d1.mjs';

import * as configApi from '../functions/api/config.js';
import * as votesApi from '../functions/api/votes.js';
import * as resultsApi from '../functions/api/results.js';
import * as loginApi from '../functions/api/admin/login.js';
import * as logoutApi from '../functions/api/admin/logout.js';
import * as adminConfigApi from '../functions/api/admin/config.js';
import * as adminVotesApi from '../functions/api/admin/votes/index.js';
import * as adminVoteIdApi from '../functions/api/admin/votes/[id].js';
import { normalizeKey, tidyName, tidyMessage, maskName, maskedName, publicKey, parseAliases, aggregateVotes } from '../functions/_lib/votes.js';
import { coerceSettings } from '../functions/_lib/settings.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA_PATH = path.resolve(__dirname, '..', 'schema.sql');

let passCount = 0;
const failures = [];

async function test(name, fn) {
  try {
    await fn();
    passCount += 1;
    console.log('  ✔ ' + name);
  } catch (err) {
    failures.push({ name, err });
    console.log('  ✘ ' + name + '\n      ' + (err && err.stack ? err.stack.split('\n').slice(0, 4).join('\n      ') : err));
  }
}

function makeRequest(method, urlPath, options = {}) {
  const headers = {};
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  if (options.cookie) headers.cookie = options.cookie;
  const init = { method, headers };
  if (options.body !== undefined) {
    init.body = typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
  }
  return new Request((options.origin || 'https://awards.test') + urlPath, init);
}

async function call(handler, method, urlPath, options = {}) {
  const res = await handler({
    request: makeRequest(method, urlPath, options),
    env: options.env,
    params: options.params || {},
  });
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch (e) {
    data = text;
  }
  return { status: res.status, data, headers: res.headers };
}

function cookiePair(res) {
  const raw = res.headers.get('set-cookie') || '';
  return raw.split(';')[0];
}

async function main() {
  console.log('\n[1] 정규화 유틸 (target_key)');
  await test('공백을 모두 제거하고 소문자로 묶는다', () => {
    assert.equal(normalizeKey(' 스윙 보리 '), '스윙보리');
    assert.equal(normalizeKey('스윙보리'), '스윙보리');
    assert.equal(normalizeKey('SWING Bori'), 'swingbori');
    assert.equal(normalizeKey('Luna'), normalizeKey('luna'));
    assert.equal(normalizeKey('ＬＵＮＡ'), 'luna'); // 전각 → 반각(NFKC)
    assert.equal(normalizeKey('스윙\u200B보리'), '스윙보리'); // 제로폭 문자 제거
  });
  await test('tidyName / tidyMessage 정리', () => {
    assert.equal(tidyName('  스윙   걸  '), '스윙 걸');
    assert.equal(tidyMessage('  첫 줄  \r\n\r\n\r\n둘째 줄 \n'), '첫 줄\n\n둘째 줄');
  });
  await test('maskName: 첫 글자만 공개 + 나머지 글자 수만큼 마스킹', () => {
    assert.deepEqual(maskName('스윙보리'), { first: '스', maskCount: 3 });
    assert.equal(maskedName('스윙보리'), '스●●●');
    assert.deepEqual(maskName('  스윙보리  '), { first: '스', maskCount: 3 });
    assert.deepEqual(maskName('스윙 보리'), { first: '스', maskCount: 4 }); // 내부 공백 포함 글자 수 그대로
    assert.equal(maskedName('Lindy루나'), 'L●●●●●●'); // 7글자 → 첫 글자 + 6칸
    // 1글자 닉네임은 첫 글자만 (가릴 나머지가 없음)
    assert.deepEqual(maskName('보'), { first: '보', maskCount: 0 });
    assert.equal(maskedName('보'), '보');
    // 이모지도 코드포인트 단위로 한 글자
    assert.equal(maskedName('🌙달'), '🌙●');
    assert.deepEqual(maskName(''), { first: '', maskCount: 0 });
  });
  await test('예전 기본 설정(시드)은 공식 포스터 카피로 옮겨지고, 사용자 지정 값은 그대로', () => {
    const legacy = coerceSettings({ title: '연말파티 어워즈', subtitle: '올해의 최애 리더 · 팔뤄 투표', notice: '', open: true });
    assert.equal(legacy.title, '스프 어워드');
    assert.equal(legacy.subtitle, '최애 리더 · 팔뤄 투표');
    const custom = coerceSettings({ title: '우리 팀 시상식', subtitle: '올해의 리더 뽑기', notice: '', open: true });
    assert.equal(custom.title, '우리 팀 시상식');
    assert.equal(custom.subtitle, '올해의 리더 뽑기');
  });
  await test('publicKey: 닉네임을 드러내지 않는 안정적인 익명 키', () => {
    assert.notEqual(publicKey('스윙보리'), '스윙보리');
    assert.equal(publicKey('스윙보리'), publicKey('스윙보리'));
    assert.notEqual(publicKey('스윙보리'), publicKey('피쉬테일'));
    assert.match(publicKey('스윙보리'), /^c[0-9a-z]+$/);
  });

  const env = {
    DB: createD1(SCHEMA_PATH),
    ADMIN_PASSWORD: 'test-pass-1234',
    TOKEN_SECRET: 'unit-test-secret',
  };

  console.log('\n[2] GET /api/config + 초기 상태');
  await test('기본 설정과 총 투표 수 0을 돌려준다', async () => {
    const res = await call(configApi.onRequestGet, 'GET', '/api/config', { env });
    assert.equal(res.status, 200);
    assert.equal(res.data.ok, true);
    assert.equal(res.data.settings.title, '스프 어워드');
    assert.equal(res.data.settings.subtitle, '최애 리더 · 팔뤄 투표');
    assert.equal(res.data.settings.open, true);
    assert.equal(res.data.settings.notice, '');
    assert.equal(res.data.totalVotes, 0);
  });
  await test('빈 결과: 랭킹/메시지가 비어 있고 totals는 0', async () => {
    const res = await call(resultsApi.onRequestGet, 'GET', '/api/results', { env });
    assert.equal(res.status, 200);
    assert.deepEqual(res.data.totals, { total: 0, leader: 0, follower: 0, messages: 0 });
    assert.deepEqual(res.data.rankings, { leader: [], follower: [] });
    assert.deepEqual(res.data.messages, []);
  });

  console.log('\n[3] POST /api/votes 유효성 검사');
  await test('빈 본문 → 닉네임 오류 (field voterName)', async () => {
    const res = await call(votesApi.onRequestPost, 'POST', '/api/votes', { env, body: {} });
    assert.equal(res.status, 400);
    assert.equal(res.data.field, 'voterName');
    assert.equal(res.data.error, '닉네임을 적어주세요.');
  });
  await test('익명이 아니고 닉네임 공백만 → 400', async () => {
    const res = await call(votesApi.onRequestPost, 'POST', '/api/votes', {
      env,
      body: { isAnonymous: false, voterName: '   ', targetRole: 'leader', targetName: '스윙보리' },
    });
    assert.equal(res.status, 400);
    assert.equal(res.data.field, 'voterName');
  });
  await test('닉네임 20자 초과 → 400', async () => {
    const res = await call(votesApi.onRequestPost, 'POST', '/api/votes', {
      env,
      body: { isAnonymous: false, voterName: '가'.repeat(21), targetRole: 'leader', targetName: '스윙보리' },
    });
    assert.equal(res.status, 400);
    assert.equal(res.data.field, 'voterName');
  });
  await test('역할 누락/오값 → 400 targetRole', async () => {
    let res = await call(votesApi.onRequestPost, 'POST', '/api/votes', {
      env,
      body: { isAnonymous: true, targetRole: '', targetName: '스윙보리' },
    });
    assert.equal(res.status, 400);
    assert.equal(res.data.field, 'targetRole');
    res = await call(votesApi.onRequestPost, 'POST', '/api/votes', {
      env,
      body: { isAnonymous: true, targetRole: 'star', targetName: '스윙보리' },
    });
    assert.equal(res.status, 400);
    assert.equal(res.data.field, 'targetRole');
  });
  await test('최애 닉네임 누락/공백만 → 400 targetName', async () => {
    const res = await call(votesApi.onRequestPost, 'POST', '/api/votes', {
      env,
      body: { isAnonymous: true, targetRole: 'leader', targetName: '   ' },
    });
    assert.equal(res.status, 400);
    assert.equal(res.data.field, 'targetName');
  });
  await test('최애 닉네임 30자 초과 → 400 targetName', async () => {
    const res = await call(votesApi.onRequestPost, 'POST', '/api/votes', {
      env,
      body: { isAnonymous: true, targetRole: 'leader', targetName: '가'.repeat(31) },
    });
    assert.equal(res.status, 400);
    assert.equal(res.data.field, 'targetName');
  });
  await test('한 마디 300자 초과 → 400 message', async () => {
    const res = await call(votesApi.onRequestPost, 'POST', '/api/votes', {
      env,
      body: { isAnonymous: true, targetRole: 'leader', targetName: '스윙보리', message: '가'.repeat(301) },
    });
    assert.equal(res.status, 400);
    assert.equal(res.data.field, 'message');
  });
  await test('isAnonymous 이상한 값 → 400 isAnonymous', async () => {
    const res = await call(votesApi.onRequestPost, 'POST', '/api/votes', {
      env,
      body: { isAnonymous: 'maybe', voterName: '누구', targetRole: 'leader', targetName: '스윙보리' },
    });
    assert.equal(res.status, 400);
    assert.equal(res.data.field, 'isAnonymous');
  });
  await test('잘못된 JSON / 배열 / 20KB 초과 본문 → 400', async () => {
    let res = await call(votesApi.onRequestPost, 'POST', '/api/votes', { env, body: '{bad json' });
    assert.equal(res.status, 400);
    res = await call(votesApi.onRequestPost, 'POST', '/api/votes', { env, body: '[]' });
    assert.equal(res.status, 400);
    res = await call(votesApi.onRequestPost, 'POST', '/api/votes', {
      env,
      body: { isAnonymous: true, targetRole: 'leader', targetName: '스윙보리', message: 'a'.repeat(21000) },
    });
    assert.equal(res.status, 400);
  });
  await test('실패한 요청들은 DB에 저장되지 않는다 (총 0표 유지)', async () => {
    const res = await call(configApi.onRequestGet, 'GET', '/api/config', { env });
    assert.equal(res.data.totalVotes, 0);
  });

  console.log('\n[4] 투표 저장 · 익명/닉네임 배타성 · 정규화 집계');

  const sampleVotes = [
    // 1: 닉네임 + 리더 (앞뒤 공백 정리)
    { voterName: '  스윙걸 ', isAnonymous: false, targetRole: 'leader', targetName: '스윙보리', message: '최고의 리더! 🥂' },
    // 2: 익명 + 팔뤄 (닉네임을 보내도 무시되고 '익명'으로 저장돼야 함), 한 마디 없음
    { voterName: '무시될이름', isAnonymous: true, targetRole: 'follower', targetName: '피쉬테일', message: '' },
    // 3: 중간 공백이 있는 '스윙 보리' → 같은 target_key
    { voterName: '재즈캣', isAnonymous: false, targetRole: 'leader', targetName: ' 스윙 보리  ', message: '리드 멋져요' },
    // 4: 익명 + 리더 · '스윙보리' (대표 표기 2회 vs 1회)
    { voterName: 'x', isAnonymous: true, targetRole: 'leader', targetName: '스윙보리', message: '항상 멋져요' },
    // 5: 대소문자 다른 Lindy루나 / lindy루나 → 같은 target_key
    { voterName: '루나', isAnonymous: false, targetRole: 'leader', targetName: 'Lindy루나', message: '같이 춤춰요' },
    { voterName: '찰스턴', isAnonymous: false, targetRole: 'leader', targetName: 'lindy루나 ', message: '올해의 리더' },
    // 7: 팔뤄 '피쉬 테일' (공백 차이), 한 마디 없음
    { voterName: '익명아님', isAnonymous: false, targetRole: 'follower', targetName: '피쉬 테일', message: '' },
    // 8: 익명 + 팔뤄 '피쉬테일'
    { voterName: '익명투표', isAnonymous: true, targetRole: 'follower', targetName: '피쉬테일', message: '완벽한 스텝' },
  ];

  const ids = [];
  for (let i = 0; i < sampleVotes.length; i++) {
    const res = await call(votesApi.onRequestPost, 'POST', '/api/votes', { env, body: sampleVotes[i] });
    assert.equal(res.status, 201, 'vote ' + (i + 1) + ' status');
    assert.equal(res.data.ok, true);
    ids.push(res.data.vote.id);
  }

  await test('201 응답: 1번은 닉네임 공백 정리, 2번은 익명으로 강제 저장', async () => {
    const row1 = await env.DB.prepare('SELECT * FROM votes WHERE id = ?').bind(ids[0]).first();
    assert.equal(row1.voter_name, '스윙걸');
    assert.equal(row1.is_anonymous, 0);
    assert.equal(row1.target_key, '스윙보리');
    const row2 = await env.DB.prepare('SELECT * FROM votes WHERE id = ?').bind(ids[1]).first();
    assert.equal(row2.voter_name, '익명');
    assert.equal(row2.is_anonymous, 1);
    assert.equal(row2.target_name, '피쉬테일');
    assert.equal(row2.target_key, '피쉬테일');
    assert.equal(row2.message, '');
    const row3 = await env.DB.prepare('SELECT * FROM votes WHERE id = ?').bind(ids[2]).first();
    assert.equal(row3.target_name, '스윙 보리');
    assert.equal(row3.target_key, '스윙보리');
    for (const id of ids) assert.ok(Number.isInteger(id) && id > 0);
  });

  await test('GET /api/config 총투표 수 8', async () => {
    const res = await call(configApi.onRequestGet, 'GET', '/api/config', { env });
    assert.equal(res.data.totalVotes, 8);
  });

  let results;
  await test('GET /api/results KPI 합계', async () => {
    const res = await call(resultsApi.onRequestGet, 'GET', '/api/results', { env });
    assert.equal(res.status, 200);
    results = res.data;
    assert.deepEqual(results.totals, { total: 8, leader: 5, follower: 3, messages: 6 });
  });

  await test('리더 랭킹: 공백/대소문자 차이를 묶고 가장 많이 쓴 표기를 대표로 (공개 응답은 마스킹)', async () => {
    const leader = results.rankings.leader;
    assert.equal(leader.length, 2);
    assert.equal(leader[0].key, publicKey('스윙보리'));
    assert.notEqual(leader[0].key, '스윙보리');
    // '스윙보리' 2회 vs '스윙 보리' 1회 → 대표 표기 '스윙보리' 4글자 → 첫 글자 + 3칸
    assert.equal(leader[0].name, undefined);
    assert.equal('name' in leader[0], false);
    assert.equal(leader[0].nameFirst, '스');
    assert.equal(leader[0].nameMaskCount, 3);
    assert.equal(leader[0].nameMasked, '스●●●');
    assert.equal(leader[0].count, 3);
    assert.equal(leader[0].share, 60);
    assert.equal(leader[0].rank, 1);
    assert.equal(leader[0].role, 'leader');
    assert.equal(leader[1].key, publicKey('lindy루나'));
    assert.equal(leader[1].nameFirst, 'L'); // 동률 1:1 → 먼저 쓰인 표기 'Lindy루나'
    assert.equal(leader[1].nameMasked, 'L●●●●●●');
    assert.equal(leader[1].count, 2);
    assert.equal(leader[1].share, 40);
  });

  await test('팔뤄 랭킹: 공백 차이를 묶어 3표 (공개 응답은 마스킹)', async () => {
    const follower = results.rankings.follower;
    assert.equal(follower.length, 1);
    assert.equal(follower[0].key, publicKey('피쉬테일'));
    assert.equal(follower[0].nameFirst, '피');
    assert.equal(follower[0].nameMaskCount, 3);
    assert.equal(follower[0].nameMasked, '피●●●');
    assert.equal(follower[0].count, 3);
    assert.equal(follower[0].share, 100);
    assert.equal(follower[0].role, 'follower');
  });

  await test('공개 랭킹은 리더·팔뤄로만 분리 — 섞인 all 랭킹 없음 · 비율은 각자의 총 표 기준', async () => {
    assert.equal('all' in results.rankings, false);
    assert.deepEqual(Object.keys(results.rankings).sort(), ['follower', 'leader']);
    // 리더: 3/5 = 60%, 2/5 = 40% · 팔뤄: 3/3 = 100% (전체 8표 기준이 아님)
    assert.equal(results.rankings.leader[0].share, 60);
    assert.equal(results.rankings.leader[1].share, 40);
    assert.equal(results.rankings.follower[0].share, 100);
    assert.equal(results.rankings.leader.length, 2);
    assert.equal(results.rankings.follower.length, 1);
  });

  await test('한 마디 피드: 메시지 있는 표만, 최신순, 받는 사람도 마스킹 + 같은 익명 키', async () => {
    const msgs = results.messages;
    assert.equal(msgs.length, 6);
    assert.deepEqual(
      msgs.map((m) => m.id),
      [ids[7], ids[5], ids[4], ids[3], ids[2], ids[0]]
    );
    // 3번 표('스윙 보리')도 대표 표기 기준 마스킹 '스●●●' + 랭킹과 같은 키
    const m3 = msgs.find((m) => m.id === ids[2]);
    assert.equal(m3.targetName, undefined);
    assert.equal('targetName' in m3, false);
    assert.equal(m3.targetNameMasked, '스●●●');
    assert.equal(m3.targetNameFirst, '스');
    assert.equal(m3.targetNameMaskCount, 3);
    assert.equal(m3.targetKey, results.rankings.leader[0].key);
    assert.equal(m3.targetRole, 'leader');
    assert.equal(m3.voterName, '재즈캣');
    assert.equal(m3.isAnonymous, false);
    // 발신자 닉네임·본문은 그대로 보여 준다
    assert.equal(m3.message, '리드 멋져요');
    // 익명 표
    const m4 = msgs.find((m) => m.id === ids[3]);
    assert.equal(m4.voterName, '익명');
    assert.equal(m4.isAnonymous, true);
    // 6번 표('lindy루나')도 'Lindy루나' 기준 마스킹
    const m6 = msgs.find((m) => m.id === ids[5]);
    assert.equal(m6.targetNameMasked, 'L●●●●●●');
    assert.equal(m6.targetKey, results.rankings.leader[1].key);
    // 한 마디 없는 표(2,7번)는 메시지 피드에 없음
    assert.ok(!msgs.some((m) => m.id === ids[1] || m.id === ids[6]));
  });

  await test('공개 결과 JSON 전체에 원본 최애 닉네임이 섞이지 않는다', () => {
    const raw = JSON.stringify(results);
    for (const secret of ['스윙보리', '스윙 보리', '피쉬테일', '피쉬 테일', 'Lindy루나', 'lindy루나', '린디']) {
      assert.ok(!raw.includes(secret), '원본 닉네임 노출: ' + secret);
    }
    // 모든 키는 익명 해시 형식 + 이름 원본 필드 없음
    for (const tab of ['leader', 'follower']) {
      for (const entry of results.rankings[tab]) {
        assert.match(entry.key, /^c[0-9a-z]+$/);
        assert.equal('name' in entry, false);
        assert.equal(entry.nameMasked, entry.nameFirst + '●'.repeat(entry.nameMaskCount));
      }
    }
    for (const m of results.messages) {
      assert.match(m.targetKey, /^c[0-9a-z]+$/);
      assert.equal('targetName' in m, false);
      assert.equal(m.targetNameMasked, m.targetNameFirst + '●'.repeat(m.targetNameMaskCount));
    }
    // 같은 후보는 랭킹·메시지에서 같은 키
    for (const m of results.messages) {
      const list = results.rankings[m.targetRole] || [];
      assert.ok(list.some((e) => e.key === m.targetKey), '메시지 대상 키가 랭킹과 일치');
    }
  });

  await test('각 역할 필터 합계가 총계와 일치 (리더 5표 + 팔뤄 3표 = 8표)', () => {
    const sum = (list) => list.reduce((acc, e) => acc + e.count, 0);
    assert.equal(sum(results.rankings.leader), results.totals.leader);
    assert.equal(sum(results.rankings.follower), results.totals.follower);
    assert.equal(sum(results.rankings.leader) + sum(results.rankings.follower), results.totals.total);
  });

  console.log('\n[4-1] 중복 · 다중 투표 방지 (쿠키 av_voted · 닉네임 중복 · 익명)');

  const dupEnv = {
    DB: createD1(SCHEMA_PATH),
    ADMIN_PASSWORD: 'test-pass-1234',
    TOKEN_SECRET: 'unit-test-secret',
  };

  await test('투표 성공 응답에 1인 1표 쿠키 av_voted (Path=/ · Max-Age=2592000 · HttpOnly · SameSite=Lax · HTTPS는 Secure)', async () => {
    const res = await call(votesApi.onRequestPost, 'POST', '/api/votes', {
      env: dupEnv,
      body: { voterName: '스윙걸', isAnonymous: false, targetRole: 'leader', targetName: '스윙보리', message: '첫 표' },
    });
    assert.equal(res.status, 201);
    const raw = res.headers.get('set-cookie') || '';
    assert.match(raw, /^av_voted=[^;]+/);
    assert.ok(raw.includes('Path=/'));
    assert.ok(raw.includes('Max-Age=2592000'));
    assert.ok(raw.includes('HttpOnly'));
    assert.ok(raw.includes('SameSite=Lax'));
    assert.ok(raw.includes('Secure'), 'HTTPS 요청에는 Secure가 붙어야 함');
    // 반대로 로컬 http 요청에는 Secure를 붙이지 않는다
    const httpRes = await call(votesApi.onRequestPost, 'POST', '/api/votes', {
      env: dupEnv,
      origin: 'http://127.0.0.1:8791',
      body: { isAnonymous: true, targetRole: 'follower', targetName: '피쉬테일', message: 'http 테스트' },
    });
    assert.equal(httpRes.status, 201);
    const httpRaw = httpRes.headers.get('set-cookie') || '';
    assert.match(httpRaw, /^av_voted=[^;]+/);
    assert.ok(!httpRaw.includes('Secure'), 'http 요청에는 Secure가 붙으면 안 됨');
  });

  await test('av_voted 쿠키가 붙은 재투표 → 409 already_voted (본문 검증보다 먼저 차단)', async () => {
    const before = await call(configApi.onRequestGet, 'GET', '/api/config', { env: dupEnv });
    assert.equal(before.data.totalVotes, 2);
    const res = await call(votesApi.onRequestPost, 'POST', '/api/votes', {
      env: dupEnv,
      cookie: 'av_voted=some-token',
      body: { voterName: '다른사람', isAnonymous: false, targetRole: 'leader', targetName: '스윙보리', message: '두 번째 표' },
    });
    assert.equal(res.status, 409);
    assert.equal(res.data.code, 'already_voted');
    assert.equal(res.data.error, '이미 투표하셨어요. 한 사람당 한 표만 가능해요.');
    // 빈 본문이어도 쿠키가 있으면 already_voted
    const res2 = await call(votesApi.onRequestPost, 'POST', '/api/votes', {
      env: dupEnv,
      cookie: 'av_voted=some-token',
      body: {},
    });
    assert.equal(res2.status, 409);
    assert.equal(res2.data.code, 'already_voted');
    const after = await call(configApi.onRequestGet, 'GET', '/api/config', { env: dupEnv });
    assert.equal(after.data.totalVotes, 2);
  });

  await test('동일 비익명 닉네임(공백·대소문자 변형 포함) 재투표 → 409 duplicate_voter_name', async () => {
    for (const voterName of ['스윙걸', ' 스윙 걸 ', '스윙\u200B걸']) {
      const res = await call(votesApi.onRequestPost, 'POST', '/api/votes', {
        env: dupEnv,
        body: { voterName, isAnonymous: false, targetRole: 'follower', targetName: '피쉬테일', message: '닉네임 중복' },
      });
      assert.equal(res.status, 409, voterName);
      assert.equal(res.data.code, 'duplicate_voter_name');
      assert.equal(res.data.error, '이미 투표한 닉네임이에요. 한 사람당 한 표만 가능해요!');
      assert.equal(res.data.field, 'voterName');
    }
    // 대소문자 변형: Luna로 먼저 투표 → 'luna'/'LUNA' 재투표 차단
    const first = await call(votesApi.onRequestPost, 'POST', '/api/votes', {
      env: dupEnv,
      body: { voterName: 'Luna', isAnonymous: false, targetRole: 'leader', targetName: '린디루나', message: '첫 표' },
    });
    assert.equal(first.status, 201);
    for (const voterName of ['luna', 'LUNA', ' Lu Na ']) {
      const res = await call(votesApi.onRequestPost, 'POST', '/api/votes', {
        env: dupEnv,
        body: { voterName, isAnonymous: false, targetRole: 'leader', targetName: '린디루나' },
      });
      assert.equal(res.status, 409, voterName);
      assert.equal(res.data.code, 'duplicate_voter_name');
    }
  });

  await test('익명 투표 여러 명은 닉네임 중복 검사 없이 각자 가능 (쿠키 없는 브라우저 기준)', async () => {
    const a = await call(votesApi.onRequestPost, 'POST', '/api/votes', {
      env: dupEnv,
      body: { isAnonymous: true, targetRole: 'follower', targetName: '피쉬테일', message: '익명 1' },
    });
    assert.equal(a.status, 201);
    const b = await call(votesApi.onRequestPost, 'POST', '/api/votes', {
      env: dupEnv,
      body: { voterName: '익명', isAnonymous: true, targetRole: 'follower', targetName: '피쉬테일', message: '익명 2' },
    });
    assert.equal(b.status, 201);
    const cfg = await call(configApi.onRequestGet, 'GET', '/api/config', { env: dupEnv });
    assert.equal(cfg.data.totalVotes, 5); // 스윙걸 + 익명(http) + Luna + 익명 2명
  });

  await test('서로 다른 닉네임은 각자 한 표씩 가능 (쿠키 없으면 통과)', async () => {
    const res = await call(votesApi.onRequestPost, 'POST', '/api/votes', {
      env: dupEnv,
      body: { voterName: '재즈캣', isAnonymous: false, targetRole: 'leader', targetName: '스윙보리', message: '새 사람' },
    });
    assert.equal(res.status, 201);
  });

  await test('GET /api/config alreadyVoted: 쿠키 없으면 false · av_voted 쿠키 있으면 true', async () => {
    const none = await call(configApi.onRequestGet, 'GET', '/api/config', { env: dupEnv });
    assert.equal(none.status, 200);
    assert.equal(none.data.alreadyVoted, false);
    const voted = await call(configApi.onRequestGet, 'GET', '/api/config', { env: dupEnv, cookie: 'av_voted=some-token' });
    assert.equal(voted.status, 200);
    assert.equal(voted.data.alreadyVoted, true);
    // 빈 값 쿠키는 투표한 것으로 치지 않는다
    const empty = await call(configApi.onRequestGet, 'GET', '/api/config', { env: dupEnv, cookie: 'av_voted=' });
    assert.equal(empty.data.alreadyVoted, false);
  });

  console.log('\n[5] 관리자 인증 · 내역 · 설정 · 삭제');

  let adminCookie = '';

  await test('로그인: 틀린 비밀번호 401 / 빈 비밀번호 400', async () => {
    let res = await call(loginApi.onRequestPost, 'POST', '/api/admin/login', {
      env,
      body: { password: 'wrong-password' },
    });
    assert.equal(res.status, 401);
    assert.equal(res.data.field, 'password');
    res = await call(loginApi.onRequestPost, 'POST', '/api/admin/login', { env, body: { password: '' } });
    assert.equal(res.status, 400);
  });

  await test('로그인: 맞는 비밀번호 → HttpOnly · Secure · SameSite=Strict 쿠키', async () => {
    const res = await call(loginApi.onRequestPost, 'POST', '/api/admin/login', {
      env,
      body: { password: 'test-pass-1234' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.ok, true);
    const raw = res.headers.get('set-cookie') || '';
    assert.ok(raw.includes('av_admin='));
    assert.ok(raw.includes('HttpOnly'));
    assert.ok(raw.includes('Secure'));
    assert.ok(raw.includes('SameSite=Strict'));
    adminCookie = cookiePair(res);
    assert.ok(adminCookie.startsWith('av_admin='));
  });

  await test('관리자 내역: 쿠키 없음/위조 쿠키 → 401', async () => {
    let res = await call(adminVotesApi.onRequestGet, 'GET', '/api/admin/votes', { env });
    assert.equal(res.status, 401);
    assert.equal(res.data.code, 'unauthorized');
    res = await call(adminVotesApi.onRequestGet, 'GET', '/api/admin/votes', {
      env,
      cookie: 'av_admin=abc.def',
    });
    assert.equal(res.status, 401);
  });

  await test('관리자 내역: 8건 최신순 + 익명은 이름 대신 익명으로 · 최애 실명은 그대로', async () => {
    const res = await call(adminVotesApi.onRequestGet, 'GET', '/api/admin/votes', { env, cookie: adminCookie });
    assert.equal(res.status, 200);
    assert.equal(res.data.votes.length, 8);
    assert.equal(res.data.votes[0].id, ids[7]);
    assert.equal(res.data.votes[0].isAnonymous, true);
    assert.equal(res.data.votes[0].voterName, '익명');
    // 사회자 시상식용: 관리자 응답은 최애 원본 닉네임 그대로
    assert.equal(res.data.votes[0].targetName, '피쉬테일');
    assert.equal(res.data.votes[7].targetName, '스윙보리');
    assert.equal(res.data.rankings.all[0].name, '스윙보리');
    assert.equal(res.data.rankings.leader[1].name, 'Lindy루나');
    assert.equal(res.data.rankings.follower[0].name, '피쉬테일');
    assert.deepEqual(res.data.totals, { total: 8, leader: 5, follower: 3, messages: 6 });
    assert.equal(res.data.settings.title, '스프 어워드');
  });

  await test('설정 변경: 타이틀/부제/공지 저장 → 공개 config·results에 반영', async () => {
    let res = await call(adminConfigApi.onRequestPut, 'PUT', '/api/admin/config', {
      env,
      cookie: adminCookie,
      body: {
        title: '2026 스윙프렌즈 연말파티',
        subtitle: '최애 리더 · 팔뤄 시상식',
        notice: '23:00에 투표를 마감하고 시상식이 시작돼요!',
      },
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.settings.title, '2026 스윙프렌즈 연말파티');
    assert.equal(res.data.settings.subtitle, '최애 리더 · 팔뤄 시상식');
    assert.equal(res.data.settings.notice, '23:00에 투표를 마감하고 시상식이 시작돼요!');
    assert.equal(res.data.settings.open, true);

    const cfg = await call(configApi.onRequestGet, 'GET', '/api/config', { env });
    assert.equal(cfg.data.settings.title, '2026 스윙프렌즈 연말파티');
    const resultsRes = await call(resultsApi.onRequestGet, 'GET', '/api/results', { env });
    assert.equal(resultsRes.data.settings.notice, '23:00에 투표를 마감하고 시상식이 시작돼요!');
  });

  await test('설정 변경: 잘못된 값들은 400', async () => {
    let res = await call(adminConfigApi.onRequestPut, 'PUT', '/api/admin/config', {
      env,
      cookie: adminCookie,
      body: {},
    });
    assert.equal(res.status, 400);
    res = await call(adminConfigApi.onRequestPut, 'PUT', '/api/admin/config', {
      env,
      cookie: adminCookie,
      body: { title: '   ' },
    });
    assert.equal(res.status, 400);
    assert.equal(res.data.field, 'title');
    res = await call(adminConfigApi.onRequestPut, 'PUT', '/api/admin/config', {
      env,
      cookie: adminCookie,
      body: { title: '가'.repeat(61) },
    });
    assert.equal(res.status, 400);
    res = await call(adminConfigApi.onRequestPut, 'PUT', '/api/admin/config', {
      env,
      cookie: adminCookie,
      body: { open: 'maybe' },
    });
    assert.equal(res.status, 400);
    assert.equal(res.data.field, 'open');
    res = await call(adminConfigApi.onRequestPut, 'PUT', '/api/admin/config', {
      env,
      cookie: adminCookie,
      body: { notice: '가'.repeat(301) },
    });
    assert.equal(res.status, 400);
    assert.equal(res.data.field, 'notice');
  });

  await test('설정 변경: 쿠키 없으면 401', async () => {
    const res = await call(adminConfigApi.onRequestPut, 'PUT', '/api/admin/config', {
      env,
      body: { open: false },
    });
    assert.equal(res.status, 401);
  });

  await test('투표 닫기 → 새 투표 403 votes_closed, 결과는 계속 조회 가능', async () => {
    let res = await call(adminConfigApi.onRequestPut, 'PUT', '/api/admin/config', {
      env,
      cookie: adminCookie,
      body: { open: false },
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.settings.open, false);

    res = await call(votesApi.onRequestPost, 'POST', '/api/votes', {
      env,
      body: { isAnonymous: true, targetRole: 'leader', targetName: '아무개', message: '닫힘 테스트' },
    });
    assert.equal(res.status, 403);
    assert.equal(res.data.code, 'votes_closed');

    const resultsRes = await call(resultsApi.onRequestGet, 'GET', '/api/results', { env });
    assert.equal(resultsRes.status, 200);
    assert.equal(resultsRes.data.settings.open, false);
    assert.equal(resultsRes.data.totals.total, 8);
  });

  await test('투표 다시 열기 → 새 투표 201', async () => {
    let res = await call(adminConfigApi.onRequestPut, 'PUT', '/api/admin/config', {
      env,
      cookie: adminCookie,
      body: { open: true },
    });
    assert.equal(res.data.settings.open, true);
    res = await call(votesApi.onRequestPost, 'POST', '/api/votes', {
      env,
      body: { voterName: '바운스', isAnonymous: false, targetRole: 'leader', targetName: '스윙보리', message: '다시 열림!' },
    });
    assert.equal(res.status, 201);
    assert.equal(res.data.vote.id, 9);
  });

  await test('삭제: 쿠키 없음 401 / 잘못된 id 400 / 없는 id 404 / 성공 200', async () => {
    let res = await call(adminVoteIdApi.onRequestDelete, 'DELETE', '/api/admin/votes/9', {
      env,
      params: { id: '9' },
    });
    assert.equal(res.status, 401);
    res = await call(adminVoteIdApi.onRequestDelete, 'DELETE', '/api/admin/votes/abc', {
      env,
      cookie: adminCookie,
      params: { id: 'abc' },
    });
    assert.equal(res.status, 400);
    res = await call(adminVoteIdApi.onRequestDelete, 'DELETE', '/api/admin/votes/9999', {
      env,
      cookie: adminCookie,
      params: { id: '9999' },
    });
    assert.equal(res.status, 404);

    res = await call(adminVoteIdApi.onRequestDelete, 'DELETE', '/api/admin/votes/9', {
      env,
      cookie: adminCookie,
      params: { id: '9' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.id, 9);

    res = await call(adminVoteIdApi.onRequestDelete, 'DELETE', '/api/admin/votes/9', {
      env,
      cookie: adminCookie,
      params: { id: '9' },
    });
    assert.equal(res.status, 404);

    const resultsRes = await call(resultsApi.onRequestGet, 'GET', '/api/results', { env });
    assert.equal(resultsRes.data.totals.total, 8);
  });

  await test('로그아웃: 쿠키 삭제 헤더(Max-Age=0)', async () => {
    const res = await call(logoutApi.onRequestPost, 'POST', '/api/admin/logout', { env, cookie: adminCookie });
    assert.equal(res.status, 200);
    const raw = res.headers.get('set-cookie') || '';
    assert.ok(raw.includes('Max-Age=0'));
    assert.ok(raw.includes('av_admin='));
  });

  console.log('\n[6] 환경 변수 누락 · 바인딩 오류');
  await test('DB 바인딩 없음 → 공개 API 모두 500 db_not_bound', async () => {
    const noDb = { ADMIN_PASSWORD: 'x' };
    let res = await call(configApi.onRequestGet, 'GET', '/api/config', { env: noDb });
    assert.equal(res.status, 500);
    assert.equal(res.data.code, 'db_not_bound');
    res = await call(resultsApi.onRequestGet, 'GET', '/api/results', { env: noDb });
    assert.equal(res.status, 500);
    assert.equal(res.data.code, 'db_not_bound');
    res = await call(votesApi.onRequestPost, 'POST', '/api/votes', {
      env: noDb,
      body: { isAnonymous: true, targetRole: 'leader', targetName: '누구' },
    });
    assert.equal(res.status, 500);
    assert.equal(res.data.code, 'db_not_bound');
  });
  await test('ADMIN_PASSWORD 없음 → 로그인 500 admin_password_missing', async () => {
    const noPw = { DB: createD1(SCHEMA_PATH) };
    const res = await call(loginApi.onRequestPost, 'POST', '/api/admin/login', {
      env: noPw,
      body: { password: 'anything' },
    });
    assert.equal(res.status, 500);
    assert.equal(res.data.code, 'admin_password_missing');
  });

  console.log('\n[7] 같은 사람 합치기 (별칭 aliases)');

  await test('parseAliases: "대표 = 별명1, 별명2" 형식 · 주석/빈 줄/잘못된 줄 무시 · 전각 구분자', () => {
    const map = parseAliases(
      '# 별칭 주석\n' +
        '\n' +
        '기업사장 = 기사, 사장님\n' +
        '= 이름없음\n' +
        '별칭 없는 줄\n' +
        '대표 = , ,\n' +
        'Boss＝보스 # 인라인 주석\n' +
        '사장님 = 사장\n'
    );
    assert.deepEqual(map.get('기업사장'), { canonicalName: '기업사장', canonicalKey: '기업사장' });
    assert.deepEqual(map.get('기사'), { canonicalName: '기업사장', canonicalKey: '기업사장' });
    assert.deepEqual(map.get('사장님'), { canonicalName: '기업사장', canonicalKey: '기업사장' });
    assert.deepEqual(map.get('사장'), { canonicalName: '기업사장', canonicalKey: '기업사장' }); // 체인도 대표 하나로
    assert.deepEqual(map.get('보스'), { canonicalName: 'Boss', canonicalKey: 'boss' });
    assert.deepEqual(map.get('boss'), { canonicalName: 'Boss', canonicalKey: 'boss' });
    assert.equal(map.has('이름없음'), false);
    assert.equal(map.has('별칭없는줄'), false);
    // 체인: A = B, B = C → A/B/C 모두 A
    const chain = parseAliases('A = B\nB = C');
    for (const k of ['a', 'b', 'c']) {
      assert.deepEqual(chain.get(k), { canonicalName: 'A', canonicalKey: 'a' });
    }
    // 순환 참조도 무한 루프 없이 일관된 대표로
    const cycle = parseAliases('A = B\nB = A');
    assert.deepEqual(cycle.get('a'), { canonicalName: 'A', canonicalKey: 'a' });
    assert.deepEqual(cycle.get('b'), { canonicalName: 'A', canonicalKey: 'a' });
    // 중복 별명은 먼저 적은 줄이 우선
    const dup = parseAliases('A = X\nB = X');
    assert.deepEqual(dup.get('x'), { canonicalName: 'A', canonicalKey: 'a' });
    // 빈 텍스트
    assert.equal(parseAliases('').size, 0);
    assert.equal(parseAliases(null).size, 0);
  });

  await test('aggregateVotes: 별칭 텍스트로 대표 키에 합산 · 역할(리더/팔뤄) 분리는 유지', () => {
    const rows = [
      { id: 1, is_anonymous: 1, voter_name: '익명', target_role: 'leader', target_name: '기업사장', target_key: '기업사장', message: '리더 최고', created_at: '2026-12-30T00:00:01Z' },
      { id: 2, is_anonymous: 1, voter_name: '익명', target_role: 'leader', target_name: '기사', target_key: '기사', message: '멋져요', created_at: '2026-12-30T00:00:02Z' },
      { id: 3, is_anonymous: 1, voter_name: '익명', target_role: 'follower', target_name: '기사', target_key: '기사', message: '팔뤄도', created_at: '2026-12-30T00:00:03Z' },
    ];
    const agg = aggregateVotes(rows, '기업사장 = 기사');
    assert.equal(agg.rankings.leader.length, 1);
    assert.equal(agg.rankings.leader[0].name, '기업사장');
    assert.equal(agg.rankings.leader[0].key, '기업사장');
    assert.equal(agg.rankings.leader[0].count, 2);
    assert.equal(agg.rankings.follower.length, 1);
    assert.equal(agg.rankings.follower[0].name, '기업사장');
    assert.equal(agg.rankings.follower[0].count, 1);
    assert.ok(agg.messages.every((m) => m.targetKey === '기업사장' && m.targetName === '기업사장'));
    // 별칭 없으면 기존처럼 따로 집계
    const plain = aggregateVotes(rows, '');
    assert.equal(plain.rankings.leader.length, 2);
    assert.equal(plain.rankings.leader[0].count, 1);
  });

  const aliasEnv = {
    DB: createD1(SCHEMA_PATH),
    ADMIN_PASSWORD: 'test-pass-1234',
    TOKEN_SECRET: 'unit-test-secret',
  };
  let aliasAdminCookie = '';
  const aliasIds = [];

  await test('별칭 환경 준비: 관리자 로그인 + 기업사장/기사 리더·팔뤄 표 4건', async () => {
    const login = await call(loginApi.onRequestPost, 'POST', '/api/admin/login', {
      env: aliasEnv,
      body: { password: 'test-pass-1234' },
    });
    assert.equal(login.status, 200);
    aliasAdminCookie = cookiePair(login);
    const inputs = [
      { isAnonymous: true, targetRole: 'leader', targetName: '기업사장', message: '최고의 리더!' },
      { isAnonymous: true, targetRole: 'leader', targetName: '기사', message: '멋져요' },
      { isAnonymous: true, targetRole: 'follower', targetName: '기업사장', message: '팔뤄로도 좋아요' },
      { isAnonymous: true, targetRole: 'follower', targetName: '기사', message: '' },
    ];
    for (const body of inputs) {
      const res = await call(votesApi.onRequestPost, 'POST', '/api/votes', { env: aliasEnv, body });
      assert.equal(res.status, 201);
      aliasIds.push(res.data.vote.id);
    }
  });

  await test('별칭 저장: PUT /api/admin/config { aliases } → 관리자 응답에 저장, 잘못된 형식 400', async () => {
    let res = await call(adminConfigApi.onRequestPut, 'PUT', '/api/admin/config', {
      env: aliasEnv,
      cookie: aliasAdminCookie,
      body: { aliases: '기업사장 = 기사' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.settings.aliases, '기업사장 = 기사');

    // 잘못된 타입/과도한 길이 → 400 field aliases
    res = await call(adminConfigApi.onRequestPut, 'PUT', '/api/admin/config', {
      env: aliasEnv,
      cookie: aliasAdminCookie,
      body: { aliases: ['기업사장 = 기사'] },
    });
    assert.equal(res.status, 400);
    assert.equal(res.data.field, 'aliases');
    res = await call(adminConfigApi.onRequestPut, 'PUT', '/api/admin/config', {
      env: aliasEnv,
      cookie: aliasAdminCookie,
      body: { aliases: '가'.repeat(4001) },
    });
    assert.equal(res.status, 400);
    assert.equal(res.data.field, 'aliases');
    // 쿠키 없으면 401
    res = await call(adminConfigApi.onRequestPut, 'PUT', '/api/admin/config', {
      env: aliasEnv,
      body: { aliases: '기업사장 = 기사' },
    });
    assert.equal(res.status, 401);
  });

  await test('기업사장 1표 + 기사 1표 → 공개 결과에서 기●●● 2표로 합산 (리더/팔뤄 각각)', async () => {
    const res = await call(resultsApi.onRequestGet, 'GET', '/api/results', { env: aliasEnv });
    assert.equal(res.status, 200);
    const leader = res.data.rankings.leader;
    const follower = res.data.rankings.follower;
    assert.equal(leader.length, 1);
    assert.equal(leader[0].nameMasked, '기●●●');
    assert.equal(leader[0].nameFirst, '기');
    assert.equal(leader[0].nameMaskCount, 3);
    assert.equal(leader[0].count, 2);
    assert.equal(leader[0].share, 100);
    assert.equal(leader[0].key, publicKey('기업사장'));
    assert.equal(follower.length, 1);
    assert.equal(follower[0].nameMasked, '기●●●');
    assert.equal(follower[0].count, 2);
    assert.equal(follower[0].key, publicKey('기업사장'));
    assert.deepEqual(res.data.totals, { total: 4, leader: 2, follower: 2, messages: 3 });
    // 한 마디도 대표 닉네임 기준 마스킹 + 랭킹과 같은 익명 키로 묶인다
    assert.equal(res.data.messages.length, 3);
    for (const m of res.data.messages) {
      assert.equal(m.targetNameMasked, '기●●●');
      assert.equal(m.targetKey, publicKey('기업사장'));
      assert.equal('targetName' in m, false);
    }
  });

  await test('공개 GET /api/config · GET /api/results 응답에 별칭 규칙·원본 닉네임·aliases가 절대 없다', async () => {
    const cfg = await call(configApi.onRequestGet, 'GET', '/api/config', { env: aliasEnv });
    assert.equal(cfg.status, 200);
    assert.equal('aliases' in cfg.data.settings, false);
    const res = await call(resultsApi.onRequestGet, 'GET', '/api/results', { env: aliasEnv });
    assert.equal('aliases' in res.data.settings, false);
    const raw = JSON.stringify(cfg.data) + '\n' + JSON.stringify(res.data);
    for (const secret of ['기업사장', '기사', 'aliases', 'canonical', '대표']) {
      assert.ok(!raw.includes(secret), '공개 응답 노출: ' + secret);
    }
  });

  await test('관리자 API: 원본 표기(기사)는 그대로 + canonicalName(기업사장) 유지 · rankings는 대표로 합산', async () => {
    const res = await call(adminVotesApi.onRequestGet, 'GET', '/api/admin/votes', {
      env: aliasEnv,
      cookie: aliasAdminCookie,
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.settings.aliases, '기업사장 = 기사');
    const voteOf = (id) => res.data.votes.find((v) => v.id === id);
    assert.equal(voteOf(aliasIds[0]).targetName, '기업사장');
    assert.equal(voteOf(aliasIds[0]).canonicalName, '기업사장');
    assert.equal(voteOf(aliasIds[1]).targetName, '기사');
    assert.equal(voteOf(aliasIds[1]).canonicalName, '기업사장');
    assert.equal(voteOf(aliasIds[2]).targetName, '기업사장');
    assert.equal(voteOf(aliasIds[3]).targetName, '기사');
    assert.equal(voteOf(aliasIds[3]).canonicalName, '기업사장');
    assert.equal(res.data.votes.length, 4);
    assert.equal(res.data.rankings.leader.length, 1);
    assert.equal(res.data.rankings.leader[0].name, '기업사장');
    assert.equal(res.data.rankings.leader[0].count, 2);
    assert.equal(res.data.rankings.follower[0].name, '기업사장');
    assert.equal(res.data.rankings.follower[0].count, 2);
  });

  await test('다중 별명(기업사장 = 기사, 사장님) + 공백/대소문자 변형 합산 + 주석/잘못된 줄 안전 무시', async () => {
    const aliasText = [
      '# 별칭 설정',
      '기업사장 = 기사, 사장님',
      '',
      '= 기사2',
      '잘못된 줄',
      'Boss = 보스',
    ].join('\n');
    let res = await call(adminConfigApi.onRequestPut, 'PUT', '/api/admin/config', {
      env: aliasEnv,
      cookie: aliasAdminCookie,
      body: { aliases: aliasText },
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.settings.aliases, aliasText);

    const extra = [
      { isAnonymous: true, targetRole: 'leader', targetName: ' 사장님 ', message: '' },
      { isAnonymous: true, targetRole: 'leader', targetName: '사장님', message: '' },
      { isAnonymous: true, targetRole: 'leader', targetName: '기업 사장', message: '' }, // 공백 변형 (이미 같은 키)
      { isAnonymous: true, targetRole: 'leader', targetName: 'BOSS', message: '' }, // 대소문자 변형
      { isAnonymous: true, targetRole: 'leader', targetName: '보스', message: '' },
    ];
    for (const body of extra) {
      const r = await call(votesApi.onRequestPost, 'POST', '/api/votes', { env: aliasEnv, body });
      assert.equal(r.status, 201);
    }
    // 리더: 기업사장 5표 (기업사장·기사·사장님·사장님·기업 사장) · Boss 2표 (BOSS·보스)
    res = await call(resultsApi.onRequestGet, 'GET', '/api/results', { env: aliasEnv });
    const leader = res.data.rankings.leader;
    assert.equal(leader.length, 2);
    assert.equal(leader[0].nameMasked, '기●●●');
    assert.equal(leader[0].count, 5);
    assert.equal(leader[0].share, 71.4);
    assert.equal(leader[0].key, publicKey('기업사장'));
    assert.equal(leader[1].nameMasked, 'B●●●'); // 'Boss' 4글자 → 첫 글자 + 3칸
    assert.equal(leader[1].count, 2);
    assert.equal(leader[1].share, 28.6);
    assert.equal(leader[1].key, publicKey('boss'));
    // 팔뤄: 기업사장 2표 그대로
    assert.equal(res.data.rankings.follower.length, 1);
    assert.equal(res.data.rankings.follower[0].count, 2);
    assert.deepEqual(res.data.totals, { total: 9, leader: 7, follower: 2, messages: 3 });
    // 공개 응답 어디에도 원본 표기·별칭 텍스트가 없다
    const rawResults = JSON.stringify(res.data);
    for (const secret of ['기업사장', '기사', '사장님', '기업 사장', 'BOSS', '보스', 'Boss', 'aliases']) {
      assert.ok(!rawResults.includes(secret), '공개 응답 노출: ' + secret);
    }
  });

  await test('별칭을 비우면(aliases: "") 원래 표기별로 다시 따로 집계된다', async () => {
    const res = await call(adminConfigApi.onRequestPut, 'PUT', '/api/admin/config', {
      env: aliasEnv,
      cookie: aliasAdminCookie,
      body: { aliases: '   ' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.settings.aliases, '');
    const resultsRes = await call(resultsApi.onRequestGet, 'GET', '/api/results', { env: aliasEnv });
    const leader = resultsRes.data.rankings.leader;
    assert.ok(leader.length > 2, '별칭 해제 후 표기별로 분리되어야 함');
    const totalCount = leader.reduce((acc, e) => acc + e.count, 0);
    assert.equal(totalCount, 7);
    const admin = await call(adminVotesApi.onRequestGet, 'GET', '/api/admin/votes', {
      env: aliasEnv,
      cookie: aliasAdminCookie,
    });
    const voteJisa = admin.data.votes.find((v) => v.targetName === '기사');
    assert.equal(voteJisa.canonicalName, '기사');
    const voteBoss = admin.data.votes.find((v) => v.targetName === 'BOSS');
    assert.equal(voteBoss.canonicalName, 'BOSS');
  });

  console.log('\n[8] 관리자 전용 투표 직접 추가 (POST /api/admin/votes)');

  const adminAddEnv = {
    DB: createD1(SCHEMA_PATH),
    ADMIN_PASSWORD: 'test-pass-1234',
    TOKEN_SECRET: 'unit-test-secret',
  };
  const addLogin = await call(loginApi.onRequestPost, 'POST', '/api/admin/login', {
    env: adminAddEnv,
    body: { password: 'test-pass-1234' },
  });
  const addAdminCookie = cookiePair(addLogin);

  await test('미인증 POST /api/admin/votes → 401 (쿠키 없음/위조 모두 차단 · DB에 저장 안 됨)', async () => {
    let res = await call(adminVotesApi.onRequestPost, 'POST', '/api/admin/votes', {
      env: adminAddEnv,
      body: { isAnonymous: true, targetRole: 'leader', targetName: '스윙보리' },
    });
    assert.equal(res.status, 401);
    assert.equal(res.data.code, 'unauthorized');
    res = await call(adminVotesApi.onRequestPost, 'POST', '/api/admin/votes', {
      env: adminAddEnv,
      cookie: 'av_admin=abc.def',
      body: { isAnonymous: true, targetRole: 'leader', targetName: '스윙보리' },
    });
    assert.equal(res.status, 401);
    res = await call(adminVotesApi.onRequestPost, 'POST', '/api/admin/votes', {
      env: adminAddEnv,
      cookie: 'av_voted=some-token',
      body: { isAnonymous: true, targetRole: 'leader', targetName: '스윙보리' },
    });
    assert.equal(res.status, 401);
    const admin = await call(adminVotesApi.onRequestGet, 'GET', '/api/admin/votes', {
      env: adminAddEnv,
      cookie: addAdminCookie,
    });
    assert.equal(admin.data.votes.length, 0); // 미인증 요청은 한 건도 저장되지 않음
  });

  await test('인증된 관리자: 같은 닉네임·같은 최애로 연속 2회 추가 → 201 · 쿠키(av_voted) 무시 · Set-Cookie 없음', async () => {
    const first = await call(adminVotesApi.onRequestPost, 'POST', '/api/admin/votes', {
      env: adminAddEnv,
      cookie: addAdminCookie,
      body: {
        isAnonymous: false,
        voterName: '중복테스터',
        targetRole: 'leader',
        targetName: '스윙보리',
        message: '첫 표',
      },
    });
    assert.equal(first.status, 201);
    assert.equal(first.data.ok, true);
    assert.equal(first.data.vote.voterName, '중복테스터');
    assert.equal(first.data.vote.isAnonymous, false);
    assert.equal(first.data.vote.targetRole, 'leader');
    assert.equal(first.data.vote.roleLabel, '리더');
    assert.equal(first.data.vote.targetName, '스윙보리');
    assert.equal(first.data.vote.targetKey, '스윙보리');
    assert.equal(first.data.vote.message, '첫 표');
    assert.ok(Number(first.data.vote.id) > 0);
    assert.ok(first.data.vote.createdAt);
    assert.equal(first.headers.get('set-cookie'), null, '관리자 추가는 av_voted 쿠키를 발급하면 안 됨');

    // 이미 av_voted 쿠키가 있는 브라우저 상태 + 같은 닉네임으로 한 번 더
    const second = await call(adminVotesApi.onRequestPost, 'POST', '/api/admin/votes', {
      env: adminAddEnv,
      cookie: 'av_voted=already-voted-token; ' + addAdminCookie,
      body: {
        isAnonymous: false,
        voterName: '중복테스터',
        targetRole: 'leader',
        targetName: '스윙보리',
        message: '두 번째 표',
      },
    });
    assert.equal(second.status, 201);
    assert.ok(Number(second.data.vote.id) > Number(first.data.vote.id));
    assert.equal(second.headers.get('set-cookie'), null);

    const admin = await call(adminVotesApi.onRequestGet, 'GET', '/api/admin/votes', {
      env: adminAddEnv,
      cookie: addAdminCookie,
    });
    assert.equal(admin.data.votes.length, 2);
    assert.equal(admin.data.votes.filter((v) => v.voterName === '중복테스터').length, 2);
    assert.equal(admin.data.totals.total, 2);
    assert.equal(admin.data.totals.leader, 2);
  });

  await test('투표 마감(open:false) 상태에서도 관리자 추가는 201 · 일반 /api/votes는 403', async () => {
    const close = await call(adminConfigApi.onRequestPut, 'PUT', '/api/admin/config', {
      env: adminAddEnv,
      cookie: addAdminCookie,
      body: { open: false },
    });
    assert.equal(close.status, 200);
    assert.equal(close.data.settings.open, false);

    const regular = await call(votesApi.onRequestPost, 'POST', '/api/votes', {
      env: adminAddEnv,
      body: { isAnonymous: true, targetRole: 'leader', targetName: '스윙보리' },
    });
    assert.equal(regular.status, 403);
    assert.equal(regular.data.code, 'votes_closed');

    const added = await call(adminVotesApi.onRequestPost, 'POST', '/api/admin/votes', {
      env: adminAddEnv,
      cookie: addAdminCookie,
      body: { isAnonymous: true, targetRole: 'follower', targetName: '피쉬테일', message: '마감 중 추가' },
    });
    assert.equal(added.status, 201);
    assert.equal(added.data.vote.voterName, '익명');
    assert.equal(added.data.vote.isAnonymous, true);
    assert.equal(added.data.vote.roleLabel, '팔뤄');

    const reopen = await call(adminConfigApi.onRequestPut, 'PUT', '/api/admin/config', {
      env: adminAddEnv,
      cookie: addAdminCookie,
      body: { open: true },
    });
    assert.equal(reopen.status, 200);
    assert.equal(reopen.data.settings.open, true);
  });

  await test('관리자 추가 입력 검증: 일반 투표와 같은 규칙(닉네임 필수·길이·역할·최애·한 마디)', async () => {
    const cases = [
      [{}, 400, 'voterName'],
      [{ isAnonymous: false, voterName: '   ', targetRole: 'leader', targetName: '스윙보리' }, 400, 'voterName'],
      [{ isAnonymous: false, voterName: '가'.repeat(21), targetRole: 'leader', targetName: '스윙보리' }, 400, 'voterName'],
      [{ isAnonymous: true, targetRole: 'star', targetName: '스윙보리' }, 400, 'targetRole'],
      [{ isAnonymous: true, targetRole: 'leader', targetName: '   ' }, 400, 'targetName'],
      [{ isAnonymous: true, targetRole: 'leader', targetName: '가'.repeat(31) }, 400, 'targetName'],
      [{ isAnonymous: true, targetRole: 'leader', targetName: '스윙보리', message: '가'.repeat(301) }, 400, 'message'],
      [{ isAnonymous: 'maybe', voterName: '누구', targetRole: 'leader', targetName: '스윙보리' }, 400, 'isAnonymous'],
    ];
    for (const [body, status, field] of cases) {
      const res = await call(adminVotesApi.onRequestPost, 'POST', '/api/admin/votes', {
        env: adminAddEnv,
        cookie: addAdminCookie,
        body,
      });
      assert.equal(res.status, status, JSON.stringify(body));
      assert.equal(res.data.field, field, JSON.stringify(body));
    }
    const bad = await call(adminVotesApi.onRequestPost, 'POST', '/api/admin/votes', {
      env: adminAddEnv,
      cookie: addAdminCookie,
      body: '{not-json',
    });
    assert.equal(bad.status, 400);
    const admin = await call(adminVotesApi.onRequestGet, 'GET', '/api/admin/votes', {
      env: adminAddEnv,
      cookie: addAdminCookie,
    });
    assert.equal(admin.data.votes.length, 3); // 검증 오류는 저장되지 않음
  });

  await test('추가 직후 /api/results 반영: 모자이크 + 별칭 합산까지 그대로 집계', async () => {
    const cfg = await call(adminConfigApi.onRequestPut, 'PUT', '/api/admin/config', {
      env: adminAddEnv,
      cookie: addAdminCookie,
      body: { aliases: '스윙보리 = 보리' },
    });
    assert.equal(cfg.status, 200);
    for (const body of [
      { isAnonymous: true, targetRole: 'leader', targetName: '보리' },
      { isAnonymous: false, voterName: '대리입력', targetRole: 'leader', targetName: '보리', message: '' },
    ]) {
      const res = await call(adminVotesApi.onRequestPost, 'POST', '/api/admin/votes', {
        env: adminAddEnv,
        cookie: addAdminCookie,
        body,
      });
      assert.equal(res.status, 201);
    }
    const res = await call(resultsApi.onRequestGet, 'GET', '/api/results', { env: adminAddEnv });
    assert.equal(res.status, 200);
    assert.deepEqual(res.data.totals, { total: 5, leader: 4, follower: 1, messages: 3 });
    const leader = res.data.rankings.leader;
    assert.equal(leader.length, 1);
    assert.equal(leader[0].nameMasked, '스●●●');
    assert.equal(leader[0].nameFirst, '스');
    assert.equal(leader[0].nameMaskCount, 3);
    assert.equal(leader[0].count, 4); // 중복테스터 2표 + 보리 2표 → 별칭으로 스윙보리 4표
    assert.equal(leader[0].share, 100);
    assert.equal(leader[0].key, publicKey('스윙보리'));
    assert.equal(leader[0].name, undefined);
    assert.equal(res.data.rankings.follower[0].nameMasked, '피●●●');
    assert.equal(res.data.rankings.follower[0].count, 1);
    const raw = JSON.stringify(res.data);
    for (const secret of ['스윙보리', '보리', '피쉬테일', 'aliases']) {
      assert.ok(!raw.includes(secret), '공개 응답 노출: ' + secret);
    }
  });

  await test('일반 POST /api/votes의 중복 차단은 여전히 409 (닉네임 중복 · av_voted 쿠키)', async () => {
    const dupName = await call(votesApi.onRequestPost, 'POST', '/api/votes', {
      env: adminAddEnv,
      body: { isAnonymous: false, voterName: '중복테스터', targetRole: 'leader', targetName: '스윙보리' },
    });
    assert.equal(dupName.status, 409);
    assert.equal(dupName.data.code, 'duplicate_voter_name');
    assert.equal(dupName.data.field, 'voterName');

    const votedCookie = await call(votesApi.onRequestPost, 'POST', '/api/votes', {
      env: adminAddEnv,
      cookie: 'av_voted=some-token',
      body: { voterName: '새닉네임', isAnonymous: false, targetRole: 'leader', targetName: '스윙보리' },
    });
    assert.equal(votedCookie.status, 409);
    assert.equal(votedCookie.data.code, 'already_voted');

    // 일반 투표는 여전히 쿠키를 발급하고 새 닉네임 1표를 접수한다
    const normal = await call(votesApi.onRequestPost, 'POST', '/api/votes', {
      env: adminAddEnv,
      body: { voterName: '일반참가자', isAnonymous: false, targetRole: 'follower', targetName: '피쉬테일' },
    });
    assert.equal(normal.status, 201);
    assert.match(normal.headers.get('set-cookie') || '', /^av_voted=/);
    const resultsRes = await call(resultsApi.onRequestGet, 'GET', '/api/results', { env: adminAddEnv });
    assert.equal(resultsRes.data.totals.total, 6);
    assert.equal(resultsRes.data.totals.follower, 2);
  });

  console.log('\n════════════════════════════════════════');
  console.log('API 테스트 결과: ' + passCount + ' 통과 · ' + failures.length + ' 실패');
  if (failures.length > 0) {
    console.log('실패 목록:');
    for (const f of failures) console.log(' - ' + f.name);
    process.exit(1);
  }
  console.log('ALL API TESTS PASSED');
}

main().catch((err) => {
  console.error('UNEXPECTED ERROR', err);
  process.exit(1);
});
