// 투표 입력 정리·검증 · 행 변환 · 랭킹/메시지 집계

export const ROLE_LABELS = { leader: '리더', follower: '팔뤄' };
export const ROLE_EMOJI = { leader: '👑', follower: '🌹' };
export const LIMITS = { voterName: 20, targetName: 30, message: 300 };

export const VOTE_COLUMNS =
  'id, voter_name, is_anonymous, target_role, target_name, target_key, message, created_at';

// 같은 사람을 가리키는 표기 차이(앞뒤·중간 공백, 영문 대소문자, 전각/반각)를 하나로 묶는 키
export function normalizeKey(name) {
  const base = String(name === null || name === undefined ? '' : name);
  const normalized = typeof base.normalize === 'function' ? base.normalize('NFKC') : base;
  return normalized.replace(/[\s\u200B-\u200D\uFEFF]+/g, '').toLowerCase();
}

// 닉네임 정리: 전각/반각 정규화, 보이지 않는 문자 제거, 연속 공백 하나로, 앞뒤 공백 제거
export function tidyName(value) {
  const base = String(value === null || value === undefined ? '' : value);
  const normalized = typeof base.normalize === 'function' ? base.normalize('NFKC') : base;
  return normalized
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// 한 마디 정리: 줄바꿈은 살리되 과한 빈 줄·공백만 정리
export function tidyMessage(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function charLength(value) {
  return Array.from(String(value === null || value === undefined ? '' : value)).length;
}

// ---------- 같은 사람 합치기 (별칭) ----------
// 별칭 설정 텍스트를 정규화 키 → { canonicalName, canonicalKey } 맵으로 바꾼다.
// · 한 줄에 하나: "대표닉네임 = 별명1, 별명2" (전각 '='·',' 포함, 앞뒤 공백 정리)
// · '#'으로 시작하는 주석 줄(또는 공백 뒤 # 주석)·빈 줄·'='가 없는 줄은 조용히 무시
// · 대표닉네임 키와 모든 별명 키가 같은 canonicalKey/canonicalName을 가리킨다
// · 체인(A = B, B = C)·중복은 하나의 대표로 합치고 순환 참조도 안전하게 처리한다
export function parseAliases(aliasText) {
  const map = new Map();
  if (aliasText instanceof Map) return aliasText;
  const text = String(aliasText === null || aliasText === undefined ? '' : aliasText);
  if (!text.trim()) return map;

  const canonByKey = new Map(); // key -> 왼쪽에 적힌 대표 표기
  const nameByKey = new Map(); // key -> 처음 본 표기
  const canonOrder = new Map(); // key -> 대표로 처음 선언된 순서
  const parent = new Map(); // 별명 key -> 대표 key (먼저 적은 줄이 우선)
  let order = 0;

  text.split(/\r\n?|\n/).forEach(function (rawLine) {
    let line = String(rawLine || '');
    if (line.trim().charAt(0) === '#') return;
    line = line.replace(/\s+#.*$/, '');
    const norm = typeof line.normalize === 'function' ? line.normalize('NFKC') : line;
    const eq = norm.indexOf('=');
    if (eq === -1) return;
    const canonicalName = tidyName(norm.slice(0, eq));
    const canonicalKey = normalizeKey(canonicalName);
    if (!canonicalKey) return;
    if (!canonByKey.has(canonicalKey)) {
      canonByKey.set(canonicalKey, canonicalName);
      canonOrder.set(canonicalKey, order++);
    }
    if (!nameByKey.has(canonicalKey)) nameByKey.set(canonicalKey, canonicalName);

    norm
      .slice(eq + 1)
      .split(',')
      .forEach(function (part) {
        const aliasName = tidyName(part);
        const aliasKey = normalizeKey(aliasName);
        if (!aliasKey || aliasKey === canonicalKey) return;
        if (!nameByKey.has(aliasKey)) nameByKey.set(aliasKey, aliasName);
        if (!parent.has(aliasKey)) parent.set(aliasKey, canonicalKey);
      });
  });

  const keys = new Set();
  canonByKey.forEach(function (_value, key) {
    keys.add(key);
  });
  parent.forEach(function (value, key) {
    keys.add(key);
    keys.add(value);
  });

  function resolveRoot(start) {
    let cur = start;
    const path = [];
    const seen = new Set();
    while (parent.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      path.push(cur);
      cur = parent.get(cur);
    }
    if (seen.has(cur)) {
      // 순환 참조: 고리 안에서 가장 먼저 대표로 선언된 키를 대표로 삼는다
      const cycleStart = path.indexOf(cur);
      const cycle = cycleStart === -1 ? path : path.slice(cycleStart);
      let best = cycle[0];
      cycle.forEach(function (key) {
        if (canonOrder.has(key) && (!canonOrder.has(best) || canonOrder.get(key) < canonOrder.get(best))) {
          best = key;
        }
      });
      return best;
    }
    return cur;
  }

  keys.forEach(function (key) {
    const root = resolveRoot(key);
    const canonicalName = canonByKey.get(root) || nameByKey.get(root) || root;
    map.set(key, { canonicalName: canonicalName, canonicalKey: root });
  });

  return map;
}

// ---------- 공개 결과(/results)용 마스킹 ----------
// 첫 글자만 공개하고 나머지는 글자 수만큼 모자이크 처리한다. (원본 닉네임은 응답에 넣지 않음)
export function maskName(name) {
  const chars = Array.from(tidyName(name));
  if (chars.length === 0) return { first: '', maskCount: 0 };
  return { first: chars[0], maskCount: Math.max(0, chars.length - 1) };
}

export function maskedName(name) {
  const masked = maskName(name);
  return masked.first + '●'.repeat(masked.maskCount);
}

// 공개 결과용 익명 후보 키: 정규화 키(닉네임)를 그대로 내보내면 정체가 드러나므로
// 응답 간에 안정적인 단방향 해시로 바꾼다. (같은 후보는 모든 탭·메시지에서 같은 키)
export function publicKey(key) {
  const str = 'swing-awards-vote::' + String(key === null || key === undefined ? '' : key);
  let h1 = 0xdeadbeef ^ 0x9e3779b9;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const n = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return 'c' + n.toString(36);
}

// aggregateVotes(원본 실명 포함) 결과를 공개 결과 페이지용으로 변환한다.
// 관리자 API(/api/admin/votes)는 이 함수를 거치지 않고 원본 닉네임을 그대로 쓴다.
export function toPublicResults(aggregated) {
  // 공개 결과는 리더·팔뤄를 섞지 않고 각자 따로 랭킹을 내려보낸다. (비율도 각자의 총 표 기준)
  const rankings = {};
  ['leader', 'follower'].forEach(function (tab) {
    rankings[tab] = ((aggregated && aggregated.rankings && aggregated.rankings[tab]) || []).map(function (entry) {
      const masked = maskName(entry.name);
      return {
        rank: entry.rank,
        key: publicKey(entry.key),
        role: entry.role,
        roleLabel: entry.roleLabel,
        count: entry.count,
        share: entry.share,
        nameFirst: masked.first,
        nameMaskCount: masked.maskCount,
        nameMasked: masked.first + '●'.repeat(masked.maskCount),
      };
    });
  });

  const messages = ((aggregated && aggregated.messages) || []).map(function (message) {
    const masked = maskName(message.targetName);
    return {
      id: message.id,
      voterName: message.voterName,
      isAnonymous: message.isAnonymous,
      targetRole: message.targetRole,
      roleLabel: message.roleLabel,
      targetKey: publicKey(message.targetKey),
      targetNameFirst: masked.first,
      targetNameMaskCount: masked.maskCount,
      targetNameMasked: masked.first + '●'.repeat(masked.maskCount),
      message: message.message,
      createdAt: message.createdAt,
    };
  });

  return {
    totals: aggregated ? aggregated.totals : { total: 0, leader: 0, follower: 0, messages: 0 },
    rankings: rankings,
    messages: messages,
  };
}

function toBool(value, fallback) {
  if (value === true || value === 1 || value === '1' || value === 'true') return true;
  if (value === false || value === 0 || value === '0' || value === 'false') return false;
  if (value === undefined || value === null) return fallback;
  return undefined;
}

// POST /api/votes 본문 검증. 문제가 있으면 { status, error, field?, code? }, 통과하면 { value }.
// options.allowClosed=true 이면 마감(open !== true) 상태여도 검증을 통과시킨다. (관리자 전용 직접 추가에서만 사용)
export function validateVoteInput(body, settings, options) {
  const src = body || {};
  const allowClosed = !!(options && options.allowClosed);
  if (!allowClosed && (!settings || settings.open !== true)) {
    return {
      status: 403,
      code: 'votes_closed',
      error: '투표가 마감됐어요. 결과 페이지에서 결산을 볼 수 있어요.',
    };
  }

  const rawAnon = Object.prototype.hasOwnProperty.call(src, 'isAnonymous') ? src.isAnonymous : src.anonymous;
  const anonymous = toBool(rawAnon, false);
  if (anonymous === undefined) {
    return { status: 400, field: 'isAnonymous', error: '요청 형식이 올바르지 않아요.' };
  }

  let voterName = '익명';
  if (!anonymous) {
    const rawVoter = Object.prototype.hasOwnProperty.call(src, 'voterName') ? src.voterName : src.voter_name;
    voterName = tidyName(rawVoter);
    if (!voterName) {
      return { status: 400, field: 'voterName', error: '닉네임을 적어주세요.' };
    }
    if (charLength(voterName) > LIMITS.voterName) {
      return { status: 400, field: 'voterName', error: '닉네임은 ' + LIMITS.voterName + '자까지 쓸 수 있어요.' };
    }
  }

  const rawRole = Object.prototype.hasOwnProperty.call(src, 'targetRole') ? src.targetRole : src.target_role;
  const targetRole = String(rawRole === null || rawRole === undefined ? '' : rawRole).trim().toLowerCase();
  if (targetRole !== 'leader' && targetRole !== 'follower') {
    return { status: 400, field: 'targetRole', error: '최애가 리더인지 팔뤄인지 골라주세요.' };
  }

  const rawTarget = Object.prototype.hasOwnProperty.call(src, 'targetName') ? src.targetName : src.target_name;
  const targetName = tidyName(rawTarget);
  if (!targetName) {
    return { status: 400, field: 'targetName', error: '최애 닉네임을 적어주세요.' };
  }
  if (charLength(targetName) > LIMITS.targetName) {
    return { status: 400, field: 'targetName', error: '최애 닉네임은 ' + LIMITS.targetName + '자까지 쓸 수 있어요.' };
  }
  const targetKey = normalizeKey(targetName);
  if (!targetKey) {
    return { status: 400, field: 'targetName', error: '최애 닉네임을 적어주세요.' };
  }

  const message = tidyMessage(src.message);
  if (charLength(message) > LIMITS.message) {
    return { status: 400, field: 'message', error: '한 마디는 ' + LIMITS.message + '자까지 쓸 수 있어요.' };
  }

  return {
    value: {
      voterName: anonymous ? '익명' : voterName,
      isAnonymous: anonymous,
      targetRole: targetRole,
      targetName: targetName,
      targetKey: targetKey,
      message: message,
    },
  };
}

export function mapVoteRow(row) {
  const anonymous = Number(row.is_anonymous) === 1 || row.is_anonymous === true;
  const role = row.target_role === 'follower' ? 'follower' : 'leader';
  return {
    id: Number(row.id),
    voterName: anonymous ? '익명' : String(row.voter_name || '익명'),
    isAnonymous: anonymous,
    targetRole: role,
    roleLabel: ROLE_LABELS[role],
    targetName: String(row.target_name || ''),
    targetKey: String(row.target_key || normalizeKey(row.target_name || '')),
    message: String(row.message || ''),
    createdAt: String(row.created_at || ''),
  };
}

function compareCreatedAsc(a, b) {
  const ta = String(a.created_at || '');
  const tb = String(b.created_at || '');
  if (ta < tb) return -1;
  if (ta > tb) return 1;
  return Number(a.id || 0) - Number(b.id || 0);
}

// 가장 많이 쓰인 표기법을 대표 이름으로 (동률이면 먼저 쓰인 표기)
function pickCanonical(names) {
  const stats = new Map();
  names.forEach(function (raw, index) {
    const name = String(raw || '').trim();
    if (!name) return;
    const cur = stats.get(name);
    if (!cur) stats.set(name, { name: name, count: 1, firstIndex: index });
    else cur.count += 1;
  });
  let best = null;
  stats.forEach(function (entry) {
    if (!best || entry.count > best.count || (entry.count === best.count && entry.firstIndex < best.firstIndex)) {
      best = entry;
    }
  });
  return best ? best.name : '';
}

function buildRanking(entries, scopeTotal) {
  entries.sort(function (a, b) {
    if (b.count !== a.count) return b.count - a.count;
    return a.firstOrder - b.firstOrder;
  });
  let lastCount = null;
  let lastRank = 0;
  return entries.map(function (entry, index) {
    let rank = index + 1;
    if (lastCount !== null && entry.count === lastCount) rank = lastRank;
    lastCount = entry.count;
    lastRank = rank;
    const share = scopeTotal > 0 ? Math.round((entry.count / scopeTotal) * 1000) / 10 : 0;
    return {
      rank: rank,
      key: entry.key,
      name: entry.name,
      role: entry.role,
      roleLabel: ROLE_LABELS[entry.role],
      count: entry.count,
      share: share,
    };
  });
}

// rows(votes 전체, 어떤 순서든)와 별칭 설정 텍스트를 받아
// KPI·전체/리더/팔뤄 랭킹·한 마디 목록(최신순)을 만듭니다.
// aliasText에 "대표 = 별명" 규칙이 있으면 해당 표들의 target_key를 대표(canonicalKey)로 묶어 합산합니다.
export function aggregateVotes(rows, aliasText) {
  const list = (rows || []).slice().sort(compareCreatedAsc);
  const aliasMap = parseAliases(aliasText);

  const totals = { total: 0, leader: 0, follower: 0, messages: 0 };
  const roleGroups = new Map(); // role + '\0' + key -> { key, role, names: [], count, firstOrder }
  const allGroups = new Map(); // key -> { key, names: [], count, leaderCount, followerCount, firstOrder }
  const roleCanon = new Map();
  const allCanon = new Map();

  list.forEach(function (row, index) {
    const role = row.target_role === 'follower' ? 'follower' : 'leader';
    const rawKey = String(row.target_key || normalizeKey(row.target_name || ''));
    if (!rawKey) return;
    // 별칭 규칙에 걸리면 대표 키/대표 닉네임으로 묶는다 (역할별 분리는 그대로 유지)
    const hit = aliasMap.get(rawKey) || null;
    const key = hit ? hit.canonicalKey : rawKey;
    const aliasName = hit ? hit.canonicalName : null;
    const name = String(row.target_name || '').trim();
    const hasMessage = String(row.message || '').trim() !== '';

    totals.total += 1;
    totals[role] += 1;
    if (hasMessage) totals.messages += 1;

    const gid = role + '\u0000' + key;
    if (!roleGroups.has(gid)) {
      roleGroups.set(gid, { key: key, role: role, names: [], aliasName: null, count: 0, firstOrder: index });
    }
    const rg = roleGroups.get(gid);
    rg.names.push(name);
    if (!rg.aliasName && aliasName) rg.aliasName = aliasName;
    rg.count += 1;

    if (!allGroups.has(key)) {
      allGroups.set(key, {
        key: key,
        names: [],
        aliasName: null,
        count: 0,
        leaderCount: 0,
        followerCount: 0,
        firstOrder: index,
      });
    }
    const ag = allGroups.get(key);
    ag.names.push(name);
    if (!ag.aliasName && aliasName) ag.aliasName = aliasName;
    ag.count += 1;
    if (role === 'leader') ag.leaderCount += 1;
    else ag.followerCount += 1;
  });

  const leaderEntries = [];
  const followerEntries = [];
  roleGroups.forEach(function (group, gid) {
    const name = group.aliasName || pickCanonical(group.names);
    roleCanon.set(gid, name);
    const entry = {
      key: group.key,
      name: name,
      role: group.role,
      count: group.count,
      firstOrder: group.firstOrder,
    };
    if (group.role === 'leader') leaderEntries.push(entry);
    else followerEntries.push(entry);
  });

  const allEntries = [];
  allGroups.forEach(function (group, key) {
    const name = group.aliasName || pickCanonical(group.names);
    allCanon.set(key, name);
    allEntries.push({
      key: key,
      name: name,
      role: group.leaderCount >= group.followerCount ? 'leader' : 'follower',
      count: group.count,
      firstOrder: group.firstOrder,
    });
  });

  const rankings = {
    all: buildRanking(allEntries, totals.total),
    leader: buildRanking(leaderEntries, totals.leader),
    follower: buildRanking(followerEntries, totals.follower),
  };

  const messages = list
    .filter(function (row) {
      return String(row.message || '').trim() !== '';
    })
    .reverse()
    .map(function (row) {
      const anonymous = Number(row.is_anonymous) === 1 || row.is_anonymous === true;
      const role = row.target_role === 'follower' ? 'follower' : 'leader';
      const rawKey = String(row.target_key || normalizeKey(row.target_name || ''));
      const hit = aliasMap.get(rawKey) || null;
      const key = hit ? hit.canonicalKey : rawKey;
      const gid = role + '\u0000' + key;
      const targetName =
        roleCanon.get(gid) || allCanon.get(key) || (hit ? hit.canonicalName : String(row.target_name || ''));
      return {
        id: Number(row.id),
        voterName: anonymous ? '익명' : String(row.voter_name || '익명'),
        isAnonymous: anonymous,
        targetRole: role,
        roleLabel: ROLE_LABELS[role],
        targetName: targetName,
        targetKey: key,
        message: String(row.message || ''),
        createdAt: String(row.created_at || ''),
      };
    });

  return { totals: totals, rankings: rankings, messages: messages };
}
