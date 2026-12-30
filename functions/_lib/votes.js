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

function toBool(value, fallback) {
  if (value === true || value === 1 || value === '1' || value === 'true') return true;
  if (value === false || value === 0 || value === '0' || value === 'false') return false;
  if (value === undefined || value === null) return fallback;
  return undefined;
}

// POST /api/votes 본문 검증. 문제가 있으면 { status, error, field?, code? }, 통과하면 { value }.
export function validateVoteInput(body, settings) {
  const src = body || {};
  if (!settings || settings.open !== true) {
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

// rows(votes 전체, 어떤 순서든)를 받아 KPI·전체/리더/팔뤄 랭킹·한 마디 목록(최신순)을 만듭니다.
export function aggregateVotes(rows) {
  const list = (rows || []).slice().sort(compareCreatedAsc);

  const totals = { total: 0, leader: 0, follower: 0, messages: 0 };
  const roleGroups = new Map(); // role + '\0' + key -> { key, role, names: [], count, firstOrder }
  const allGroups = new Map(); // key -> { key, names: [], count, leaderCount, followerCount, firstOrder }
  const roleCanon = new Map();
  const allCanon = new Map();

  list.forEach(function (row, index) {
    const role = row.target_role === 'follower' ? 'follower' : 'leader';
    const key = String(row.target_key || normalizeKey(row.target_name || ''));
    if (!key) return;
    const name = String(row.target_name || '').trim();
    const hasMessage = String(row.message || '').trim() !== '';

    totals.total += 1;
    totals[role] += 1;
    if (hasMessage) totals.messages += 1;

    const gid = role + '\u0000' + key;
    if (!roleGroups.has(gid)) {
      roleGroups.set(gid, { key: key, role: role, names: [], count: 0, firstOrder: index });
    }
    const rg = roleGroups.get(gid);
    rg.names.push(name);
    rg.count += 1;

    if (!allGroups.has(key)) {
      allGroups.set(key, {
        key: key,
        names: [],
        count: 0,
        leaderCount: 0,
        followerCount: 0,
        firstOrder: index,
      });
    }
    const ag = allGroups.get(key);
    ag.names.push(name);
    ag.count += 1;
    if (role === 'leader') ag.leaderCount += 1;
    else ag.followerCount += 1;
  });

  const leaderEntries = [];
  const followerEntries = [];
  roleGroups.forEach(function (group, gid) {
    const name = pickCanonical(group.names);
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
    const name = pickCanonical(group.names);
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
      const key = String(row.target_key || normalizeKey(row.target_name || ''));
      const gid = role + '\u0000' + key;
      const targetName = roleCanon.get(gid) || allCanon.get(key) || String(row.target_name || '');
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
