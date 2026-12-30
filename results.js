// 실시간 결과 페이지 (/results)
(function () {
  'use strict';

  var A = window.Awards;
  var AUTO_KEY = 'swing_awards_auto_v1';
  var TAB_META = {
    all: { scope: '전체 득표 기준' },
    leader: { scope: '최애 리더 득표 기준' },
    follower: { scope: '최애 팔뤄 득표 기준' },
  };
  var EMPTY_TITLE = {
    all: '아직 도착한 투표가 없어요',
    leader: '아직 리더 표가 없어요',
    follower: '아직 팔뤄 표가 없어요',
  };

  var state = { data: null, tab: 'all', filter: null, auto: true, timer: null, loading: false };
  var els = {};

  function $(id) {
    return document.getElementById(id);
  }

  function init() {
    els.eventTitle = $('eventTitle');
    els.eventSubtitle = $('eventSubtitle');
    els.noticeBanner = $('noticeBanner');
    els.errorBanner = $('errorBanner');
    els.livePill = $('livePill');
    els.voteStatusChip = $('voteStatusChip');
    els.updatedAt = $('updatedAt');
    els.refreshBtn = $('refreshBtn');
    els.autoToggle = $('autoRefreshToggle');
    els.kpiTotal = $('kpiTotal');
    els.kpiLeader = $('kpiLeader');
    els.kpiFollower = $('kpiFollower');
    els.kpiMessages = $('kpiMessages');
    els.tabButtons = Array.prototype.slice.call(document.querySelectorAll('.tab'));
    els.rankingScopeText = $('rankingScopeText');
    els.podium = $('podium');
    els.rankList = $('rankList');
    els.emptyResults = $('emptyResults');
    els.messageCountChip = $('messageCountChip');
    els.messageFilterBar = $('messageFilterBar');
    els.messageFilterText = $('messageFilterText');
    els.clearFilterBtn = $('clearFilterBtn');
    els.messageFeed = $('messageFeed');
    els.emptyMessages = $('emptyMessages');
    els.messagesSection = $('messagesSection');

    state.auto = readAutoPref();
    els.autoToggle.checked = state.auto;
    bindEvents();

    A.detectMode().then(function () {
      A.applyDemoBadge();
      load(true);
    });
  }

  function readAutoPref() {
    try {
      var saved = window.localStorage.getItem(AUTO_KEY);
      if (saved === '0') return false;
      if (saved === '1') return true;
    } catch (e) {
      // ignore
    }
    return true;
  }

  function writeAutoPref(value) {
    try {
      window.localStorage.setItem(AUTO_KEY, value ? '1' : '0');
    } catch (e) {
      // ignore
    }
  }

  function bindEvents() {
    els.tabButtons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        setTab(btn.getAttribute('data-tab'));
      });
    });

    els.refreshBtn.addEventListener('click', function () {
      els.refreshBtn.classList.add('is-spinning');
      load(true);
    });

    els.autoToggle.addEventListener('change', function () {
      state.auto = !!els.autoToggle.checked;
      writeAutoPref(state.auto);
      scheduleAuto();
      if (state.auto) load(true);
    });

    els.clearFilterBtn.addEventListener('click', function () {
      state.filter = null;
      renderAll();
    });

    els.podium.addEventListener('click', onCandidateClick);
    els.rankList.addEventListener('click', onCandidateClick);

    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && state.auto) load(false);
    });
  }

  function setTab(tab) {
    if (!TAB_META[tab] || state.tab === tab) return;
    state.tab = tab;
    state.filter = null;
    renderAll();
  }

  function onCandidateClick(ev) {
    var target = ev.target;
    var btn = target && target.closest ? target.closest('button[data-key]') : null;
    if (!btn) return;
    var key = btn.getAttribute('data-key') || '';
    var name = btn.getAttribute('data-name') || '';
    var role = state.tab === 'all' ? null : state.tab;
    if (state.filter && state.filter.key === key && state.filter.role === role) {
      state.filter = null;
    } else {
      state.filter = { key: key, role: role, name: name };
    }
    renderAll();
    if (state.filter && window.innerWidth < 900) {
      els.messagesSection.scrollIntoView({
        behavior: A.prefersReducedMotion() ? 'auto' : 'smooth',
        block: 'start',
      });
    }
  }

  function load(showError) {
    if (state.loading) return;
    state.loading = true;
    els.refreshBtn.classList.add('is-spinning');
    A.request('GET', '/api/results')
      .then(function (data) {
        state.data = data;
        els.errorBanner.hidden = true;
        renderAll();
        els.updatedAt.textContent = A.formatClock(new Date()) + ' 갱신';
      })
      .catch(function (err) {
        if (!state.data) {
          els.errorBanner.textContent =
            (err && err.error) || '결과를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.';
          els.errorBanner.hidden = false;
          els.updatedAt.textContent = '연결 실패';
        } else if (showError) {
          els.updatedAt.textContent = '갱신 실패 · ' + A.formatClock(new Date());
        } else {
          els.updatedAt.textContent = '갱신 실패 · ' + A.formatClock(new Date());
        }
      })
      .then(function () {
        state.loading = false;
        els.refreshBtn.classList.remove('is-spinning');
        scheduleAuto();
      });
  }

  function scheduleAuto() {
    if (state.timer) {
      clearInterval(state.timer);
      state.timer = null;
    }
    if (state.auto) {
      state.timer = setInterval(function () {
        load(false);
      }, 10000);
    }
  }

  function renderAll() {
    var data = state.data;
    if (!data) return;
    var settings = data.settings || {};

    var title = settings.title || '스프 어워드';
    var subtitle = settings.subtitle || '최애 리더 · 팔뤄 투표';
    els.eventTitle.textContent = title;
    els.eventSubtitle.textContent = subtitle;
    document.title = title + ' · 실시간 결과';

    if (settings.notice) {
      els.noticeBanner.textContent = settings.notice;
      els.noticeBanner.hidden = false;
    } else {
      els.noticeBanner.hidden = true;
      els.noticeBanner.textContent = '';
    }
    els.voteStatusChip.hidden = settings.open === true;

    var totals = data.totals || {};
    els.kpiTotal.textContent = String(Number(totals.total) || 0);
    els.kpiLeader.textContent = String(Number(totals.leader) || 0);
    els.kpiFollower.textContent = String(Number(totals.follower) || 0);
    els.kpiMessages.textContent = String(Number(totals.messages) || 0);

    els.tabButtons.forEach(function (btn) {
      var active = btn.getAttribute('data-tab') === state.tab;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      btn.setAttribute('tabindex', active ? '0' : '-1');
    });

    renderRankings();
    renderMessages();
  }

  function getTabList() {
    return (state.data && state.data.rankings && state.data.rankings[state.tab]) || [];
  }

  function isSelected(key, role) {
    return !!(state.filter && state.filter.key === key && state.filter.role === role);
  }

  function formatShare(share) {
    var rounded = Math.round((Number(share) || 0) * 10) / 10;
    return String(rounded);
  }

  function barWidth(count, topCount) {
    if (!topCount) return 0;
    var pct = (count / topCount) * 100;
    return Math.round(Math.max(4, pct) * 10) / 10;
  }

  // 닉네임 렌더링: 첫 글자만 보여주고 나머지는 글자 수만큼 모자이크 블록으로 가린다.
  // (서버가 내려준 첫 글자와 가린 글자 수만 사용 — 원본 닉네임은 DOM에 들어가지 않음)
  function maskHtml(first, maskCount) {
    var html = '<span class="name-first">' + A.escapeHtml(first) + '</span>';
    var count = Math.max(0, Number(maskCount) || 0);
    if (count > 0) {
      html += '<span class="name-mosaic" aria-hidden="true">';
      for (var i = 0; i < count; i++) html += '<i></i>';
      html += '</span>';
    }
    return html;
  }

  function renderRankings() {
    var list = getTabList();
    var filterRole = state.tab === 'all' ? null : state.tab;

    if (state.filter && filterRole !== null && state.filter.role !== filterRole) state.filter = null;
    if (state.filter && !list.some(function (entry) { return entry.key === state.filter.key; })) {
      state.filter = null;
    }

    els.rankingScopeText.textContent = TAB_META[state.tab].scope + ' · ' + list.length + '명';

    if (list.length === 0) {
      els.podium.innerHTML = '';
      els.rankList.innerHTML = '';
      els.emptyResults.hidden = false;
      els.emptyResults.innerHTML =
        '<p class="empty-title">' + EMPTY_TITLE[state.tab] + '</p>' +
        '<p class="empty-sub">첫 번째 최애에게 한 표를 보내 주세요!</p>' +
        '<a class="btn-primary btn-link" href="/">투표하러 가기 →</a>';
      return;
    }

    els.emptyResults.hidden = true;
    var topCount = list[0].count;

    els.podium.innerHTML = list
      .slice(0, 3)
      .map(function (entry, index) {
        var pos = index + 1;
        var medal = ['🥇', '🥈', '🥉'][index];
        var role = entry.role === 'follower' ? 'follower' : 'leader';
        var roleText = role === 'follower' ? '🌹 팔뤄' : '👑 리더';
        var selected = isSelected(entry.key, filterRole);
        var width = barWidth(entry.count, topCount);
        var masked = entry.nameMasked || entry.nameFirst || '';
        return (
          '<button type="button" class="podium-card podium-' + pos + (selected ? ' is-selected' : '') + '"' +
          ' data-key="' + A.escapeHtml(entry.key) + '" data-name="' + A.escapeHtml(masked) + '"' +
          ' aria-pressed="' + (selected ? 'true' : 'false') + '"' +
          ' aria-label="' + pos + '위 ' + A.escapeHtml(masked) + ', ' + entry.count + '표, ' + formatShare(entry.share) + '퍼센트. 한 마디 보기">' +
          '<span class="podium-info">' +
          (pos === 1 ? '<span class="podium-crown" aria-hidden="true">👑</span>' : '') +
          '<span class="podium-medal" aria-hidden="true">' + medal + '</span>' +
          '<span class="podium-rank">' + pos + '위</span>' +
          '<span class="podium-name">' + maskHtml(entry.nameFirst, entry.nameMaskCount) + '</span>' +
          '<span class="badge badge-' + role + '">' + roleText + '</span>' +
          '<span class="podium-count"><strong>' + entry.count + '</strong>표</span>' +
          '<span class="podium-share">' + formatShare(entry.share) + '%</span>' +
          '<span class="podium-bar" aria-hidden="true"><span class="podium-bar-fill" style="width:' + width + '%"></span></span>' +
          '</span>' +
          '<span class="podium-pedestal" aria-hidden="true">' +
          '<span class="podium-pedestal-no">' + pos + '</span>' +
          '</span>' +
          '</button>'
        );
      })
      .join('');

    els.rankList.innerHTML = list
      .map(function (entry, index) {
        var role = entry.role === 'follower' ? 'follower' : 'leader';
        var isFollower = role === 'follower';
        var roleText = isFollower ? '🌹 팔뤄' : '👑 리더';
        var selected = isSelected(entry.key, filterRole);
        var width = barWidth(entry.count, topCount);
        var masked = entry.nameMasked || entry.nameFirst || '';
        return (
          '<li><button type="button" class="rank-row-btn' +
          (index < 3 ? ' is-podium' : '') +
          (selected ? ' is-selected' : '') +
          '" data-key="' + A.escapeHtml(entry.key) + '" data-name="' + A.escapeHtml(masked) + '"' +
          ' aria-pressed="' + (selected ? 'true' : 'false') + '">' +
          '<span class="rank-no" aria-hidden="true">' + entry.rank + '</span>' +
          '<span class="rank-main">' +
          '<span class="rank-name"><span class="masked-name">' + maskHtml(entry.nameFirst, entry.nameMaskCount) + '</span>' +
          '<span class="badge badge-' + role + '">' + roleText + '</span>' +
          '</span>' +
          '<span class="rank-bar" aria-hidden="true"><span class="rank-bar-fill' + (isFollower ? ' follower' : '') + '" style="width:' + width + '%"></span></span>' +
          '</span>' +
          '<span class="rank-count">' + entry.count + '표</span>' +
          '<span class="rank-pct">' + formatShare(entry.share) + '%</span>' +
          '</button></li>'
        );
      })
      .join('');
  }

  function renderMessages() {
    var all = (state.data && state.data.messages) || [];
    var list = all.filter(function (m) {
      if (!state.filter) return true;
      if (m.targetKey !== state.filter.key) return false;
      if (state.filter.role && m.targetRole !== state.filter.role) return false;
      return true;
    });

    els.messageCountChip.textContent = String(list.length);

    if (state.filter) {
      els.messageFilterBar.hidden = false;
      els.messageFilterText.textContent = state.filter.name + '에게 온 한 마디만 보는 중';
    } else {
      els.messageFilterBar.hidden = true;
      els.messageFilterText.textContent = '';
    }

    if (list.length === 0) {
      els.messageFeed.innerHTML = '';
      els.emptyMessages.hidden = false;
      els.emptyMessages.textContent = state.filter
        ? state.filter.name + '에게 아직 도착한 한 마디가 없어요.'
        : '아직 도착한 한 마디가 없어요.';
      return;
    }

    els.emptyMessages.hidden = true;
    els.messageFeed.innerHTML = list
      .map(function (m) {
        var role = m.targetRole === 'follower' ? 'follower' : 'leader';
        var roleText = role === 'follower' ? '🌹 팔뤄' : '👑 리더';
        var fromName = m.isAnonymous ? '익명' : m.voterName;
        return (
          '<article class="message-card">' +
          '<div class="message-head">' +
          '<span class="message-to">To. <strong class="message-target">' + maskHtml(m.targetNameFirst, m.targetNameMaskCount) + '</strong></span>' +
          '<span class="badge badge-' + role + '">' + roleText + '</span>' +
          '</div>' +
          '<p class="message-body">' + A.escapeHtml(m.message) + '</p>' +
          '<div class="message-foot">' +
          '<span class="message-from">from. <strong>' + A.escapeHtml(fromName) + '</strong></span>' +
          '<time class="message-time" datetime="' + A.escapeHtml(m.createdAt) + '">' + A.escapeHtml(A.formatDateTime(m.createdAt)) + '</time>' +
          '</div>' +
          '</article>'
        );
      })
      .join('');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
