// 진행자 관리 페이지 (/admin)
(function () {
  'use strict';

  var A = window.Awards;
  var state = { data: null, loading: false, saving: false, adding: false };
  var els = {};

  function $(id) {
    return document.getElementById(id);
  }

  function init() {
    els.loginCard = $('loginCard');
    els.loginForm = $('loginForm');
    els.loginPassword = $('loginPassword');
    els.loginError = $('loginError');
    els.loginBtn = $('loginBtn');
    els.loginDemoHint = $('loginDemoHint');
    els.dashboard = $('dashboard');
    els.logoutBtn = $('logoutBtn');
    els.adminEventLine = $('adminEventLine');
    els.kpiTotal = $('adminKpiTotal');
    els.kpiLeader = $('adminKpiLeader');
    els.kpiFollower = $('adminKpiFollower');
    els.kpiMessages = $('adminKpiMessages');
    els.openBox = $('openBox');
    els.openStateText = $('openStateText');
    els.openStateHelp = $('openStateHelp');
    els.toggleOpenBtn = $('toggleOpenBtn');
    els.configForm = $('configForm');
    els.configTitle = $('configTitle');
    els.configSubtitle = $('configSubtitle');
    els.configNotice = $('configNotice');
    els.configAliases = $('configAliases');
    els.configError = $('configError');
    els.configSaveBtn = $('configSaveBtn');
    els.adminVoteCount = $('adminVoteCount');
    els.adminVoteList = $('adminVoteList');
    els.adminEmpty = $('adminEmpty');
    els.adminError = $('adminError');
    els.adminRefreshBtn = $('adminRefreshBtn');
    els.csvBtn = $('csvBtn');
    els.addVoteForm = $('addVoteForm');
    els.addAnon = $('addAnon');
    els.addVoterField = $('addVoterField');
    els.addVoterName = $('addVoterName');
    els.addRoleToggle = $('addRoleToggle');
    els.addRoleLeader = $('addRoleLeader');
    els.addRoleFollower = $('addRoleFollower');
    els.addTargetName = $('addTargetName');
    els.addMessage = $('addMessage');
    els.addVoteError = $('addVoteError');
    els.addVoteStatus = $('addVoteStatus');
    els.addVoteSubmit = $('addVoteSubmit');

    bindEvents();

    A.detectMode().then(function () {
      A.applyDemoBadge();
      if (A.getMode() === 'demo' && els.loginDemoHint) els.loginDemoHint.hidden = false;
      resumeSession();
    });
  }

  function resumeSession() {
    A.request('GET', '/api/admin/votes')
      .then(function (data) {
        state.data = data;
        showDashboard();
        fillConfigForm(data.settings || {});
        render();
      })
      .catch(function (err) {
        showLogin();
        if (err && err.status !== 401 && err.error) {
          showLoginError(err.error);
        }
      });
  }

  function bindEvents() {
    els.loginForm.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var password = els.loginPassword.value;
      if (!password) {
        showLoginError('비밀번호를 입력해 주세요.');
        els.loginPassword.focus();
        return;
      }
      hideLoginError();
      els.loginBtn.disabled = true;
      A.request('POST', '/api/admin/login', { password: password })
        .then(function () {
          els.loginPassword.value = '';
          loadDashboard(true);
        })
        .catch(function (err) {
          showLoginError((err && err.error) || '로그인하지 못했어요.');
          els.loginPassword.focus();
        })
        .then(function () {
          els.loginBtn.disabled = false;
        });
    });

    els.logoutBtn.addEventListener('click', function () {
      A.request('POST', '/api/admin/logout')
        .then(function () {
          showLogin();
          A.toast('로그아웃했어요.');
        })
        .catch(function () {
          showLogin();
        });
    });

    els.adminRefreshBtn.addEventListener('click', function () {
      els.adminRefreshBtn.classList.add('is-spinning');
      loadDashboard(false);
    });

    els.csvBtn.addEventListener('click', downloadCsv);

    els.toggleOpenBtn.addEventListener('click', onToggleOpen);

    els.configForm.addEventListener('submit', function (ev) {
      ev.preventDefault();
      onSaveConfig();
    });

    els.addAnon.addEventListener('change', syncAddAnon);
    els.addRoleToggle.addEventListener('change', syncAddRole);
    els.addVoteForm.addEventListener('submit', function (ev) {
      ev.preventDefault();
      onAddVote();
    });
    syncAddAnon();
    syncAddRole();

    els.adminVoteList.addEventListener('click', function (ev) {
      var target = ev.target;
      var btn = target && target.closest ? target.closest('button.btn-delete') : null;
      if (!btn) return;
      var id = Number(btn.getAttribute('data-id'));
      if (!id) return;
      if (!window.confirm('#' + id + ' 투표를 삭제할까요? 되돌릴 수 없어요.')) return;
      btn.disabled = true;
      A.request('DELETE', '/api/admin/votes/' + id)
        .then(function () {
          A.toast('#' + id + ' 투표를 삭제했어요.');
          loadDashboard(false);
        })
        .catch(function (err) {
          btn.disabled = false;
          if (err && err.status === 401) {
            showLogin();
            return;
          }
          A.toast((err && err.error) || '삭제하지 못했어요.');
        });
    });
  }

  function showLoginError(message) {
    els.loginError.textContent = message || '로그인하지 못했어요.';
    els.loginError.hidden = false;
  }

  function hideLoginError() {
    els.loginError.hidden = true;
    els.loginError.textContent = '';
  }

  function showLogin() {
    state.data = null;
    els.loginCard.hidden = false;
    els.dashboard.hidden = true;
    els.logoutBtn.hidden = true;
    if (els.addVoteError) els.addVoteError.hidden = true;
    if (els.addVoteStatus) els.addVoteStatus.hidden = true;
  }

  function showDashboard() {
    els.loginCard.hidden = true;
    els.dashboard.hidden = false;
    els.logoutBtn.hidden = false;
    hideLoginError();
  }

  function loadDashboard(fromLogin) {
    if (state.loading) return;
    state.loading = true;
    A.request('GET', '/api/admin/votes')
      .then(function (data) {
        state.data = data;
        els.adminError.hidden = true;
        showDashboard();
        fillConfigForm(data.settings || {});
        render();
        if (fromLogin) A.toast('환영해요! 진행자 모드로 들어왔어요.');
      })
      .catch(function (err) {
        if (err && err.status === 401) {
          showLogin();
          return;
        }
        els.adminError.textContent = (err && err.error) || '투표 내역을 불러오지 못했어요.';
        els.adminError.hidden = false;
      })
      .then(function () {
        state.loading = false;
        els.adminRefreshBtn.classList.remove('is-spinning');
      });
  }

  function fillConfigForm(settings) {
    els.configTitle.value = settings.title || '';
    els.configSubtitle.value = settings.subtitle || '';
    els.configNotice.value = settings.notice || '';
    els.configAliases.value = settings.aliases || '';
  }

  function render() {
    var data = state.data;
    if (!data) return;
    var settings = data.settings || {};
    var totals = data.totals || {};

    els.adminEventLine.textContent = (settings.title || '스프 어워드') + ' · ' + (settings.subtitle || '');
    els.kpiTotal.textContent = String(Number(totals.total) || 0);
    els.kpiLeader.textContent = String(Number(totals.leader) || 0);
    els.kpiFollower.textContent = String(Number(totals.follower) || 0);
    els.kpiMessages.textContent = String(Number(totals.messages) || 0);

    var open = settings.open === true;
    els.openBox.classList.toggle('is-closed', !open);
    els.openBox.classList.toggle('is-open', open);
    els.openStateText.textContent = open ? '투표 받는 중' : '투표 마감됨';
    els.openStateHelp.textContent = open
      ? '참가자들이 지금 투표를 보낼 수 있어요.'
      : '지금은 참가자들이 투표를 보낼 수 없어요. 다시 열 수 있어요.';
    els.toggleOpenBtn.textContent = open ? '투표 닫기' : '투표 열기';

    renderVotes(data.votes || []);
  }

  function renderVotes(votes) {
    els.adminVoteCount.textContent = String(votes.length);
    els.adminEmpty.hidden = votes.length !== 0;

    els.adminVoteList.innerHTML = votes
      .map(function (v) {
        var role = v.targetRole === 'follower' ? 'follower' : 'leader';
        var roleText = role === 'follower' ? '🌹 팔뤄' : '👑 리더';
        var who = v.isAnonymous
          ? '<span class="badge badge-anon">익명</span>'
          : '<span class="vote-voter">' + A.escapeHtml(v.voterName) + '</span>';
        var message = v.message
          ? '<p class="admin-vote-msg">“' + A.escapeHtml(v.message) + '”</p>'
          : '<p class="no-msg">한 마디 없음</p>';
        var aliasTag =
          v.canonicalName && v.canonicalName !== v.targetName
            ? ' <span class="alias-tag" title="같은 사람 합치기로 합산됨">→ ' + A.escapeHtml(v.canonicalName) + '</span>'
            : '';
        return (
          '<li class="admin-vote">' +
          '<div class="admin-vote-top">' +
          '<span class="vote-id">#' + Number(v.id) + '</span>' +
          '<span class="vote-time">' + A.escapeHtml(A.formatDateTime(v.createdAt)) + '</span>' +
          who +
          '<span class="badge badge-' + role + '">' + roleText + '</span>' +
          '<button type="button" class="btn-delete" data-id="' + Number(v.id) + '">삭제</button>' +
          '</div>' +
          '<div class="admin-vote-target">최애: <strong>' + A.escapeHtml(v.targetName) + '</strong>' + aliasTag + '</div>' +
          message +
          '</li>'
        );
      })
      .join('');
  }

  function onToggleOpen() {
    if (!state.data || state.saving) return;
    var next = state.data.settings.open !== true;
    state.saving = true;
    els.toggleOpenBtn.disabled = true;
    A.request('PUT', '/api/admin/config', { open: next })
      .then(function (res) {
        state.data.settings = res.settings;
        render();
        A.toast(next ? '투표를 다시 열었어요.' : '투표를 닫았어요. 이제 새 투표는 받지 않아요.');
      })
      .catch(function (err) {
        if (err && err.status === 401) {
          showLogin();
          return;
        }
        A.toast((err && err.error) || '투표 상태를 바꾸지 못했어요.');
      })
      .then(function () {
        state.saving = false;
        els.toggleOpenBtn.disabled = false;
      });
  }

  function showConfigError(message, fieldEl) {
    els.configError.textContent = message || '설정을 저장하지 못했어요.';
    els.configError.hidden = false;
    if (fieldEl) fieldEl.focus();
  }

  function onSaveConfig() {
    if (state.saving) return;
    els.configError.hidden = true;
    els.configError.textContent = '';
    var title = els.configTitle.value.replace(/\s+/g, ' ').trim();
    var subtitle = els.configSubtitle.value.replace(/\s+/g, ' ').trim();
    var notice = els.configNotice.value.trim();
    var aliases = els.configAliases.value.trim();

    if (!title) {
      showConfigError('행사 타이틀을 입력해 주세요.', els.configTitle);
      return;
    }
    if (!subtitle) {
      showConfigError('부제를 입력해 주세요.', els.configSubtitle);
      return;
    }
    if (Array.from(notice).length > 300) {
      showConfigError('공지는 300자까지 쓸 수 있어요.', els.configNotice);
      return;
    }
    if (Array.from(aliases).length > 4000) {
      showConfigError('별칭 설정은 4000자까지 쓸 수 있어요.', els.configAliases);
      return;
    }

    state.saving = true;
    els.configSaveBtn.disabled = true;
    A.request('PUT', '/api/admin/config', { title: title, subtitle: subtitle, notice: notice, aliases: aliases })
      .then(function (res) {
        state.data.settings = res.settings;
        // 별칭 저장은 관리자 목록의 '→ 대표닉네임' 표시에도 바로 반영되도록 내역을 다시 불러온다
        return A.request('GET', '/api/admin/votes')
          .then(function (fresh) {
            state.data = fresh;
          })
          .catch(function () {
            // 다시 불러오기에 실패해도 저장된 설정은 이미 state.data.settings에 반영됨
          });
      })
      .then(function () {
        render();
        A.toast('행사 설정을 저장했어요.');
      })
      .catch(function (err) {
        if (err && err.status === 401) {
          showLogin();
          return;
        }
        var fieldEl = null;
        if (err && err.field === 'title') fieldEl = els.configTitle;
        else if (err && err.field === 'subtitle') fieldEl = els.configSubtitle;
        else if (err && err.field === 'notice') fieldEl = els.configNotice;
        else if (err && err.field === 'aliases') fieldEl = els.configAliases;
        showConfigError((err && err.error) || '설정을 저장하지 못했어요.', fieldEl);
      })
      .then(function () {
        state.saving = false;
        els.configSaveBtn.disabled = false;
      });
  }

  // ---------- 관리자 전용: 투표 직접 추가 ----------
  function syncAddAnon() {
    var anon = els.addAnon.checked;
    els.addVoterField.hidden = anon;
    els.addVoterName.disabled = anon;
    if (!anon && !els.addVoteForm.contains(document.activeElement)) {
      // 입력칸이 다시 보일 때만 포커스를 옮긴다 (페이지 첫 로드 시에는 건드리지 않음)
      if (!els.dashboard.hidden) els.addVoterName.focus();
    }
  }

  function syncAddRole() {
    var leader = els.addRoleLeader.checked;
    var follower = els.addRoleFollower.checked;
    els.addRoleLeader.parentNode.classList.toggle('is-selected', leader);
    els.addRoleFollower.parentNode.classList.toggle('is-selected', follower);
  }

  function hideAddError() {
    els.addVoteError.hidden = true;
    els.addVoteError.textContent = '';
    els.addVoterName.classList.remove('is-invalid');
    els.addTargetName.classList.remove('is-invalid');
    els.addMessage.classList.remove('is-invalid');
  }

  function showAddError(message, fieldEl) {
    els.addVoteError.textContent = message || '표를 추가하지 못했어요.';
    els.addVoteError.hidden = false;
    if (fieldEl) {
      if (fieldEl.classList) fieldEl.classList.add('is-invalid');
      fieldEl.focus();
    }
  }

  function onAddVote() {
    if (state.adding) return;
    hideAddError();
    els.addVoteStatus.hidden = true;
    els.addVoteStatus.textContent = '';

    var isAnonymous = els.addAnon.checked;
    var voterName = els.addVoterName.value.replace(/\s+/g, ' ').trim();
    var roleInput = document.querySelector('input[name="addTargetRole"]:checked');
    var targetRole = roleInput ? roleInput.value : '';
    var targetName = els.addTargetName.value.replace(/\s+/g, ' ').trim();
    var message = els.addMessage.value.trim();

    if (!isAnonymous && !voterName) {
      showAddError('보낸 사람 닉네임을 적어주세요.', els.addVoterName);
      return;
    }
    if (!isAnonymous && Array.from(voterName).length > 20) {
      showAddError('닉네임은 20자까지 쓸 수 있어요.', els.addVoterName);
      return;
    }
    if (targetRole !== 'leader' && targetRole !== 'follower') {
      showAddError('최애가 리더인지 팔뤄인지 골라주세요.');
      return;
    }
    if (!targetName) {
      showAddError('최애 닉네임을 적어주세요.', els.addTargetName);
      return;
    }
    if (Array.from(targetName).length > 30) {
      showAddError('최애 닉네임은 30자까지 쓸 수 있어요.', els.addTargetName);
      return;
    }
    if (Array.from(message).length > 300) {
      showAddError('한 마디는 300자까지 쓸 수 있어요.', els.addMessage);
      return;
    }

    var payload = { isAnonymous: isAnonymous, targetRole: targetRole, targetName: targetName, message: message };
    if (!isAnonymous) payload.voterName = voterName;

    state.adding = true;
    els.addVoteSubmit.disabled = true;
    var added = false;
    A.request('POST', '/api/admin/votes', payload)
      .then(function (res) {
        added = true;
        var vote = res.vote || {};
        // 연속 입력이 편하도록 글자 입력칸만 비운다 (익명 체크·리더/팔뤄 선택은 그대로)
        els.addVoterName.value = '';
        els.addTargetName.value = '';
        els.addMessage.value = '';
        var who = vote.isAnonymous ? '익명' : vote.voterName || '익명';
        els.addVoteStatus.textContent =
          '✓ #' + Number(vote.id) + ' 추가 완료 · ' + who + ' · ' + A.roleEmoji(vote.targetRole) + ' ' + A.roleLabel(vote.targetRole) + ' → ' + (vote.targetName || '');
        els.addVoteStatus.hidden = false;
        A.toast('표를 추가했어요. (#' + Number(vote.id) + ')');
        return A.request('GET', '/api/admin/votes').then(function (fresh) {
          state.data = fresh;
          render();
        });
      })
      .catch(function (err) {
        if (err && err.status === 401) {
          showLogin();
          return;
        }
        var fieldEl = null;
        if (err && err.field === 'voterName') fieldEl = els.addVoterName;
        else if (err && err.field === 'targetName') fieldEl = els.addTargetName;
        else if (err && err.field === 'message') fieldEl = els.addMessage;
        showAddError((err && err.error) || '표를 추가하지 못했어요.', fieldEl);
      })
      .then(function () {
        state.adding = false;
        els.addVoteSubmit.disabled = false;
        if (added) els.addTargetName.focus();
      });
  }

  function csvCell(value) {
    var s = value === null || value === undefined ? '' : String(value);
    if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function buildCsv(votes) {
    var header = ['번호', '보낸사람', '익명', '구분', '최애', '한마디', '보낸시각'];
    var lines = [header.map(csvCell).join(',')];
    votes.forEach(function (v) {
      lines.push(
        [
          v.id,
          v.voterName,
          v.isAnonymous ? 'Y' : 'N',
          v.roleLabel || (v.targetRole === 'follower' ? '팔뤄' : '리더'),
          v.targetName,
          v.message || '',
          A.formatFullKst(v.createdAt) || v.createdAt,
        ]
          .map(csvCell)
          .join(',')
      );
    });
    return '\uFEFF' + lines.join('\r\n');
  }

  function downloadCsv() {
    if (!state.data) return;
    var csv = buildCsv(state.data.votes || []);
    var blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var now = new Date();
    function pad(n) {
      return String(n).padStart(2, '0');
    }
    var stamp =
      now.getFullYear() + pad(now.getMonth() + 1) + pad(now.getDate()) + '-' + pad(now.getHours()) + pad(now.getMinutes());
    var a = document.createElement('a');
    a.href = url;
    a.download = 'swing-awards-votes-' + stamp + '.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);
    A.toast('CSV 파일을 내려받았어요.');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
