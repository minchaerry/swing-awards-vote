// 투표 페이지 (/)
(function () {
  'use strict';

  var A = window.Awards;
  var VOTED_KEY = 'swing_awards_voted_v1';
  var settings = null;
  var submitting = false;
  var els = {};

  function $(id) {
    return document.getElementById(id);
  }

  function readVotedFlag() {
    try {
      return window.localStorage.getItem(VOTED_KEY) === '1';
    } catch (e) {
      return false;
    }
  }

  function setVotedFlag() {
    try {
      window.localStorage.setItem(VOTED_KEY, '1');
    } catch (e) {
      // 저장소를 못 써도 서버 쿠키가 막아 준다
    }
  }

  function init() {
    els.form = $('voteForm');
    els.checkNickname = $('checkNickname');
    els.checkAnon = $('checkAnon');
    els.nicknameField = $('nicknameField');
    els.voterName = $('voterName');
    els.roleGrid = $('roleChoices');
    els.roleInputs = Array.prototype.slice.call(document.querySelectorAll('input[name="targetRole"]'));
    els.roleCards = Array.prototype.slice.call(document.querySelectorAll('.role-card'));
    els.targetName = $('targetName');
    els.message = $('message');
    els.messageCount = $('messageCount');
    els.counter = document.querySelector('.char-counter');
    els.formError = $('formError');
    els.submitBtn = $('submitBtn');
    els.submitLabel = els.submitBtn.querySelector('.btn-label');
    els.voteSection = $('voteSection');
    els.donePanel = $('donePanel');
    els.alreadyVotedPanel = $('alreadyVotedPanel');
    els.closedPanel = $('closedPanel');
    els.closedText = $('closedText');
    els.noticeBanner = $('noticeBanner');
    els.eventTitle = $('eventTitle');
    els.eventSubtitle = $('eventSubtitle');
    els.voteCountText = $('voteCountText');

    bindEvents();
    syncIdentity();
    syncRoleCards();
    updateCounter();

    A.detectMode().then(function () {
      A.applyDemoBadge();
      loadConfig();
    });
  }

  function loadConfig() {
    A.request('GET', '/api/config')
      .then(function (data) {
        applyConfig(data);
      })
      .catch(function (err) {
        showError((err && err.error) || '투표 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.');
      });
  }

  function applyConfig(data) {
    settings = (data && data.settings) || {};
    var title = settings.title || '스프 어워드';
    var subtitle = settings.subtitle || '최애 리더 · 팔뤄 투표';
    els.eventTitle.textContent = title;
    els.eventSubtitle.textContent = subtitle;
    document.title = title + ' · 최애 리더 · 팔뤄 투표';

    if (settings.notice) {
      els.noticeBanner.textContent = settings.notice;
      els.noticeBanner.hidden = false;
    } else {
      els.noticeBanner.hidden = true;
      els.noticeBanner.textContent = '';
    }

    els.voteCountText.innerHTML = '지금까지 <strong>' + Number(data.totalVotes || 0) + '</strong>표 도착';

    if (settings.open !== true) {
      showClosed(settings);
      return;
    }

    // 이 브라우저가 이미 투표했으면(서버 쿠키 또는 로컬 기록) 투표 폼 대신 완료 안내 카드
    if (data.alreadyVoted || readVotedFlag()) {
      showAlreadyVoted();
    }
  }

  function bindEvents() {
    els.checkNickname.addEventListener('change', function () {
      if (els.checkNickname.checked) els.checkAnon.checked = false;
      clearFieldState(els.voterName);
      syncIdentity();
    });
    els.checkAnon.addEventListener('change', function () {
      if (els.checkAnon.checked) els.checkNickname.checked = false;
      clearFieldState(els.voterName);
      syncIdentity();
    });

    els.roleInputs.forEach(function (input) {
      input.addEventListener('change', function () {
        els.roleGrid.classList.remove('is-invalid');
        syncRoleCards();
      });
    });

    els.voterName.addEventListener('input', function () {
      clearFieldState(els.voterName);
    });
    els.targetName.addEventListener('input', function () {
      clearFieldState(els.targetName);
    });
    els.message.addEventListener('input', function () {
      clearFieldState(els.message);
      updateCounter();
    });

    els.form.addEventListener('submit', onSubmit);
  }

  function syncIdentity() {
    var useNickname = els.checkNickname.checked;
    els.nicknameField.hidden = !useNickname;
    els.voterName.disabled = !useNickname;
    els.voterName.required = useNickname;
  }

  function syncRoleCards() {
    els.roleCards.forEach(function (card) {
      var input = card.querySelector('input[name="targetRole"]');
      card.classList.toggle('is-selected', !!(input && input.checked));
    });
  }

  function updateCounter() {
    var len = Array.from(els.message.value).length;
    els.messageCount.textContent = String(len);
    els.counter.classList.toggle('is-near', len >= 260 && len < 300);
    els.counter.classList.toggle('is-full', len >= 300);
  }

  function markInvalid(field) {
    clearFieldState(els.voterName);
    clearFieldState(els.targetName);
    clearFieldState(els.message);
    els.roleGrid.classList.remove('is-invalid');
    if (field === 'voterName') els.voterName.classList.add('is-invalid');
    else if (field === 'targetName') els.targetName.classList.add('is-invalid');
    else if (field === 'message') els.message.classList.add('is-invalid');
    else if (field === 'targetRole') els.roleGrid.classList.add('is-invalid');
  }

  function clearFieldState(el) {
    if (el) el.classList.remove('is-invalid');
    if (els.roleGrid) els.roleGrid.classList.remove('is-invalid');
  }

  function clearError() {
    els.formError.hidden = true;
    els.formError.textContent = '';
    markInvalid(null);
  }

  function showError(message, field) {
    els.formError.textContent = message || '입력한 내용을 다시 확인해 주세요.';
    els.formError.hidden = false;
    if (field) markInvalid(field);
  }

  function focusField(field) {
    if (field === 'voterName') {
      if (!els.voterName.disabled) els.voterName.focus();
      else els.checkNickname.focus();
    } else if (field === 'targetRole') {
      if (els.roleInputs[0]) els.roleInputs[0].focus();
    } else if (field === 'targetName') {
      els.targetName.focus();
    } else if (field === 'message') {
      els.message.focus();
    }
  }

  function setSubmitting(busy) {
    els.submitBtn.disabled = busy;
    els.submitBtn.setAttribute('aria-busy', busy ? 'true' : 'false');
    els.submitLabel.textContent = busy ? '보내는 중…' : '투표 제출하기 ✨';
  }

  function onSubmit(ev) {
    ev.preventDefault();
    if (submitting) return;
    clearError();

    var identityChosen = els.checkNickname.checked || els.checkAnon.checked;
    if (!identityChosen) {
      showError("닉네임을 적거나, '익명'을 체크해 주세요.", 'voterName');
      els.checkNickname.focus();
      return;
    }

    var anonymous = els.checkAnon.checked;
    var voterName = els.voterName.value.replace(/\s+/g, ' ').trim();
    if (!anonymous) {
      if (!voterName) {
        showError('닉네임을 적어주세요.', 'voterName');
        els.voterName.focus();
        return;
      }
      if (Array.from(voterName).length > 20) {
        showError('닉네임은 20자까지 쓸 수 있어요.', 'voterName');
        els.voterName.focus();
        return;
      }
    }

    var roleInput = els.roleInputs.filter(function (input) {
      return input.checked;
    })[0];
    if (!roleInput) {
      showError('최애가 리더인지 팔뤄인지 골라주세요.', 'targetRole');
      if (els.roleInputs[0]) els.roleInputs[0].focus();
      return;
    }

    var targetName = els.targetName.value.replace(/\s+/g, ' ').trim();
    if (!targetName) {
      showError('최애 닉네임을 적어주세요.', 'targetName');
      els.targetName.focus();
      return;
    }
    if (Array.from(targetName).length > 30) {
      showError('최애 닉네임은 30자까지 쓸 수 있어요.', 'targetName');
      els.targetName.focus();
      return;
    }

    var message = els.message.value.trim();
    if (Array.from(message).length > 300) {
      showError('한 마디는 300자까지 쓸 수 있어요.', 'message');
      els.message.focus();
      return;
    }

    submitting = true;
    setSubmitting(true);

    A.request('POST', '/api/votes', {
      voterName: anonymous ? '익명' : voterName,
      isAnonymous: anonymous,
      targetRole: roleInput.value,
      targetName: targetName,
      message: message,
    })
      .then(function (data) {
        submitting = false;
        setSubmitting(false);
        showDone(data.vote);
      })
      .catch(function (err) {
        submitting = false;
        setSubmitting(false);
        if (err && err.code === 'votes_closed') {
          showClosed(settings);
          return;
        }
        if (err && err.code === 'already_voted') {
          setVotedFlag();
          showAlreadyVoted();
          return;
        }
        showError((err && err.error) || '투표를 보내지 못했어요. 잠시 후 다시 시도해 주세요.', err && err.field);
        if (err && err.field) focusField(err.field);
      });
  }

  function showDone(vote) {
    setVotedFlag();
    els.voteSection.hidden = true;
    els.alreadyVotedPanel.hidden = true;
    els.closedPanel.hidden = true;
    els.donePanel.hidden = false;

    $('doneVoter').textContent = vote.isAnonymous ? '익명' : vote.voterName;
    var roleEl = $('doneRole');
    var isFollower = vote.targetRole === 'follower';
    roleEl.textContent = (isFollower ? '🌹 팔뤄' : '👑 리더');
    roleEl.className = 'role-badge badge ' + (isFollower ? 'badge-follower' : 'badge-leader');
    $('doneTarget').textContent = vote.targetName;
    $('doneMessage').textContent = vote.message ? vote.message : '한 마디 없이 따뜻한 한 표만 보냈어요.';

    window.scrollTo({ top: 0, behavior: A.prefersReducedMotion() ? 'auto' : 'smooth' });
  }

  function showAlreadyVoted() {
    setVotedFlag();
    els.voteSection.hidden = true;
    els.donePanel.hidden = true;
    els.closedPanel.hidden = true;
    els.alreadyVotedPanel.hidden = false;
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  function showClosed(currentSettings) {
    els.voteSection.hidden = true;
    els.donePanel.hidden = true;
    els.alreadyVotedPanel.hidden = true;
    els.closedPanel.hidden = false;
    if (currentSettings && currentSettings.notice) {
      els.closedText.textContent = currentSettings.notice;
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
