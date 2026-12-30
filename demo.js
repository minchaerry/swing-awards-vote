// 로컬 미리보기 전용 저장소 (localhost / 127.0.0.1 / file: 에서 /api 가 없을 때만 동작)
// 배포된 사이트에서는 common.js 가 절대 이 파일로 대체하지 않습니다.
(function () {
  'use strict';

  var STORAGE_KEY = 'swing_awards_demo_v1';
  var ADMIN_SESSION_KEY = 'swing_awards_demo_admin';
  var VOTED_KEY = 'swing_awards_demo_voted_v1';

  function isDemoVoted() {
    try {
      return window.localStorage.getItem(VOTED_KEY) === '1';
    } catch (e) {
      return false;
    }
  }

  function setDemoVoted() {
    try {
      window.localStorage.setItem(VOTED_KEY, '1');
    } catch (e) {
      // ignore
    }
  }
  var ROLE_LABELS = { leader: '리더', follower: '팔뤄' };
  var LIMITS = { voterName: 20, targetName: 30, message: 300 };

  var DEFAULT_SETTINGS = {
    title: '스프 어워드',
    subtitle: '최애 리더 · 팔뤄 투표',
    notice: '',
    open: true,
    // 같은 사람 합치기: 한 줄에 하나씩 "대표닉네임 = 별명1, 별명2" (공개 응답에는 내려보내지 않는다)
    aliases: '',
  };
  var ALIASES_MAX_LENGTH = 4000;

  var memoryState = null;
  var memoryAdmin = false;

  // ---------- 정리 · 검증 (서버 functions/_lib/votes.js 와 같은 규칙) ----------

  function normalizeKey(name) {
    var base = String(name === null || name === undefined ? '' : name);
    var normalized = typeof base.normalize === 'function' ? base.normalize('NFKC') : base;
    return normalized.replace(/[\s\u200B-\u200D\uFEFF]+/g, '').toLowerCase();
  }

  function tidyName(value) {
    var base = String(value === null || value === undefined ? '' : value);
    var normalized = typeof base.normalize === 'function' ? base.normalize('NFKC') : base;
    return normalized
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function tidyMessage(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/\r\n?/g, '\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function charLength(value) {
    return Array.from(String(value === null || value === undefined ? '' : value)).length;
  }

  function tidyAliases(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map(function (line) {
        return line.replace(/[ \t]+/g, ' ').trim();
      })
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function toPublicSettings(settings) {
    var src = settings || {};
    return { title: src.title, subtitle: src.subtitle, notice: src.notice, open: src.open };
  }

  // 별칭 설정 텍스트 → 정규화 키 맵 (서버 functions/_lib/votes.js 의 parseAliases 와 같은 규칙)
  function parseAliases(aliasText) {
    var map = new Map();
    var text = String(aliasText === null || aliasText === undefined ? '' : aliasText);
    if (!text.trim()) return map;
    var canonByKey = new Map();
    var nameByKey = new Map();
    var canonOrder = new Map();
    var parent = new Map();
    var order = 0;

    text.split(/\r\n?|\n/).forEach(function (rawLine) {
      var line = String(rawLine || '');
      if (line.trim().charAt(0) === '#') return;
      line = line.replace(/\s+#.*$/, '');
      var norm = typeof line.normalize === 'function' ? line.normalize('NFKC') : line;
      var eq = norm.indexOf('=');
      if (eq === -1) return;
      var canonicalName = tidyName(norm.slice(0, eq));
      var canonicalKey = normalizeKey(canonicalName);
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
          var aliasName = tidyName(part);
          var aliasKey = normalizeKey(aliasName);
          if (!aliasKey || aliasKey === canonicalKey) return;
          if (!nameByKey.has(aliasKey)) nameByKey.set(aliasKey, aliasName);
          if (!parent.has(aliasKey)) parent.set(aliasKey, canonicalKey);
        });
    });

    var keys = new Set();
    canonByKey.forEach(function (_value, key) {
      keys.add(key);
    });
    parent.forEach(function (value, key) {
      keys.add(key);
      keys.add(value);
    });

    function resolveRoot(start) {
      var cur = start;
      var path = [];
      var seen = new Set();
      while (parent.has(cur) && !seen.has(cur)) {
        seen.add(cur);
        path.push(cur);
        cur = parent.get(cur);
      }
      if (seen.has(cur)) {
        var cycleStart = path.indexOf(cur);
        var cycle = cycleStart === -1 ? path : path.slice(cycleStart);
        var best = cycle[0];
        cycle.forEach(function (key) {
          if (canonOrder.has(key) && (!canonOrder.has(best) || canonOrder.get(key) < canonOrder.get(best))) best = key;
        });
        return best;
      }
      return cur;
    }

    keys.forEach(function (key) {
      var root = resolveRoot(key);
      var canonicalName = canonByKey.get(root) || nameByKey.get(root) || root;
      map.set(key, { canonicalName: canonicalName, canonicalKey: root });
    });
    return map;
  }

  function toBool(value, fallback) {
    if (value === true || value === 1 || value === '1' || value === 'true') return true;
    if (value === false || value === 0 || value === '0' || value === 'false') return false;
    if (value === undefined || value === null) return fallback;
    return undefined;
  }

  function has(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  }

  function makeErr(status, error, extra) {
    var out = { ok: false, status: status, error: error };
    if (extra) {
      if (extra.field) out.field = extra.field;
      if (extra.code) out.code = extra.code;
    }
    return out;
  }

  function validateVoteInput(body, settings, options) {
    var src = body || {};
    var allowClosed = !!(options && options.allowClosed);
    if (!allowClosed && (!settings || settings.open !== true)) {
      return {
        error: makeErr(403, '투표가 마감됐어요. 결과 페이지에서 결산을 볼 수 있어요.', { code: 'votes_closed' }),
      };
    }
    var rawAnon = has(src, 'isAnonymous') ? src.isAnonymous : src.anonymous;
    var anonymous = toBool(rawAnon, false);
    if (anonymous === undefined) {
      return { error: makeErr(400, '요청 형식이 올바르지 않아요.', { field: 'isAnonymous' }) };
    }

    var voterName = '익명';
    if (!anonymous) {
      var rawVoter = has(src, 'voterName') ? src.voterName : src.voter_name;
      voterName = tidyName(rawVoter);
      if (!voterName) return { error: makeErr(400, '닉네임을 적어주세요.', { field: 'voterName' }) };
      if (charLength(voterName) > LIMITS.voterName) {
        return { error: makeErr(400, '닉네임은 ' + LIMITS.voterName + '자까지 쓸 수 있어요.', { field: 'voterName' }) };
      }
    }

    var rawRole = has(src, 'targetRole') ? src.targetRole : src.target_role;
    var targetRole = String(rawRole === null || rawRole === undefined ? '' : rawRole).trim().toLowerCase();
    if (targetRole !== 'leader' && targetRole !== 'follower') {
      return { error: makeErr(400, '최애가 리더인지 팔뤄인지 골라주세요.', { field: 'targetRole' }) };
    }

    var rawTarget = has(src, 'targetName') ? src.targetName : src.target_name;
    var targetName = tidyName(rawTarget);
    if (!targetName) return { error: makeErr(400, '최애 닉네임을 적어주세요.', { field: 'targetName' }) };
    if (charLength(targetName) > LIMITS.targetName) {
      return { error: makeErr(400, '최애 닉네임은 ' + LIMITS.targetName + '자까지 쓸 수 있어요.', { field: 'targetName' }) };
    }
    var targetKey = normalizeKey(targetName);
    if (!targetKey) return { error: makeErr(400, '최애 닉네임을 적어주세요.', { field: 'targetName' }) };

    var message = tidyMessage(src.message);
    if (charLength(message) > LIMITS.message) {
      return { error: makeErr(400, '한 마디는 ' + LIMITS.message + '자까지 쓸 수 있어요.', { field: 'message' }) };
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

  function validateConfig(body, current) {
    var patch = {};
    if (has(body, 'title')) {
      var title = tidyName(body.title);
      if (!title) return { error: makeErr(400, '행사 타이틀을 입력해 주세요.', { field: 'title' }) };
      if (charLength(title) > 60) return { error: makeErr(400, '타이틀은 60자까지 쓸 수 있어요.', { field: 'title' }) };
      patch.title = title;
    }
    if (has(body, 'subtitle')) {
      var subtitle = tidyName(body.subtitle);
      if (!subtitle) return { error: makeErr(400, '부제를 입력해 주세요.', { field: 'subtitle' }) };
      if (charLength(subtitle) > 80) return { error: makeErr(400, '부제는 80자까지 쓸 수 있어요.', { field: 'subtitle' }) };
      patch.subtitle = subtitle;
    }
    if (has(body, 'notice')) {
      var notice = String(body.notice === null || body.notice === undefined ? '' : body.notice).trim();
      if (charLength(notice) > 300) return { error: makeErr(400, '공지는 300자까지 쓸 수 있어요.', { field: 'notice' }) };
      patch.notice = notice;
    }
    if (has(body, 'open')) {
      var open = toBool(body.open, undefined);
      if (open === undefined) return { error: makeErr(400, 'open 값이 올바르지 않아요.', { field: 'open' }) };
      patch.open = open;
    }
    if (has(body, 'aliases')) {
      if (body.aliases !== null && body.aliases !== undefined && typeof body.aliases !== 'string') {
        return { error: makeErr(400, '별칭 설정 형식이 올바르지 않아요.', { field: 'aliases' }) };
      }
      var aliases = tidyAliases(body.aliases);
      if (charLength(aliases) > ALIASES_MAX_LENGTH) {
        return { error: makeErr(400, '별칭 설정은 ' + ALIASES_MAX_LENGTH + '자까지 쓸 수 있어요.', { field: 'aliases' }) };
      }
      patch.aliases = aliases;
    }
    if (Object.keys(patch).length === 0) return { error: makeErr(400, '바꿀 내용이 없어요.') };
    return {
      settings: {
        title: has(patch, 'title') ? patch.title : current.title,
        subtitle: has(patch, 'subtitle') ? patch.subtitle : current.subtitle,
        notice: has(patch, 'notice') ? patch.notice : current.notice,
        open: has(patch, 'open') ? patch.open : current.open,
        aliases: has(patch, 'aliases') ? patch.aliases : current.aliases || '',
      },
    };
  }

  // ---------- 행 변환 · 집계 (서버 functions/_lib/votes.js 와 같은 규칙) ----------

  function mapVoteRow(row) {
    var anonymous = Number(row.is_anonymous) === 1 || row.is_anonymous === true;
    var role = row.target_role === 'follower' ? 'follower' : 'leader';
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
    var ta = String(a.created_at || '');
    var tb = String(b.created_at || '');
    if (ta < tb) return -1;
    if (ta > tb) return 1;
    return Number(a.id || 0) - Number(b.id || 0);
  }

  function pickCanonical(names) {
    var stats = new Map();
    names.forEach(function (raw, index) {
      var name = String(raw || '').trim();
      if (!name) return;
      var cur = stats.get(name);
      if (!cur) stats.set(name, { name: name, count: 1, firstIndex: index });
      else cur.count += 1;
    });
    var best = null;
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
    var lastCount = null;
    var lastRank = 0;
    return entries.map(function (entry, index) {
      var rank = index + 1;
      if (lastCount !== null && entry.count === lastCount) rank = lastRank;
      lastCount = entry.count;
      lastRank = rank;
      var share = scopeTotal > 0 ? Math.round((entry.count / scopeTotal) * 1000) / 10 : 0;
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

  function aggregateVotes(rows, aliasText) {
    var list = (rows || []).slice().sort(compareCreatedAsc);
    var aliasMap = parseAliases(aliasText);
    var totals = { total: 0, leader: 0, follower: 0, messages: 0 };
    var roleGroups = new Map();
    var allGroups = new Map();
    var roleCanon = new Map();
    var allCanon = new Map();

    list.forEach(function (row, index) {
      var role = row.target_role === 'follower' ? 'follower' : 'leader';
      var rawKey = String(row.target_key || normalizeKey(row.target_name || ''));
      if (!rawKey) return;
      var hit = aliasMap.get(rawKey) || null;
      var key = hit ? hit.canonicalKey : rawKey;
      var aliasName = hit ? hit.canonicalName : null;
      var name = String(row.target_name || '').trim();
      var hasMessage = String(row.message || '').trim() !== '';

      totals.total += 1;
      totals[role] += 1;
      if (hasMessage) totals.messages += 1;

      var gid = role + '\u0000' + key;
      if (!roleGroups.has(gid)) {
        roleGroups.set(gid, { key: key, role: role, names: [], aliasName: null, count: 0, firstOrder: index });
      }
      var rg = roleGroups.get(gid);
      rg.names.push(name);
      if (!rg.aliasName && aliasName) rg.aliasName = aliasName;
      rg.count += 1;

      if (!allGroups.has(key)) {
        allGroups.set(key, { key: key, names: [], aliasName: null, count: 0, leaderCount: 0, followerCount: 0, firstOrder: index });
      }
      var ag = allGroups.get(key);
      ag.names.push(name);
      if (!ag.aliasName && aliasName) ag.aliasName = aliasName;
      ag.count += 1;
      if (role === 'leader') ag.leaderCount += 1;
      else ag.followerCount += 1;
    });

    var leaderEntries = [];
    var followerEntries = [];
    roleGroups.forEach(function (group, gid) {
      var name = group.aliasName || pickCanonical(group.names);
      roleCanon.set(gid, name);
      var entry = { key: group.key, name: name, role: group.role, count: group.count, firstOrder: group.firstOrder };
      if (group.role === 'leader') leaderEntries.push(entry);
      else followerEntries.push(entry);
    });

    var allEntries = [];
    allGroups.forEach(function (group, key) {
      var name = group.aliasName || pickCanonical(group.names);
      allCanon.set(key, name);
      allEntries.push({
        key: key,
        name: name,
        role: group.leaderCount >= group.followerCount ? 'leader' : 'follower',
        count: group.count,
        firstOrder: group.firstOrder,
      });
    });

    var rankings = {
      all: buildRanking(allEntries, totals.total),
      leader: buildRanking(leaderEntries, totals.leader),
      follower: buildRanking(followerEntries, totals.follower),
    };

    var messages = list
      .filter(function (row) {
        return String(row.message || '').trim() !== '';
      })
      .reverse()
      .map(function (row) {
        var anonymous = Number(row.is_anonymous) === 1 || row.is_anonymous === true;
        var role = row.target_role === 'follower' ? 'follower' : 'leader';
        var rawKey = String(row.target_key || normalizeKey(row.target_name || ''));
        var hit = aliasMap.get(rawKey) || null;
        var key = hit ? hit.canonicalKey : rawKey;
        var gid = role + '\u0000' + key;
        var targetName = roleCanon.get(gid) || allCanon.get(key) || (hit ? hit.canonicalName : String(row.target_name || ''));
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

  // ---------- 공개 결과(/results)용 마스킹 (서버 functions/_lib/votes.js 와 같은 규칙) ----------

  function maskName(name) {
    var chars = Array.from(tidyName(name));
    if (chars.length === 0) return { first: '', maskCount: 0 };
    return { first: chars[0], maskCount: Math.max(0, chars.length - 1) };
  }

  function publicKey(key) {
    var str = 'swing-awards-vote::' + String(key === null || key === undefined ? '' : key);
    var h1 = 0xdeadbeef ^ 0x9e3779b9;
    var h2 = 0x41c6ce57;
    for (var i = 0; i < str.length; i++) {
      var ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    var n = 4294967296 * (2097151 & h2) + (h1 >>> 0);
    return 'c' + n.toString(36);
  }

  function toPublicResults(aggregated) {
    var rankings = {};
    ['leader', 'follower'].forEach(function (tab) {
      rankings[tab] = ((aggregated && aggregated.rankings && aggregated.rankings[tab]) || []).map(function (entry) {
        var masked = maskName(entry.name);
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
    var messages = ((aggregated && aggregated.messages) || []).map(function (message) {
      var masked = maskName(message.targetName);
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

  // ---------- 샘플 데이터 (로컬 미리보기용 12건) ----------

  function seedState() {
    var now = Date.now();
    var samples = [
      {
        voterName: '스윙걸', isAnonymous: false, targetRole: 'leader', targetName: '스윙보리',
        message: '무대 위에서 제일 빛나는 리더! 덕분에 올해 수업이 너무 즐거웠어요 🥂',
      },
      {
        voterName: '린디홉퍼', isAnonymous: false, targetRole: 'leader', targetName: '린디루나',
        message: '항상 먼저 손 내밀어 줘서 고마워요. 내년에도 같이 춤춰요!',
      },
      {
        voterName: '익명', isAnonymous: true, targetRole: 'follower', targetName: '피쉬테일',
        message: '파트너로서 최고! 내년에도 함께 스윙아웃 해요 💃',
      },
      {
        voterName: '재즈캣', isAnonymous: false, targetRole: 'leader', targetName: '스윙 보리',
        message: '리드할 때 눈빛 진짜 멋져요. 2027년도 기대할게요 ✨',
      },
      {
        voterName: '솔로재즈', isAnonymous: false, targetRole: 'follower', targetName: '부기우기',
        message: '음악이 들리면 제일 먼저 떠오르는 사람이에요.',
      },
      {
        voterName: '익명', isAnonymous: true, targetRole: 'leader', targetName: '재즈핸즈',
        message: '스윙 초보였던 저를 끝까지 이끌어 줘서 고마워요!',
      },
      {
        voterName: '루나', isAnonymous: false, targetRole: 'follower', targetName: '피쉬 테일',
        message: '',
      },
      {
        voterName: '찰스턴', isAnonymous: false, targetRole: 'leader', targetName: '린디 루나',
        message: '올해 파티를 빛내 준 최고의 리더!',
      },
      {
        voterName: '익명', isAnonymous: true, targetRole: 'follower', targetName: '피쉬테일',
        message: '당신의 스텝은 언제나 완벽해요. 올해의 팔뤄 🏆',
      },
      {
        voterName: '바운스', isAnonymous: false, targetRole: 'leader', targetName: '스윙보리',
        message: '소셜에서 만나면 항상 웃게 돼요. 고마워요!',
      },
      {
        voterName: '미드나잇', isAnonymous: false, targetRole: 'follower', targetName: '부기우기',
        message: '첫 수업에서 긴장한 저를 편하게 해 줘서 고마워요 🌹',
      },
      {
        voterName: '익명', isAnonymous: true, targetRole: 'follower', targetName: '로즈스텝',
        message: '같이 추면 시간 가는 줄 몰라요. 내년에도 부탁해요!',
      },
    ];
    var votes = samples.map(function (s, index) {
      return {
        id: index + 1,
        voter_name: s.isAnonymous ? '익명' : tidyName(s.voterName),
        is_anonymous: s.isAnonymous ? 1 : 0,
        target_role: s.targetRole,
        target_name: tidyName(s.targetName),
        target_key: normalizeKey(s.targetName),
        message: tidyMessage(s.message || ''),
        created_at: new Date(now - (96 - index * 7) * 60000).toISOString(),
      };
    });
    return {
      nextId: votes.length + 1,
      votes: votes,
      settings: {
        title: DEFAULT_SETTINGS.title,
        subtitle: DEFAULT_SETTINGS.subtitle,
        notice: DEFAULT_SETTINGS.notice,
        open: DEFAULT_SETTINGS.open,
        aliases: DEFAULT_SETTINGS.aliases,
      },
    };
  }

  function getState() {
    var raw = null;
    try {
      raw = window.localStorage.getItem(STORAGE_KEY);
    } catch (e) {
      raw = null;
    }
    if (raw) {
      try {
        var parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.votes) && parsed.settings) {
          if (!parsed.nextId) parsed.nextId = parsed.votes.length + 1;
          if (parsed.settings.aliases === undefined || parsed.settings.aliases === null) parsed.settings.aliases = '';
          memoryState = parsed;
          return parsed;
        }
      } catch (e) {
        // 아래에서 새로 시드
      }
    }
    if (memoryState) return memoryState;
    var seeded = seedState();
    memoryState = seeded;
    saveState(seeded);
    return seeded;
  }

  function saveState(state) {
    memoryState = state;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      // 저장소를 못 쓰면 메모리 상태로만 동작
    }
  }

  function isDemoAdmin() {
    if (memoryAdmin) return true;
    try {
      return window.sessionStorage.getItem(ADMIN_SESSION_KEY) === '1';
    } catch (e) {
      return false;
    }
  }

  function nowIso() {
    return new Date().toISOString();
  }

  // ---------- 라우팅 ----------

  function route(method, path, body, state) {
    if (method === 'GET' && path === '/api/config') {
      return {
        ok: true,
        settings: toPublicSettings(state.settings),
        totalVotes: state.votes.length,
        alreadyVoted: isDemoVoted(),
        serverTime: nowIso(),
      };
    }

    if (method === 'POST' && path === '/api/votes') {
      // 실서버와 같은 규칙: 이미 이 브라우저(미리보기 저장소)로 투표했으면 거절
      if (isDemoVoted()) {
        return { __error: makeErr(409, '이미 투표하셨어요. 한 사람당 한 표만 가능해요.', { code: 'already_voted' }) };
      }
      var check = validateVoteInput(body, state.settings);
      if (check.error) return { __error: check.error };
      var value = check.value;
      if (!value.isAnonymous) {
        var voterKey = normalizeKey(value.voterName);
        var duplicated = state.votes.some(function (row) {
          return Number(row.is_anonymous) === 0 && normalizeKey(row.voter_name) === voterKey;
        });
        if (duplicated) {
          return {
            __error: makeErr(409, '이미 투표한 닉네임이에요. 한 사람당 한 표만 가능해요!', {
              code: 'duplicate_voter_name',
              field: 'voterName',
            }),
          };
        }
      }
      var row = {
        id: state.nextId,
        voter_name: value.voterName,
        is_anonymous: value.isAnonymous ? 1 : 0,
        target_role: value.targetRole,
        target_name: value.targetName,
        target_key: value.targetKey,
        message: value.message,
        created_at: nowIso(),
      };
      state.nextId += 1;
      state.votes.push(row);
      saveState(state);
      setDemoVoted();
      return { ok: true, vote: mapVoteRow(row) };
    }

    if (method === 'GET' && path === '/api/results') {
      var aggPub = toPublicResults(aggregateVotes(state.votes, state.settings.aliases));
      return {
        ok: true,
        settings: toPublicSettings(state.settings),
        totals: aggPub.totals,
        rankings: aggPub.rankings,
        messages: aggPub.messages,
        serverTime: nowIso(),
      };
    }

    if (method === 'POST' && path === '/api/admin/login') {
      var pw = String(body.password === null || body.password === undefined ? '' : body.password);
      if (!pw) return { __error: makeErr(400, '비밀번호를 입력해 주세요.', { field: 'password' }) };
      memoryAdmin = true;
      try {
        window.sessionStorage.setItem(ADMIN_SESSION_KEY, '1');
      } catch (e) {
        // ignore
      }
      return { ok: true, expiresAt: new Date(Date.now() + 12 * 3600 * 1000).toISOString() };
    }

    if (method === 'POST' && path === '/api/admin/logout') {
      memoryAdmin = false;
      try {
        window.sessionStorage.removeItem(ADMIN_SESSION_KEY);
      } catch (e) {
        // ignore
      }
      return { ok: true };
    }

    if (path.indexOf('/api/admin/') === 0) {
      if (!isDemoAdmin()) {
        return { __error: makeErr(401, '관리자 로그인이 필요해요.', { code: 'unauthorized' }) };
      }

      if (method === 'GET' && path === '/api/admin/votes') {
        var aggAdmin = aggregateVotes(state.votes, state.settings.aliases);
        var aliasMapAdmin = parseAliases(state.settings.aliases);
        var votes = state.votes
          .slice()
          .reverse()
          .map(function (row) {
            var vote = mapVoteRow(row);
            var hit = aliasMapAdmin.get(vote.targetKey);
            vote.canonicalName = hit ? hit.canonicalName : vote.targetName;
            return vote;
          });
        return {
          ok: true,
          votes: votes,
          settings: state.settings,
          totals: aggAdmin.totals,
          rankings: aggAdmin.rankings,
          serverTime: nowIso(),
        };
      }

      // 진행자 전용 직접 추가: 쿠키·닉네임 중복·마감 상태를 무시한다. (실서버 POST /api/admin/votes 와 같은 규칙)
      if (method === 'POST' && path === '/api/admin/votes') {
        var addCheck = validateVoteInput(body, state.settings, { allowClosed: true });
        if (addCheck.error) return { __error: addCheck.error };
        var addValue = addCheck.value;
        var addRow = {
          id: state.nextId,
          voter_name: addValue.voterName,
          is_anonymous: addValue.isAnonymous ? 1 : 0,
          target_role: addValue.targetRole,
          target_name: addValue.targetName,
          target_key: addValue.targetKey,
          message: addValue.message,
          created_at: nowIso(),
        };
        state.nextId += 1;
        state.votes.push(addRow);
        saveState(state);
        return { ok: true, vote: mapVoteRow(addRow) };
      }

      var delMatch = path.match(/^\/api\/admin\/votes\/(\d+)$/);
      if (method === 'DELETE' && delMatch) {
        var id = Number(delMatch[1]);
        var idx = -1;
        for (var i = 0; i < state.votes.length; i++) {
          if (Number(state.votes[i].id) === id) {
            idx = i;
            break;
          }
        }
        if (idx === -1) return { __error: makeErr(404, '투표 내역을 찾을 수 없어요.', { code: 'not_found' }) };
        state.votes.splice(idx, 1);
        saveState(state);
        return { ok: true, id: id };
      }

      if (method === 'PUT' && path === '/api/admin/config') {
        var configCheck = validateConfig(body, state.settings);
        if (configCheck.error) return { __error: configCheck.error };
        state.settings = configCheck.settings;
        saveState(state);
        return { ok: true, settings: state.settings, serverTime: nowIso() };
      }
    }

    return { __error: makeErr(404, '찾을 수 없는 주소예요.') };
  }

  function request(method, path, body) {
    return new Promise(function (resolve, reject) {
      var cleanPath = String(path || '').split('?')[0].replace(/\/+$/, '') || '/';
      var state;
      try {
        state = getState();
      } catch (e) {
        reject(makeErr(500, '미리보기 데이터를 읽지 못했어요.'));
        return;
      }
      try {
        var result = route(String(method || 'GET').toUpperCase(), cleanPath, body || {}, state);
        if (result && result.__error) {
          reject(result.__error);
          return;
        }
        resolve(JSON.parse(JSON.stringify(result)));
      } catch (e) {
        reject(makeErr(500, '미리보기 처리 중 오류가 났어요.'));
      }
    });
  }

  function reset() {
    memoryState = null;
    memoryAdmin = false;
    try {
      window.localStorage.removeItem(STORAGE_KEY);
      window.localStorage.removeItem(VOTED_KEY);
      window.sessionStorage.removeItem(ADMIN_SESSION_KEY);
    } catch (e) {
      // ignore
    }
  }

  window.AwardsDemo = {
    request: request,
    reset: reset,
    STORAGE_KEY: STORAGE_KEY,
  };
})();
