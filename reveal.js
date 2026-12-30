// 결과 발표 전용 무대 (/reveal) — 올해의 최애 리더 1위 · 최애 팔뤄 1위만 공개
// 진행자 인증(av_admin 쿠키 · GET /api/admin/votes)을 통과해야만 실명·득표율을 불러온다.
(function () {
  'use strict';

  var A = window.Awards;
  var ROLES = ['leader', 'follower'];
  var ROLE_META = {
    leader: { name: '리더', emoji: '👑' },
    follower: { name: '팔뤄', emoji: '🌹' },
  };

  var state = { data: null, revealed: { leader: false, follower: false }, loading: false };
  var els = {};
  var cards = {};

  function $(id) {
    return document.getElementById(id);
  }

  function init() {
    els.loading = $('revealLoading');
    els.lock = $('lockScreen');
    els.lockForm = $('lockForm');
    els.lockPassword = $('lockPassword');
    els.lockError = $('lockError');
    els.lockBtn = $('lockBtn');
    els.lockDemoHint = $('lockDemoHint');
    els.stage = $('revealStage');
    els.eventTitle = $('revealEventTitle');
    els.eventSubtitle = $('revealEventSubtitle');
    els.errorBanner = $('revealError');
    els.refreshBtn = $('revealRefreshBtn');
    els.revealLeaderBtn = $('revealLeaderBtn');
    els.revealFollowerBtn = $('revealFollowerBtn');
    els.revealBothBtn = $('revealBothBtn');
    els.hideAllBtn = $('hideAllBtn');
    els.canvas = $('confettiCanvas');

    ROLES.forEach(function (role) {
      var card = document.querySelector('.reveal-card[data-role="' + role + '"]');
      cards[role] = { card: card, body: card.querySelector('.reveal-card-body') };
    });

    bindEvents();
    renderCard('leader');
    renderCard('follower');
    syncButtons();

    A.detectMode().then(function () {
      A.applyDemoBadge();
      if (A.getMode() === 'demo' && els.lockDemoHint) els.lockDemoHint.hidden = false;
      load();
    });
  }

  function bindEvents() {
    els.lockForm.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var password = els.lockPassword.value;
      if (!password) {
        showLockError('비밀번호를 입력해 주세요.');
        els.lockPassword.focus();
        return;
      }
      hideLockError();
      els.lockBtn.disabled = true;
      A.request('POST', '/api/admin/login', { password: password })
        .then(function () {
          els.lockPassword.value = '';
          return load();
        })
        .catch(function (err) {
          showLockError((err && err.error) || '로그인하지 못했어요.');
          els.lockPassword.focus();
        })
        .then(function () {
          els.lockBtn.disabled = false;
        });
    });

    els.refreshBtn.addEventListener('click', function () {
      els.refreshBtn.classList.add('is-spinning');
      load();
    });

    els.revealLeaderBtn.addEventListener('click', function () {
      reveal('leader');
    });

    els.revealFollowerBtn.addEventListener('click', function () {
      reveal('follower');
    });

    els.revealBothBtn.addEventListener('click', function () {
      revealBoth();
    });

    els.hideAllBtn.addEventListener('click', function () {
      hideAll();
    });

    window.addEventListener('resize', function () {
      if (confetti.running) resizeCanvas();
    });
  }

  // ---------- 잠금 화면 · 무대 전환 ----------
  function showLockError(message) {
    els.lockError.textContent = message || '로그인하지 못했어요.';
    els.lockError.hidden = false;
  }

  function hideLockError() {
    els.lockError.hidden = true;
    els.lockError.textContent = '';
  }

  function showLoading() {
    els.loading.hidden = false;
    els.lock.hidden = true;
    els.stage.hidden = true;
  }

  function showLock() {
    els.loading.hidden = true;
    els.lock.hidden = false;
    els.stage.hidden = true;
    if (!els.lockPassword.disabled) {
      try {
        els.lockPassword.focus({ preventScroll: true });
      } catch (e) {
        // ignore
      }
    }
  }

  function showStage() {
    els.loading.hidden = true;
    els.lock.hidden = true;
    els.stage.hidden = false;
  }

  function load() {
    if (state.loading) return Promise.resolve();
    state.loading = true;
    if (!state.data && !els.stage.hidden) showLoading();
    return A.request('GET', '/api/admin/votes')
      .then(function (data) {
        state.data = data;
        els.errorBanner.hidden = true;
        els.errorBanner.textContent = '';
        showStage();
        render();
      })
      .catch(function (err) {
        if (err && err.status === 401) {
          // 세션 만료·미인증: 실명·결과를 DOM에서 지우고 잠금 화면으로
          state.data = null;
          state.revealed = { leader: false, follower: false };
          renderCard('leader');
          renderCard('follower');
          syncButtons();
          clearConfetti();
          showLock();
          return;
        }
        if (state.data) {
          els.errorBanner.textContent = (err && err.error) || '결과를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.';
          els.errorBanner.hidden = false;
        } else {
          showLock();
          showLockError((err && err.error) || '결과를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.');
        }
      })
      .then(function () {
        state.loading = false;
        els.refreshBtn.classList.remove('is-spinning');
        els.loading.hidden = true;
      });
  }

  // ---------- 렌더링 ----------
  function render() {
    if (!state.data) return;
    var settings = state.data.settings || {};
    var title = settings.title || '스프 어워드';
    els.eventTitle.textContent = title;
    els.eventSubtitle.textContent = settings.subtitle || '최애 리더 · 팔뤄 투표';
    document.title = title + ' · 시상식 결과 발표';
    ROLES.forEach(function (role) {
      renderCard(role);
    });
    syncButtons();
  }

  function renderCard(role) {
    var entry = cards[role];
    if (!entry) return;
    var revealed = state.revealed[role] === true;
    entry.card.setAttribute('data-state', revealed ? 'revealed' : 'veiled');
    entry.card.classList.toggle('is-revealed', revealed);
    entry.body.innerHTML = revealed ? winnerHtml(role) : veilHtml(role);
  }

  function veilHtml(role) {
    return (
      '<div class="reveal-veil">' +
      '<span class="reveal-veil-trophy" aria-hidden="true">🏆</span>' +
      '<span class="reveal-veil-q" aria-hidden="true">?</span>' +
      '<span class="reveal-veil-cap">' + ROLE_META[role].emoji + ' ' + ROLE_META[role].name + ' 1위 · 공개 전</span>' +
      '</div>'
    );
  }

  function round1(value) {
    return Math.round(value * 10) / 10;
  }

  // 득표율(%) — 소수 첫째 자리까지 (정수면 소수점 생략: 50 → "50%")
  function pctOf(count, denom) {
    var c = Number(count) || 0;
    var d = Number(denom) || 0;
    if (d <= 0) return null;
    return round1((c / d) * 100);
  }

  function pctText(pct) {
    return pct === null ? '—' : String(pct) + '%';
  }

  // 1위(동률이면 1위 전원) — 관리자 집계의 rank(동점은 같은 순위)를 그대로 사용
  function winnersOf(role) {
    var rankings = (state.data && state.data.rankings) || {};
    var list = rankings[role] || [];
    if (!list.length) return [];
    return list.filter(function (entry) {
      return Number(entry.rank) === 1;
    });
  }

  function winnerHtml(role) {
    var data = state.data || {};
    var totals = data.totals || {};
    var total = Number(totals.total) || 0;
    var roleTotal = Number(totals[role]) || 0;
    var winners = winnersOf(role);

    if (!winners.length) {
      return (
        '<div class="reveal-empty" role="status">집계 중</div>' +
        '<p class="reveal-empty-sub">아직 ' + ROLE_META[role].name + ' 표가 모이고 있어요.</p>'
      );
    }

    var count = Number(winners[0].count) || 0;
    var shareAll = pctOf(count, total);
    var shareRole = pctOf(count, roleTotal);
    var isTie = winners.length > 1;

    var html = '<div class="reveal-winner' + (isTie ? ' is-tie' : '') + '" data-role="' + role + '">';
    if (isTie) {
      html += '<span class="reveal-tie-badge">공동 1위 · ' + winners.length + '명</span>';
    }
    html +=
      '<p class="reveal-pct" aria-label="전체 투표 대비 ' + pctText(shareAll) + '">' +
      '<span class="reveal-pct-num">' + (shareAll === null ? '—' : String(shareAll)) + '</span>' +
      (shareAll === null ? '' : '<span class="reveal-pct-sign">%</span>') +
      '</p>';
    html += '<p class="reveal-total">전체 ' + total + '표 중 ' + count + '표</p>';
    html +=
      '<div class="reveal-names">' +
      winners
        .map(function (w) {
          return '<p class="reveal-name">' + A.escapeHtml(w.name) + '</p>';
        })
        .join('') +
      '</div>';
    html +=
      '<p class="reveal-role-note">(' + ROLE_META[role].name + ' 부문 ' + roleTotal + '표 중 ' + pctText(shareRole) + ')</p>';
    html += '</div>';
    return html;
  }

  function syncButtons() {
    var leader = state.revealed.leader === true;
    var follower = state.revealed.follower === true;
    els.revealLeaderBtn.setAttribute('aria-pressed', leader ? 'true' : 'false');
    els.revealFollowerBtn.setAttribute('aria-pressed', follower ? 'true' : 'false');
    els.revealLeaderBtn.classList.toggle('is-done', leader);
    els.revealFollowerBtn.classList.toggle('is-done', follower);
    els.revealBothBtn.classList.toggle('is-done', leader && follower);
    els.hideAllBtn.disabled = !leader && !follower;
  }

  // ---------- 발표 연출 ----------
  function reveal(role) {
    if (!state.data && !state.revealed[role]) return;
    state.revealed[role] = true;
    renderCard(role);
    syncButtons();
    burst(role);
  }

  function revealBoth() {
    state.revealed.leader = true;
    state.revealed.follower = true;
    renderCard('leader');
    renderCard('follower');
    syncButtons();
    burst('leader');
    burst('follower');
  }

  function hideAll() {
    state.revealed.leader = false;
    state.revealed.follower = false;
    renderCard('leader');
    renderCard('follower');
    syncButtons();
    clearConfetti();
  }

  // ---------- 가벼운 Canvas 컨페티 ----------
  var confetti = { ctx: null, particles: [], raf: 0, running: false, dpr: 1, w: 0, h: 0 };
  var PALETTES = {
    leader: ['#fff6e0', '#fbe8b8', '#f2d78a', '#e6bd63', '#c9963c', '#a88136'],
    follower: ['#fff1f5', '#ffd3dd', '#f08ca4', '#d85b7b', '#f2d78a', '#e6bd63'],
  };

  function resizeCanvas() {
    var canvas = els.canvas;
    if (!canvas) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var w = window.innerWidth;
    var h = window.innerHeight;
    if (confetti.w === w && confetti.h === h && confetti.dpr === dpr && canvas.width) return;
    confetti.dpr = dpr;
    confetti.w = w;
    confetti.h = h;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    if (confetti.ctx) confetti.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function burst(role) {
    if (A.prefersReducedMotion()) return;
    var canvas = els.canvas;
    if (!canvas || !canvas.getContext) return;
    if (!confetti.ctx) confetti.ctx = canvas.getContext('2d');
    if (!confetti.ctx) return;
    resizeCanvas();

    var body = cards[role] && cards[role].body;
    var rect = body ? body.getBoundingClientRect() : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
    var originX = rect.left + rect.width / 2;
    var originY = rect.top + rect.height * 0.42;
    var palette = PALETTES[role] || PALETTES.leader;
    var count = 110;

    for (var i = 0; i < count; i++) {
      var angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.2;
      var speed = 5 + Math.random() * 9.5;
      confetti.particles.push({
        x: originX + (Math.random() - 0.5) * rect.width * 0.72,
        y: originY + (Math.random() - 0.5) * 36,
        vx: Math.cos(angle) * speed * (1 + Math.random() * 0.5),
        vy: Math.sin(angle) * speed,
        w: 5 + Math.random() * 7,
        h: 8 + Math.random() * 11,
        color: palette[Math.floor(Math.random() * palette.length)],
        rot: Math.random() * Math.PI * 2,
        vr: (Math.random() - 0.5) * 0.34,
        life: 0,
        ttl: 130 + Math.floor(Math.random() * 70),
        circle: Math.random() < 0.22,
      });
    }

    if (!confetti.running) {
      confetti.running = true;
      confetti.raf = window.requestAnimationFrame(tick);
    }
  }

  function tick() {
    var ctx = confetti.ctx;
    if (!ctx) {
      confetti.running = false;
      return;
    }
    var w = confetti.w;
    var h = confetti.h;
    ctx.clearRect(0, 0, w, h);

    var list = confetti.particles;
    for (var i = list.length - 1; i >= 0; i--) {
      var p = list[i];
      p.life += 1;
      p.vy += 0.24;
      p.vx *= 0.991;
      p.vy *= 0.995;
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.vr;
      if (p.life > p.ttl || p.y > h + 40 || p.x < -60 || p.x > w + 60) {
        list.splice(i, 1);
        continue;
      }
      var fadeStart = p.ttl * 0.72;
      var alpha = p.life > fadeStart ? Math.max(0, 1 - (p.life - fadeStart) / (p.ttl - fadeStart)) : 1;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      if (p.circle) {
        ctx.beginPath();
        ctx.arc(0, 0, p.w * 0.5, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      }
      ctx.restore();
    }

    if (list.length === 0) {
      ctx.clearRect(0, 0, w, h);
      confetti.running = false;
      confetti.raf = 0;
      return;
    }
    confetti.raf = window.requestAnimationFrame(tick);
  }

  function clearConfetti() {
    confetti.particles = [];
    if (confetti.raf) {
      window.cancelAnimationFrame(confetti.raf);
      confetti.raf = 0;
    }
    confetti.running = false;
    if (confetti.ctx) confetti.ctx.clearRect(0, 0, confetti.w, confetti.h);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
