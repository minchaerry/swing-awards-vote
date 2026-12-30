// 공용 도우미 (투표 · 결과 · 진행자 페이지에서 함께 사용)
(function () {
  'use strict';

  var state = { mode: 'live', checked: false };

  function isLocalHost() {
    var host = location.hostname;
    return (
      location.protocol === 'file:' ||
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '[::1]'
    );
  }

  // localhost / 127.0.0.1 / file: 에서 /api 가 실제로 없을 때만 'demo' 모드.
  // 배포된 사이트에서는 서버·D1에 오류가 나도 절대 데모 데이터로 대체하지 않습니다.
  function detectMode() {
    if (state.checked) return Promise.resolve(state.mode);
    if (!isLocalHost()) {
      state.mode = 'live';
      state.checked = true;
      return Promise.resolve('live');
    }
    if (typeof fetch !== 'function') {
      state.mode = 'demo';
      state.checked = true;
      return Promise.resolve('demo');
    }
    return fetch('/api/config', { cache: 'no-store' })
      .then(function (res) {
        var ct = (res.headers.get('content-type') || '').toLowerCase();
        if (ct.indexOf('application/json') === -1) return 'demo';
        return res
          .json()
          .then(function () {
            return 'live';
          })
          .catch(function () {
            return 'demo';
          });
      })
      .catch(function () {
        return 'demo';
      })
      .then(function (mode) {
        if (!isLocalHost()) mode = 'live';
        state.mode = mode;
        state.checked = true;
        return mode;
      });
  }

  function makeError(message, status, extra) {
    var out = { ok: false, status: status || 0, error: message || '요청을 처리하지 못했어요.' };
    if (extra) {
      if (extra.field) out.field = extra.field;
      if (extra.code) out.code = extra.code;
    }
    return out;
  }

  function defaultError(status) {
    if (status === 400) return '입력한 내용을 다시 확인해 주세요.';
    if (status === 401) return '로그인이 필요해요.';
    if (status === 403) return '지금은 할 수 없어요.';
    if (status === 404) return '찾을 수 없어요.';
    if (status >= 500) return '서버에 문제가 생겼어요. 잠시 후 다시 시도해 주세요.';
    return '요청을 처리하지 못했어요.';
  }

  function request(method, path, body) {
    return detectMode().then(function (mode) {
      if (mode === 'demo') {
        if (!window.AwardsDemo) {
          return Promise.reject(makeError('미리보기 데이터를 불러오지 못했어요.', 500));
        }
        return window.AwardsDemo.request(method, path, body);
      }
      var opts = {
        method: method,
        cache: 'no-store',
        credentials: 'same-origin',
        headers: {},
      };
      if (body !== undefined && body !== null) {
        opts.headers['content-type'] = 'application/json';
        opts.body = JSON.stringify(body);
      }
      return fetch(path, opts).then(
        function (res) {
          return res.text().then(function (text) {
            var data = null;
            try {
              data = text ? JSON.parse(text) : null;
            } catch (e) {
              data = null;
            }
            if (!res.ok || !data || data.ok !== true) {
              var extra = {};
              if (data && data.field) extra.field = data.field;
              if (data && data.code) extra.code = data.code;
              throw makeError((data && data.error) || defaultError(res.status), res.status, extra);
            }
            return data;
          });
        },
        function () {
          throw makeError('서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.', 0, { code: 'network' });
        }
      );
    });
  }

  function escapeHtml(value) {
    if (value === null || value === undefined) return '';
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function kstParts(ms) {
    var date = new Date(ms);
    try {
      var formatter = new Intl.DateTimeFormat('ko-KR', {
        timeZone: 'Asia/Seoul',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
      });
      var map = {};
      formatter.formatToParts(date).forEach(function (part) {
        map[part.type] = part.value;
      });
      return {
        year: String(map.year || '0000').replace(/\D/g, ''),
        month: String(map.month || '01').replace(/\D/g, ''),
        day: String(map.day || '01').replace(/\D/g, ''),
        hour: String(map.hour || '00').replace(/\D/g, '').padStart(2, '0'),
        minute: String(map.minute || '00').replace(/\D/g, '').padStart(2, '0'),
        second: String(map.second || '00').replace(/\D/g, '').padStart(2, '0'),
      };
    } catch (e) {
      return {
        year: String(date.getFullYear()),
        month: String(date.getMonth() + 1).padStart(2, '0'),
        day: String(date.getDate()).padStart(2, '0'),
        hour: String(date.getHours()).padStart(2, '0'),
        minute: String(date.getMinutes()).padStart(2, '0'),
        second: String(date.getSeconds()).padStart(2, '0'),
      };
    }
  }

  // "12.31 21:05"
  function formatDateTime(iso) {
    var ms = typeof iso === 'number' ? iso : Date.parse(iso);
    if (!Number.isFinite(ms)) return '';
    var p = kstParts(ms);
    return Number(p.month) + '.' + Number(p.day) + ' ' + p.hour + ':' + p.minute;
  }

  // "21:05:12"
  function formatClock(input) {
    var ms = input instanceof Date ? input.getTime() : typeof input === 'number' ? input : Date.parse(input);
    if (!Number.isFinite(ms)) return '';
    var p = kstParts(ms);
    return p.hour + ':' + p.minute + ':' + p.second;
  }

  // "2026-12-31 21:05:12" (CSV용)
  function formatFullKst(iso) {
    var ms = typeof iso === 'number' ? iso : Date.parse(iso);
    if (!Number.isFinite(ms)) return '';
    var p = kstParts(ms);
    return p.year + '-' + p.month + '-' + p.day + ' ' + p.hour + ':' + p.minute + ':' + p.second;
  }

  function roleLabel(role) {
    return role === 'follower' ? '팔뤄' : '리더';
  }

  function roleEmoji(role) {
    return role === 'follower' ? '🌹' : '👑';
  }

  function applyDemoBadge() {
    var badge = document.getElementById('previewBadge');
    if (!badge) return;
    badge.hidden = state.mode !== 'demo';
  }

  var toastTimer = null;
  function toast(message) {
    var el = document.getElementById('toast');
    if (!el) return;
    el.textContent = message;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.hidden = true;
    }, 2600);
  }

  function prefersReducedMotion() {
    try {
      return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch (e) {
      return false;
    }
  }

  window.Awards = {
    detectMode: detectMode,
    request: request,
    isLocalHost: isLocalHost,
    getMode: function () {
      return state.mode;
    },
    applyDemoBadge: applyDemoBadge,
    escapeHtml: escapeHtml,
    formatDateTime: formatDateTime,
    formatClock: formatClock,
    formatFullKst: formatFullKst,
    roleLabel: roleLabel,
    roleEmoji: roleEmoji,
    toast: toast,
    prefersReducedMotion: prefersReducedMotion,
  };
})();
