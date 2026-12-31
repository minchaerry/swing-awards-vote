#!/usr/bin/env python3
"""스윙프렌즈 연말파티 어워즈 — E2E 검증 + 미리보기 스크린샷

실제 Cloudflare Pages Functions 핸들러를 tests/serve.mjs (node:sqlite D1 어댑터) 위에서 돌려
투표 · 결과 · 진행자 페이지를 Playwright(Chromium)로 조작하며 검증합니다.
그리고 /api 없이 python http.server 로 띄운 데모(미리보기) 모드도 함께 검증합니다.

실행: python3 tests/e2e.py
필요: Python playwright + Chromium, Node 22+ (node:sqlite) — NODE_BIN 환경변수로 경로 지정 가능
"""
import functools
import http.server
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.request

os.environ.setdefault("PLAYWRIGHT_BROWSERS_PATH", "/workspace/tooling/ms-playwright")
if os.path.isdir("/workspace/tooling/ms-playwright"):
    os.environ["PLAYWRIGHT_BROWSERS_PATH"] = "/workspace/tooling/ms-playwright"

from playwright.sync_api import sync_playwright  # noqa: E402
import requests  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PREVIEWS = os.path.join(ROOT, "previews")
os.makedirs(PREVIEWS, exist_ok=True)

NODE = os.environ.get("NODE_BIN") or shutil.which("node") or "/workspace/tooling/node/bin/node"
PORT = int(os.environ.get("E2E_PORT", "8791"))
BASE = f"http://127.0.0.1:{PORT}"
ADMIN_PW = "test-pass-1234"

DEMO_PORT = PORT + 1
DEMO_BASE = f"http://127.0.0.1:{DEMO_PORT}"

# 리눅스 컨테이너에서 Chromium이 요구하는 공유 라이브러리 경로 (없으면 기본값 사용)
CHROME_ENV = dict(os.environ)
for _cand in ("/workspace/tmp/heukja-inspect/lib", "/workspace/tmp/money-diary-test/libs"):
    if os.path.isdir(_cand):
        CHROME_ENV["LD_LIBRARY_PATH"] = _cand
        break

RESULTS = []


def check(name, cond, detail=""):
    RESULTS.append((name, bool(cond), detail))
    print(("PASS " if cond else "FAIL ") + name + ((" | " + str(detail)) if (detail and not cond) else ""))


def api(method, path, **kwargs):
    r = requests.request(method, BASE + path, timeout=10, **kwargs)
    try:
        data = r.json()
    except Exception:
        data = None
    return r.status_code, data


def wait_server(url, timeout=15):
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            urllib.request.urlopen(url, timeout=1)
            return True
        except Exception:
            time.sleep(0.15)
    return False


def new_page(browser, width, height, dsf=2):
    ctx = browser.new_context(viewport={"width": width, "height": height}, device_scale_factor=dsf, locale="ko-KR")
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append("pageerror:" + str(e)))
    page.on(
        "console",
        lambda m: errors.append("console:" + m.text)
        if m.type == "error" and "Failed to load resource" not in m.text
        else None,
    )
    return ctx, page, errors


def main():
    # ---------- 로컬 검증 서버 (Pages Functions + D1 어댑터) ----------
    server_log = open(os.path.join(PREVIEWS, "_e2e_server.log"), "w")
    srv = subprocess.Popen(
        [NODE, "tests/serve.mjs", str(PORT), ADMIN_PW],
        cwd=ROOT,
        stdout=server_log,
        stderr=subprocess.STDOUT,
    )
    if not wait_server(BASE + "/api/config"):
        srv.terminate()
        print("FAIL: test server did not start")
        print(open(os.path.join(PREVIEWS, "_e2e_server.log")).read())
        sys.exit(1)

    # ---------- 데모 모드용 정적 서버 (API 없음) ----------
    class QuietHandler(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *args):
            pass

    demo_httpd = http.server.ThreadingHTTPServer(
        ("127.0.0.1", DEMO_PORT), functools.partial(QuietHandler, directory=ROOT)
    )
    threading.Thread(target=demo_httpd.serve_forever, daemon=True).start()

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(env=CHROME_ENV, args=["--no-sandbox"])
            run_live(browser)
            run_demo(browser)
            make_og_image(browser)
            browser.close()
    finally:
        srv.terminate()
        demo_httpd.shutdown()
        server_log.close()

    failed = [r for r in RESULTS if not r[1]]
    print("\n════════════════════════════════════════")
    print("E2E 결과: %d 통과 · %d 실패" % (len(RESULTS) - len(failed), len(failed)))
    if failed:
        print("실패 목록:")
        for name, _, detail in failed:
            print(" - " + name + (" | " + str(detail) if detail else ""))
        sys.exit(1)
    print("ALL E2E TESTS PASSED")


def run_live(browser):
    print("\n=== [A] 실서버 모드 (Pages Functions + D1 어댑터) ===")
    requests.post(BASE + "/__reset", timeout=5)

    # ---------- 1) 투표 페이지 (모바일 390×844) ----------
    ctx, page, errors = new_page(browser, 390, 844, 2)
    page.goto(BASE + "/", wait_until="networkidle")
    page.wait_for_timeout(400)

    check("투표 페이지 title", page.title() == "스프 어워드 · 최애 리더 · 팔뤄 투표", page.title())
    check("상단 SWING FRIENDS 로고", page.get_attribute(".poster-logo", "alt") == "SWING FRIENDS" and page.locator(".poster-logo").is_visible())
    check("포스터 카피 — Goodbye 2026, Hello 2027", " ".join(page.inner_text(".poster-script").split()) == "Goodbye 2026, Hello 2027", page.inner_text(".poster-script"))
    check("히어로 타이틀 = 스프 어워드", page.inner_text("#eventTitle") == "스프 어워드")
    check("히어로 부제 = 최애 리더 · 팔뤄 투표", page.inner_text("#eventSubtitle") == "최애 리더 · 팔뤄 투표")
    meta = page.inner_text(".poster-meta")
    check("포스터 메타 배지 (날짜 · 발표 안내 · SWING TIME BAR)", "2026. 12. 31. (목)" in meta and "새해 카운트다운 이후 발표" in meta and "SWING TIME BAR" in meta, meta)
    check("투표 마감 안내 — 투표는 12/31 23:59까지 진행", page.inner_text(".poster-deadline") == "투표는 12/31 23:59까지 진행", page.inner_text(".poster-deadline"))
    meta_box = page.locator(".poster-meta").bounding_box()
    deadline_box = page.locator(".poster-deadline").bounding_box()
    check(
        "모바일 390: 메타 배지·마감 안내 각각 한 줄로 화면 폭 안에 정돈",
        meta_box and meta_box["height"] < 30 and meta_box["x"] >= 0 and meta_box["x"] + meta_box["width"] <= 390
        and deadline_box and deadline_box["height"] < 26 and deadline_box["x"] >= 0 and deadline_box["x"] + deadline_box["width"] <= 390,
        (meta_box, deadline_box),
    )
    check("포스터 배경 — 딥 웜 블랙", page.evaluate("getComputedStyle(document.body).backgroundColor") == "rgb(8, 6, 4)", page.evaluate("getComputedStyle(document.body).backgroundColor"))
    fonts_ok = page.evaluate("document.fonts.check('40px \"Great Vibes\"')")
    check("Great Vibes 스크립트 폰트 로드", fonts_ok)
    check("실서버 모드에서는 미리보기 배지 숨김", page.locator("#previewBadge").is_hidden())
    check("총 투표 수 힌트 = 0표", "0표" in page.text_content("#voteCountText"), page.text_content("#voteCountText"))

    q_titles = [" ".join(t.split()) for t in page.locator(".q-title").all_inner_texts()]
    check(
        "문항 3개 제목 원문 그대로",
        q_titles
        == [
            "1. 자신의 닉네임을 적어주세요!",
            "2. 동호회 생활에서, 수업에서 혹은 소셜에서 떠오르는 나만의 최애 리더 or 팔뤄를 선정해주세요!",
            "3. 최애 리더 or 팔뤄에게 한 마디",
        ],
        q_titles,
    )
    check("모바일 가로 넘침 없음", page.evaluate("document.documentElement.scrollWidth") == 390)

    # 체크박스 배타성
    check("기본: 닉네임 체크 O / 익명 X / 입력칸 보임", page.is_checked("#checkNickname") and not page.is_checked("#checkAnon") and page.locator("#voterName").is_visible())
    page.click("label[for=checkAnon]")
    check(
        "익명 체크 → 닉네임 해제 · 입력칸 숨김/비활성",
        page.is_checked("#checkAnon")
        and not page.is_checked("#checkNickname")
        and page.locator("#nicknameField").is_hidden()
        and page.locator("#voterName").is_disabled(),
    )
    page.click("label[for=checkNickname]")
    check("닉네임 다시 체크 → 익명 해제 · 입력칸 복구", page.is_checked("#checkNickname") and not page.is_checked("#checkAnon") and page.locator("#voterName").is_visible() and page.locator("#voterName").is_enabled())

    # 빈 제출 → 검증 메시지
    page.click("#submitBtn")
    page.wait_for_selector("#formError:not([hidden])")
    check("닉네임 없이 제출 → 안내 문구", page.inner_text("#formError") == "닉네임을 적어주세요.", page.inner_text("#formError"))
    check("오류 시 닉네임 입력칸 포커스", page.evaluate("document.activeElement.id") == "voterName")

    page.fill("#voterName", "스윙걸")
    page.click("#submitBtn")
    page.wait_for_timeout(120)
    check("역할 미선택 → 안내 문구", page.inner_text("#formError") == "최애가 리더인지 팔뤄인지 골라주세요.", page.inner_text("#formError"))

    page.click("label[for=roleLeader]")
    check("리더 선택 → 선택 스타일", page.locator(".role-leader.is-selected").count() == 1 and page.locator(".role-follower.is-selected").count() == 0)
    page.click("#submitBtn")
    page.wait_for_timeout(120)
    check("최애 미입력 → 안내 문구", page.inner_text("#formError") == "최애 닉네임을 적어주세요.", page.inner_text("#formError"))

    # 스크린샷: 빈 폼(모바일)
    page.screenshot(path=os.path.join(PREVIEWS, "preview-vote-mobile.png"), full_page=True)

    page.fill("#targetName", "스윙보리")
    msg1 = "무대 위에서 제일 빛나는 리더! 덕분에 올해 수업이 너무 즐거웠어요 🥂"
    page.fill("#message", msg1)
    check("글자수 카운터 = 입력 글자수 / 300", page.inner_text("#messageCount") == str(len(msg1)) and "/ 300" in page.inner_text(".char-counter"), page.inner_text(".char-counter"))
    page.screenshot(path=os.path.join(PREVIEWS, "preview-vote-mobile-filled.png"), full_page=True)

    # 제출 중 중복 클릭 방지: 같은 순간에 세 번 클릭해도 표는 1건만 저장돼야 함
    page.evaluate("(() => { const b = document.getElementById('submitBtn'); b.click(); b.click(); b.click(); })()")
    page.wait_for_selector("#donePanel:not([hidden])", timeout=8000)
    page.wait_for_timeout(250)

    check("완료 화면 표시 · 설문 폼 숨김", page.locator("#donePanel").is_visible() and page.locator("#voteSection").is_hidden())
    check("완료 요약: 보낸 사람 = 스윙걸", page.inner_text("#doneVoter") == "스윙걸")
    check("완료 요약: 구분 = 👑 리더", "리더" in page.inner_text("#doneRole") and "badge-leader" in page.get_attribute("#doneRole", "class"), page.inner_text("#doneRole"))
    check("완료 요약: 최애 = 스윙보리", page.inner_text("#doneTarget") == "스윙보리")
    check("완료 요약: 한 마디 그대로", page.inner_text("#doneMessage") == msg1)
    check("완료 화면 '실시간 결과 보러 가기' 링크 = /results", page.get_attribute("#doneResultsLink", "href") == "/results")
    page.screenshot(path=os.path.join(PREVIEWS, "preview-vote-done-mobile.png"), full_page=True)

    code, data = api("GET", "/api/results")
    check("연속 클릭 3번에도 1건만 저장 (중복 제출 방지)", data["totals"] == {"total": 1, "leader": 1, "follower": 0, "messages": 1}, data["totals"])
    check("제출 후 localStorage에 투표 완료 플래그 저장", page.evaluate("localStorage.getItem('swing_awards_voted_v1')") == "1")

    # 제출 후 새로고침 → 투표 폼 대신 '이미 소중한 한 표를 보내셨어요!' 잠금 카드
    page.reload(wait_until="networkidle")
    page.wait_for_selector("#alreadyVotedPanel:not([hidden])", timeout=8000)
    lock_text = " ".join(page.inner_text("#alreadyVotedPanel").split())
    check(
        "제출 후 새로고침 → '이미 소중한 한 표를 보내셨어요!' 잠금 카드 · 투표 폼 숨김",
        page.locator("#alreadyVotedPanel").is_visible()
        and page.locator("#voteSection").is_hidden()
        and "이미 소중한 한 표를 보내셨어요!" in lock_text
        and page.get_attribute("#alreadyVotedResultsLink", "href") == "/results",
        lock_text,
    )
    # localStorage를 지워도 서버 쿠키(av_voted)로 계속 잠김
    page.evaluate("localStorage.clear()")
    page.reload(wait_until="networkidle")
    page.wait_for_selector("#alreadyVotedPanel:not([hidden])", timeout=8000)
    check(
        "localStorage를 지워도 서버 쿠키(av_voted)로 다시 투표 불가",
        page.locator("#alreadyVotedPanel").is_visible() and page.locator("#voteSection").is_hidden(),
    )
    av_cookies = [c for c in page.context.cookies() if c["name"] == "av_voted"]
    check(
        "av_voted 쿠키: HttpOnly · SameSite=Lax · Path=/ · 30일 유지",
        len(av_cookies) == 1
        and av_cookies[0]["httpOnly"] is True
        and av_cookies[0]["sameSite"] == "Lax"
        and av_cookies[0]["path"] == "/"
        and av_cookies[0]["expires"] > time.time() + 20 * 86400,
        av_cookies,
    )
    page.click("#alreadyVotedResultsLink")
    page.wait_for_selector(".podium-card", timeout=8000)
    check("잠금 카드 버튼 → /results 이동", page.url.rstrip("/").endswith("/results"), page.url)

    # ---------- 2) 결과 페이지 모바일 (1표 상태) — 리더·팔뤄 분리 랭킹 ----------
    check("결과 KPI 1/1/0/1", [page.inner_text(s) for s in ("#kpiTotal", "#kpiLeader", "#kpiFollower", "#kpiMessages")] == ["1", "1", "0", "1"])
    lblock = page.locator('.ranking-block[data-role="leader"]')
    fblock = page.locator('.ranking-block[data-role="follower"]')
    check("전체 탭: 리더·팔뤄 두 섹션이 따로 나란히(모바일은 위·아래) 노출", lblock.is_visible() and fblock.is_visible() and lblock.bounding_box()["y"] < fblock.bounding_box()["y"])
    check(
        "리더 섹션 제목 · '리더 총 1표 기준 · 1명'",
        "최애 리더 TOP 3" in page.inner_text("#leaderTitle") and page.inner_text("#leaderScope") == "리더 총 1표 기준 · 1명",
        page.inner_text("#leaderScope"),
    )
    ptext1 = page.inner_text("#leaderPodium")
    check(
        "리더 포디움 1명: 스(모자이크 3칸) 🥇 1위 1표 100%",
        lblock.locator(".podium-card").count() == 1
        and page.inner_text("#leaderPodium .podium-1 .name-first") == "스"
        and page.locator("#leaderPodium .podium-1 .name-mosaic i").count() == 3
        and "스윙보리" not in ptext1 and "🥇" in ptext1 and "1위" in ptext1 and "1표" in ptext1 and "100%" in ptext1,
        ptext1.replace("\n", " "),
    )
    check(
        "팔뤄 섹션: 표가 없으면 빈 상태 '아직 팔뤄 표가 없어요' · 포디움 없음",
        fblock.locator(".podium-card").count() == 0
        and page.locator("#followerEmpty").is_visible()
        and "아직 팔뤄 표가 없어요" in page.inner_text("#followerEmpty") and page.inner_text("#followerScope") == "팔뤄 총 0표 기준 · 0명",
        page.inner_text("#followerScope"),
    )
    page.click("#tabFollower")
    page.wait_for_timeout(120)
    check(
        "팔뤄 탭: 리더 섹션 숨김 · 팔뤄 빈 상태",
        page.locator("#leaderBlock").is_hidden() and page.locator("#followerBlock").is_visible()
        and page.locator("#followerEmpty").is_visible() and "아직 팔뤄 표가 없어요" in page.inner_text("#followerEmpty"),
    )
    page.click("#tabLeader")
    page.wait_for_timeout(120)
    check(
        "리더 탭: 리더 섹션만 · 스(1명)만 · 팔뤄 숨김",
        page.locator("#leaderBlock").is_visible() and page.locator("#followerBlock").is_hidden()
        and page.locator("#leaderBlock .podium-card").count() == 1
        and page.inner_text("#leaderBlock .podium-1 .name-first") == "스" and "스윙보리" not in page.inner_text("#leaderPodium"),
    )
    page.click("#tabAll")
    page.wait_for_timeout(120)
    card1 = " ".join(page.inner_text(".message-card").split())
    check("전체 탭: 메시지 1건 표시 · 받는 사람 모자이크 (To. 스 + 3칸)", page.locator(".message-card").count() == 1 and "To. 스" in card1 and page.locator(".message-card .message-target .name-mosaic i").count() == 3 and "스윙보리" not in card1 and "from. 스윙걸" in card1, card1)

    # ---------- 3) 익명 팔뤄 투표 (UI · 새 브라우저 컨텍스트 = 새 사람) ----------
    ctx2, page2, errors2 = new_page(browser, 390, 844, 2)
    page2.goto(BASE + "/", wait_until="networkidle")
    page2.wait_for_timeout(350)
    check("새 브라우저(새 사람): 투표 전에는 투표 폼이 보이고 잠금 카드는 숨김", page2.locator("#voteSection").is_visible() and page2.locator("#alreadyVotedPanel").is_hidden())
    page2.click("label[for=checkAnon]")
    page2.click("label[for=roleFollower]")
    page2.fill("#targetName", "피쉬테일")
    page2.fill("#message", "완벽한 스텝! 올해의 팔뤄 🌹")
    page2.click("#submitBtn")
    page2.wait_for_selector("#donePanel:not([hidden])", timeout=8000)
    page2.wait_for_timeout(150)
    check("익명 투표 완료: 보낸 사람 = 익명", page2.inner_text("#doneVoter") == "익명")
    check("익명 투표 완료: 구분 = 🌹 팔뤄", "팔뤄" in page2.inner_text("#doneRole") and "badge-follower" in page2.get_attribute("#doneRole", "class"))
    page2.reload(wait_until="networkidle")
    page2.wait_for_selector("#alreadyVotedPanel:not([hidden])", timeout=8000)
    check(
        "익명 투표 후 새로고침에도 '이미 소중한 한 표를 보내셨어요!' 잠금 (익명도 1인 1표)",
        page2.locator("#alreadyVotedPanel").is_visible() and page2.locator("#voteSection").is_hidden()
        and "이미 소중한 한 표를 보내셨어요!" in page2.inner_text("#alreadyVotedPanel"),
    )
    repost = page2.evaluate("""async () => {
      const res = await fetch('/api/votes', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ isAnonymous: true, targetRole: 'follower', targetName: '피쉬테일', message: '또?' }) });
      const data = await res.json();
      return { status: res.status, code: data.code };
    }""")
    check("같은 브라우저(쿠키 av_voted)에서 재투표 API → 409 already_voted", repost == {"status": 409, "code": "already_voted"}, repost)
    code, data = api("GET", "/api/results")
    m0 = data["messages"][0]
    check(
        "익명 투표가 DB에 is_anonymous=1, voterName=익명으로 저장",
        data["totals"] == {"total": 2, "leader": 1, "follower": 1, "messages": 2}
        and m0["isAnonymous"] is True
        and m0["voterName"] == "익명"
        and m0["targetRole"] == "follower",
        (data["totals"], m0),
    )
    check("익명 투표 페이지 콘솔 오류 없음", len(errors2) == 0, errors2)
    ctx2.close()

    # ---------- 4) 대량 표 추가 (API) — 정규화/공백/대소문자/익명/빈 메시지 ----------
    extra = [
        {"voterName": "재즈캣", "isAnonymous": False, "targetRole": "leader", "targetName": " 스윙 보리 ", "message": "리드 멋져요"},
        {"voterName": "x", "isAnonymous": True, "targetRole": "leader", "targetName": "스윙보리", "message": "항상 멋져요"},
        {"voterName": "루나", "isAnonymous": False, "targetRole": "leader", "targetName": "린디루나", "message": "같이 춤춰요"},
        {"voterName": "찰스턴", "isAnonymous": False, "targetRole": "leader", "targetName": "린디 루나", "message": "올해의 리더"},
        {"voterName": "바운스", "isAnonymous": False, "targetRole": "leader", "targetName": "재즈핸즈", "message": ""},
        {"voterName": "솔로재즈", "isAnonymous": False, "targetRole": "follower", "targetName": "부기우기", "message": "음악이 들리면 제일 먼저 떠오르는 사람이에요."},
        {"voterName": "익명2", "isAnonymous": True, "targetRole": "follower", "targetName": "피쉬 테일", "message": "당신의 스텝은 언제나 완벽해요 🏆"},
    ]
    for v in extra:
        code, res = api("POST", "/api/votes", json=v)
        if code != 201:
            check("표 추가 실패: " + json.dumps(v, ensure_ascii=False), False, (code, res))
    code, data = api("GET", "/api/results")
    check("추가 후 합계 9 / 6 / 3 / 8", data["totals"] == {"total": 9, "leader": 6, "follower": 3, "messages": 8}, data["totals"])
    lrank = [(e["nameMasked"], e["count"]) for e in data["rankings"]["leader"]]
    frank = [(e["nameMasked"], e["count"]) for e in data["rankings"]["follower"]]
    check(
        "공개 랭킹은 리더·팔뤄로 분리 집계 (섞인 all 없음) — 리더 [스●●● 3, 린●●● 2, 재●●● 1] · 팔뤄 [피●●● 2, 부●●● 1]",
        "all" not in data["rankings"]
        and lrank == [("스●●●", 3), ("린●●●", 2), ("재●●●", 1)]
        and frank == [("피●●●", 2), ("부●●●", 1)],
        (list(data["rankings"].keys()), lrank, frank),
    )

    # ---------- 5) 결과 페이지 모바일: 분리 랭킹 · 탭 · 후보 필터 · 자동 갱신 ----------
    LB = '.ranking-block[data-role="leader"]'
    FB = '.ranking-block[data-role="follower"]'
    page.goto(BASE + "/results", wait_until="networkidle")
    page.wait_for_selector(".podium-card")
    page.wait_for_timeout(350)

    check("모바일 결과 KPI 9 / 6 / 3 / 8", [page.inner_text(s) for s in ("#kpiTotal", "#kpiLeader", "#kpiFollower", "#kpiMessages")] == ["9", "6", "3", "8"])
    lb = page.locator(LB)
    fb = page.locator(FB)
    check(
        "전체 탭: 리더·팔뤄 랭킹이 두 개의 독립 섹션으로 분리 (모바일은 위·아래)",
        lb.is_visible() and fb.is_visible()
        and "최애 리더 TOP 3" in page.inner_text("#leaderTitle") and "최애 팔뤄 TOP 3" in page.inner_text("#followerTitle")
        and lb.bounding_box()["y"] + lb.bounding_box()["height"] <= fb.bounding_box()["y"] + 1
        and page.inner_text("#rankingScopeText") == "리더 6표 · 팔뤄 3표 각각의 득표 기준",
        page.inner_text("#rankingScopeText"),
    )
    check(
        "섹션별 기준 표시 — '리더 총 6표 기준 · 3명' / '팔뤄 총 3표 기준 · 2명'",
        page.inner_text("#leaderScope") == "리더 총 6표 기준 · 3명" and page.inner_text("#followerScope") == "팔뤄 총 3표 기준 · 2명",
        (page.inner_text("#leaderScope"), page.inner_text("#followerScope")),
    )
    check("리더 포디움 3명 · 팔뤄 포디움 2명 (섞이지 않음)", lb.locator(".podium-card").count() == 3 and fb.locator(".podium-card").count() == 2 and fb.locator(".podium-3").count() == 0)

    lp1, lp2, lp3 = lb.locator(".podium-1"), lb.locator(".podium-2"), lb.locator(".podium-3")
    p1, p2, p3 = lp1.inner_text(), lp2.inner_text(), lp3.inner_text()
    check(
        "리더 1위 스(모자이크 3칸) 🥇 · 3표 · 50% (리더 6표 기준 · 전체 9표 기준 아님)",
        lp1.locator(".name-first").inner_text() == "스" and lp1.locator(".name-mosaic i").count() == 3
        and "스윙보리" not in p1 and "🥇" in p1 and "1위" in p1 and "3표" in p1 and "50%" in p1 and "리더" in p1,
        p1.replace("\n", " "),
    )
    check(
        "리더 2위 린(모자이크 3칸) 🥈 · 2표 · 33.3% ('린디 루나' 공백 표기 합산)",
        lp2.locator(".name-first").inner_text() == "린" and lp2.locator(".name-mosaic i").count() == 3
        and "린디루나" not in p2 and "🥈" in p2 and "2위" in p2 and "2표" in p2 and "33.3%" in p2,
        p2.replace("\n", " "),
    )
    check(
        "리더 3위 재(모자이크 3칸) 🥉 · 1표 · 16.7%",
        lp3.locator(".name-first").inner_text() == "재" and lp3.locator(".name-mosaic i").count() == 3
        and "재즈핸즈" not in p3 and "🥉" in p3 and "3위" in p3 and "1표" in p3 and "16.7%" in p3,
        p3.replace("\n", " "),
    )

    fp1, fp2 = fb.locator(".podium-1"), fb.locator(".podium-2")
    f1, f2 = fp1.inner_text(), fp2.inner_text()
    check(
        "팔뤄 1위 피(모자이크 3칸) 🥇 · 2표 · 66.7% (팔뤄 3표 기준)",
        fp1.locator(".name-first").inner_text() == "피" and fp1.locator(".name-mosaic i").count() == 3
        and "피쉬테일" not in f1 and "🥇" in f1 and "1위" in f1 and "2표" in f1 and "66.7%" in f1 and "팔뤄" in f1,
        f1.replace("\n", " "),
    )
    check(
        "팔뤄 2위 부(모자이크 3칸) 🥈 · 1표 · 33.3%",
        fp2.locator(".name-first").inner_text() == "부" and fp2.locator(".name-mosaic i").count() == 3
        and "부기우기" not in f2 and "🥈" in f2 and "2위" in f2 and "1표" in f2 and "33.3%" in f2,
        f2.replace("\n", " "),
    )

    # 모바일(390px)에서도 각 시상식대는 3열 계단형: 왼쪽 2위 · 가운데 1위 · 오른쪽 3위, 단상 높이 1>2>3
    mb1, mb2, mb3 = lp1.bounding_box(), lp2.bounding_box(), lp3.bounding_box()
    ped1, ped2, ped3 = lp1.locator(".podium-pedestal").bounding_box(), lp2.locator(".podium-pedestal").bounding_box(), lp3.locator(".podium-pedestal").bounding_box()
    check("모바일 리더 시상식대 가로 배치: 2위 왼쪽 · 1위 가운데 · 3위 오른쪽 (3열 나란히)", mb2["x"] < mb1["x"] < mb3["x"] and abs((mb1["y"] + mb1["height"]) - (mb3["y"] + mb3["height"])) <= 2, (mb2, mb1, mb3))
    check("모바일 리더 단상 높이 계단: 1위 > 2위 > 3위", ped1["height"] > ped2["height"] > ped3["height"], (ped1, ped2, ped3))
    check("모바일 리더 카드 높이 계단: 1위 > 2위 > 3위", mb1["height"] > mb2["height"] > mb3["height"], (mb1, mb2, mb3))
    fb1, fb2 = fp1.bounding_box(), fp2.bounding_box()
    fped1, fped2 = fp1.locator(".podium-pedestal").bounding_box(), fp2.locator(".podium-pedestal").bounding_box()
    check("모바일 팔뤄 시상식대 가로 배치: 2위 왼쪽 · 1위 오른쪽", fb2["x"] < fb1["x"] and abs((fb1["y"] + fb1["height"]) - (fb2["y"] + fb2["height"])) <= 2, (fb2, fb1))
    check("모바일 팔뤄 단상·카드 높이 계단: 1위 > 2위", fped1["height"] > fped2["height"] and fb1["height"] > fb2["height"], (fped1, fped2, fb1, fb2))
    check("모바일 결과 페이지 가로 넘침 없음 (390)", page.evaluate("document.documentElement.scrollWidth") == 390, page.evaluate("document.documentElement.scrollWidth"))
    rmeta = page.inner_text(".results-header .poster-meta")
    check("모바일 결과 헤더 — 새해 카운트다운 이후 발표 · 투표 마감 안내", "새해 카운트다운 이후 발표" in rmeta and "SWING TIME BAR" in rmeta and page.inner_text(".results-header .poster-deadline") == "투표는 12/31 23:59까지 진행", (rmeta, page.inner_text(".results-header .poster-deadline")))
    rmeta_box = page.locator(".results-header .poster-meta").bounding_box()
    rdeadline_box = page.locator(".results-header .poster-deadline").bounding_box()
    check(
        "모바일 390 결과: 메타 배지·마감 안내 각각 한 줄로 화면 폭 안에 정돈",
        rmeta_box and rmeta_box["height"] < 30 and rmeta_box["x"] >= 0 and rmeta_box["x"] + rmeta_box["width"] <= 390
        and rdeadline_box and rdeadline_box["height"] < 26 and rdeadline_box["x"] >= 0 and rdeadline_box["x"] + rdeadline_box["width"] <= 390,
        (rmeta_box, rdeadline_box),
    )
    overflow = page.evaluate("""() => {
      const out = [];
      document.querySelectorAll('.podium-card').forEach((card) => {
        const c = card.getBoundingClientRect();
        card.querySelectorAll('.name-mosaic, .podium-info, .badge, .podium-count, .podium-pedestal').forEach((el) => {
          const r = el.getBoundingClientRect();
          if (r.left < c.left - 1 || r.right > c.right + 1) out.push(el.className + ':' + Math.round(r.left - c.left) + '/' + Math.round(r.right - c.right));
        });
      });
      return out;
    }""")
    check("모바일 시상식대 내부 요소가 카드 밖으로 넘치지 않음 (리더·팔뤄 모두)", len(overflow) == 0, overflow)
    lrows = lb.locator(".rank-row-btn")
    frows = fb.locator(".rank-row-btn")
    check("전체 순위 분리 — 리더 3명 · 팔뤄 2명", lrows.count() == 3 and frows.count() == 2)
    lranks = [t.strip() for t in lb.locator(".rank-no").all_inner_texts()]
    franks = [t.strip() for t in fb.locator(".rank-no").all_inner_texts()]
    check("순위 번호 — 리더 1,2,3 · 팔뤄 1,2", lranks == ["1", "2", "3"] and franks == ["1", "2"], (lranks, franks))
    check("리더 순위 막대/비율 — 1위 3표 · 50%", lb.locator(".rank-bar-fill").count() == 3 and lrows.first.locator(".rank-pct").text_content() == "50%" and lrows.first.locator(".rank-count").text_content() == "3표")
    check("팔뤄 순위 막대/비율 — 1위 2표 · 66.7% (팔뤄 기준)", fb.locator(".rank-bar-fill.follower").count() == 2 and frows.first.locator(".rank-pct").text_content() == "66.7%" and frows.first.locator(".rank-count").text_content() == "2표")
    check("한 마디 피드 8건 (전체 탭 = 모든 한 마디 최신순)", page.locator(".message-card").count() == 8 and page.inner_text("#messageCountChip") == "8")
    first_msg = " ".join(page.locator(".message-card").first.inner_text().split())
    check("피드 최신순: 첫 카드는 방금 온 익명 한 마디 (To. 피 + 모자이크)", "To. 피" in first_msg and "피쉬테일" not in first_msg and "from. 익명" in first_msg and "당신의 스텝은" in first_msg, first_msg)
    check("피드에 from. 익명 표기", "from. 익명" in first_msg)

    # 후보 클릭 → 그 사람에게 온 한 마디만
    page.click(LB + " .podium-1")
    page.wait_for_timeout(200)
    check("리더 1위 후보 클릭 → 필터 바 표시 (모자이크 닉네임)", page.locator("#messageFilterBar").is_visible() and "스●●●에게 온 한 마디만 보는 중" in page.inner_text("#messageFilterBar"), page.inner_text("#messageFilterBar"))
    fed = [" ".join(t.split()) for t in page.locator(".message-card").all_inner_texts()]
    check(
        "스(스윙보리) 필터: 3건, '스윙 보리' 표기 메시지도 합쳐서 노출 · 실명 없음",
        len(fed) == 3 and all("To. 스" in t and "스윙보리" not in t for t in fed) and any("리드 멋져요" in t for t in fed) and any("무대 위에서 제일 빛나는 리더" in t for t in fed),
        fed,
    )
    check("필터된 메시지도 받는 사람 모자이크 3칸", page.locator(".message-card .message-target .name-mosaic i").count() == 9)
    check("선택된 후보 카드 강조", page.locator(LB + " .podium-1.is-selected").count() == 1 and page.get_attribute(LB + " .podium-1", "aria-pressed") == "true")
    # 전체 페이지 스크린샷에서 sticky 탭 바가 중간에 겹쳐 보이지 않도록 캡처 동안만 static 처리
    page.add_style_tag(content=".tabs-row{position:static !important}")
    page.evaluate("window.scrollTo(0, 0)")
    page.wait_for_timeout(120)
    page.screenshot(path=os.path.join(PREVIEWS, "preview-results-mobile-filtered.png"), full_page=True)
    page.click("#clearFilterBtn")
    page.wait_for_timeout(150)
    check("필터 해제 → 8건 복귀", page.locator(".message-card").count() == 8 and page.locator("#messageFilterBar").is_hidden())

    # 탭 전환 — 리더만 / 팔뤄만
    page.click("#tabLeader")
    page.wait_for_timeout(150)
    check("리더 탭: 팔뤄 섹션 숨김 · 리더 섹션만 (단일 컬럼)", page.locator("#leaderBlock").is_visible() and page.locator("#followerBlock").is_hidden() and page.locator("#rankingGrid.is-single").count() == 1)
    check("리더 탭: 포디움 첫 글자 [스, 린, 재] + 각 3칸 모자이크", page.locator("#leaderPodium .podium-name .name-first").all_inner_texts() == ["스", "린", "재"] and page.locator("#leaderPodium .podium-name .name-mosaic i").count() == 9 and "스윙보리" not in page.inner_text("#leaderPodium") and "린디루나" not in page.inner_text("#leaderPodium") and "재즈핸즈" not in page.inner_text("#leaderPodium"), page.locator("#leaderPodium .podium-name .name-first").all_inner_texts())
    check("리더 탭: 순위 3개 · KPI는 전체 합계 유지", page.locator("#leaderRankList .rank-row-btn").count() == 3 and page.inner_text("#kpiTotal") == "9" and page.inner_text("#rankingScopeText") == "리더 6표 기준")
    check("리더 탭: 한 마디 피드는 리더에게 온 5건만", page.locator(".message-card").count() == 5 and page.inner_text("#messageCountChip") == "5", page.locator(".message-card").count())
    page.locator("#leaderRankList .rank-row-btn").nth(1).click()  # 리더 2위 = 린디루나 (모자이크)
    page.wait_for_timeout(150)
    fed = [" ".join(t.split()) for t in page.locator(".message-card").all_inner_texts()]
    check("리더 탭에서 린(린디루나) 클릭 → 한 마디 2건 · 모자이크 유지", len(fed) == 2 and all("To. 린" in t and "린디루나" not in t for t in fed) and any("같이 춤춰요" in t for t in fed) and any("올해의 리더" in t for t in fed), fed)
    page.click("#clearFilterBtn")

    page.click("#tabFollower")
    page.wait_for_timeout(150)
    check("팔뤄 탭: 리더 섹션 숨김 · 팔뤄 섹션만", page.locator("#followerBlock").is_visible() and page.locator("#leaderBlock").is_hidden() and page.inner_text("#rankingScopeText") == "팔뤄 3표 기준")
    fnames = page.locator("#followerPodium .podium-name .name-first").all_inner_texts()
    ftext = page.inner_text("#followerPodium")
    check("팔뤄 탭: 포디움 첫 글자 [피, 부] · 2명 · 모자이크 · 66.7% / 33.3% (팔뤄 3표 기준)", fnames == ["피", "부"] and page.locator("#followerPodium .podium-name .name-mosaic i").count() == 6 and "2표" in ftext and "66.7%" in ftext and "1표" in ftext and "33.3%" in ftext and "피쉬테일" not in ftext and "부기우기" not in ftext, (fnames, ftext.replace("\n", " ")))
    check("팔뤄 탭: 한 마디 피드는 팔뤄에게 온 3건만", page.locator(".message-card").count() == 3 and page.inner_text("#messageCountChip") == "3", page.locator(".message-card").count())

    # 탭 키보드 접근성(aria-selected)
    check("탭 aria-selected 동기화", page.get_attribute("#tabFollower", "aria-selected") == "true" and page.get_attribute("#tabAll", "aria-selected") == "false")
    page.click("#tabAll")
    page.wait_for_timeout(150)
    check("전체 탭 복귀: 두 섹션 다시 나란히 · 메시지 8건", page.locator("#leaderBlock").is_visible() and page.locator("#followerBlock").is_visible() and page.locator(".message-card").count() == 8)
    # 10초 자동 갱신 토글 (기본 ON · localStorage 유지)
    check("자동 갱신 토글 기본 ON", page.is_checked("#autoRefreshToggle"))
    page.click("label[for=autoRefreshToggle]")
    page.wait_for_timeout(100)
    check("토글 OFF → localStorage '0'", page.evaluate("localStorage.getItem('swing_awards_auto_v1')") == "0" and not page.is_checked("#autoRefreshToggle"))
    page.reload(wait_until="networkidle")
    page.wait_for_selector(".podium-card")
    check("새로고침 후에도 OFF 유지", not page.is_checked("#autoRefreshToggle"))
    page.click("label[for=autoRefreshToggle]")
    page.wait_for_timeout(100)
    check("다시 ON → localStorage '1'", page.evaluate("localStorage.getItem('swing_awards_auto_v1')") == "1" and page.is_checked("#autoRefreshToggle"))

    # 자동 갱신 실제 동작: 표 1개 추가 후 10초 안에 화면이 바뀌는지
    t0 = time.time()
    code, res = api(
        "POST",
        "/api/votes",
        json={"voterName": "체리", "isAnonymous": False, "targetRole": "leader", "targetName": "스윙보리", "message": "올해 파티를 빛내 준 최고의 리더!"},
    )
    check("자동 갱신용 표 추가 201", code == 201, code)
    try:
        page.wait_for_function("document.getElementById('kpiTotal').textContent === '10'", timeout=14000)
        elapsed = time.time() - t0
        check("10초 자동 갱신으로 KPI 9 → 10 반영", True, "%.1fs" % elapsed)
    except Exception as exc:
        check("10초 자동 갱신으로 KPI 9 → 10 반영", False, str(exc))
    check("갱신 시각 표시", "갱신" in page.inner_text("#updatedAt"), page.inner_text("#updatedAt"))

    # 수동 새로고침 버튼
    page.click("#refreshBtn")
    page.wait_for_timeout(300)
    check("새로고침 버튼 동작 (스피너 종료)", "is-spinning" not in (page.get_attribute("#refreshBtn", "class") or ""))

    # 풍성한 미리보기를 위해 팔뤄 표 3개 더 추가 → 총 13 / 리더 7 / 팔뤄 6 / 한 마디 12
    more = [
        {"voterName": "스윙체리", "isAnonymous": False, "targetRole": "follower", "targetName": "피쉬테일", "message": "파트너로서 최고! 내년에도 함께 스윙아웃 해요 💃"},
        {"voterName": "익명", "isAnonymous": True, "targetRole": "follower", "targetName": "부기우기", "message": "첫 수업에서 긴장한 저를 편하게 해 줘서 고마워요 🌹"},
        {"voterName": "체리홉", "isAnonymous": False, "targetRole": "follower", "targetName": "로즈스텝", "message": "같이 추면 시간 가는 줄 몰라요. 내년에도 부탁해요!"},
    ]
    for v in more:
        code, res = api("POST", "/api/votes", json=v)
        if code != 201:
            check("추가 표 실패", False, (code, res))
    code, data = api("GET", "/api/results")
    check("최종 샘플 13표 / 7 / 6 / 12", data["totals"] == {"total": 13, "leader": 7, "follower": 6, "messages": 12}, data["totals"])

    page.reload(wait_until="networkidle")
    page.wait_for_selector(".podium-card")
    page.wait_for_timeout(700)
    check("모바일 결과 최종 KPI 13 / 7 / 6 / 12", [page.inner_text(s) for s in ("#kpiTotal", "#kpiLeader", "#kpiFollower", "#kpiMessages")] == ["13", "7", "6", "12"])
    page.add_style_tag(content=".tabs-row{position:static !important}")
    page.evaluate("window.scrollTo(0, 0)")
    page.wait_for_timeout(150)
    page.screenshot(path=os.path.join(PREVIEWS, "preview-results-mobile.png"), full_page=True)

    # 개인정보/프라이버시: 익명 표의 닉네임이 노출되지 않음
    feed_text = page.inner_text("#messageFeed")
    check("익명 표 닉네임 미노출 (익명으로만 표시)", "무시될이름" not in feed_text and "익명2" not in feed_text and "from. 익명" in feed_text)
    check("투표 페이지 콘텐츠 XSS 없음 (텍스트 그대로 렌더)", "&lt;" not in feed_text)

    # 스포일러 방지: 결과 페이지 DOM·API 응답 어디에도 최애 실명이 남지 않는다
    html_dump = page.content()
    leaked = [n for n in ("스윙보리", "스윙 보리", "피쉬테일", "피쉬 테일", "린디루나", "린디 루나", "재즈핸즈", "부기우기", "로즈스텝") if n in html_dump]
    check("결과 페이지 DOM에 최애 실명 미노출 (스포일러 방지)", len(leaked) == 0, leaked)
    raw_api = requests.get(BASE + "/api/results", timeout=10).text
    leaked_api = [n for n in ("스윙보리", "스윙 보리", "피쉬테일", "피쉬 테일", "린디루나", "린디 루나", "재즈핸즈", "부기우기", "로즈스텝") if n in raw_api]
    check("GET /api/results 원문 응답에 최애 실명 미노출", len(leaked_api) == 0, leaked_api)
    code, res_json = api("GET", "/api/results")
    top1 = res_json["rankings"]["leader"][0]
    check("공개 API 후보 키는 익명 해시 · nameMasked 필드", top1["key"].startswith("c") and "name" not in top1 and top1["nameMasked"] == "스●●●" and top1["nameFirst"] == "스" and top1["nameMaskCount"] == 3, top1)
    check(
        "결과 페이지 리더 1~3위 [스, 린, 재] · 팔뤄 1~3위 [피, 부, 로] (첫 글자 + 모자이크) · 각자 기준 비율",
        page.locator("#leaderPodium .podium-name .name-first").all_inner_texts() == ["스", "린", "재"]
        and page.locator("#followerPodium .podium-name .name-first").all_inner_texts() == ["피", "부", "로"]
        and [page.locator(f"#leaderPodium .podium-{i} .name-mosaic i").count() for i in (1, 2, 3)] == [3, 3, 3]
        and [page.locator(f"#followerPodium .podium-{i} .name-mosaic i").count() for i in (1, 2, 3)] == [3, 3, 3]
        and page.locator("#leaderPodium .podium-1 .podium-share").inner_text() == "57.1%"
        and page.locator("#followerPodium .podium-1 .podium-share").inner_text() == "50%",
        (page.locator("#leaderPodium .podium-name .name-first").all_inner_texts(), page.locator("#followerPodium .podium-name .name-first").all_inner_texts()),
    )
    check("모바일 결과 페이지 콘솔 오류 없음", len(errors) == 0, errors)
    ctx.close()

    # ---------- 6) 결과 페이지 데스크톱 1280×800 (빔프로젝터) ----------
    ctx, page, errors = new_page(browser, 1280, 800, 1)
    page.goto(BASE + "/results", wait_until="networkidle")
    page.wait_for_selector(".podium-card")
    page.wait_for_timeout(700)
    check("데스크톱 KPI 13 / 7 / 6 / 12", [page.inner_text(s) for s in ("#kpiTotal", "#kpiLeader", "#kpiFollower", "#kpiMessages")] == ["13", "7", "6", "12"])
    check("데스크톱 가로 넘침 없음 (1280)", page.evaluate("document.documentElement.scrollWidth") == 1280)
    LB = '.ranking-block[data-role="leader"]'
    FB = '.ranking-block[data-role="follower"]'
    lb = page.locator(LB)
    fb = page.locator(FB)
    lbb, fbb = lb.bounding_box(), fb.bounding_box()
    check("데스크톱: 리더·팔뤄 두 섹션이 2열 나란히 (같은 높이에서 시작 · 리더 왼쪽 / 팔뤄 오른쪽)", abs(lbb["y"] - fbb["y"]) <= 2 and lbb["x"] + lbb["width"] <= fbb["x"] + 1, (lbb, fbb))
    for label, block in (("리더", lb), ("팔뤄", fb)):
        b1 = block.locator(".podium-1").bounding_box()
        b2 = block.locator(".podium-2").bounding_box()
        b3 = block.locator(".podium-3").bounding_box()
        check(f"데스크톱 {label} 시상식대 시각 배치: 2위 왼쪽 · 1위 가운데 · 3위 오른쪽", b2["x"] < b1["x"] < b3["x"], (b2, b1, b3))
        dp1, dp2, dp3 = block.locator(".podium-1 .podium-pedestal").bounding_box(), block.locator(".podium-2 .podium-pedestal").bounding_box(), block.locator(".podium-3 .podium-pedestal").bounding_box()
        check(f"데스크톱 {label} 단상 높이 계단: 1위 > 2위 > 3위", dp1["height"] > dp2["height"] > dp3["height"], (dp1, dp2, dp3))
        check(f"데스크톱 {label} 1위 카드 > 2위 카드 > 3위 카드 (높이 계단)", b1["height"] > b2["height"] > b3["height"], (b1, b2, b3))
        check(f"데스크톱 {label} 단상 바닥선 정렬 (3열 나란히 한 무대)", abs((b1["y"] + b1["height"]) - (b2["y"] + b2["height"])) <= 2 and abs((b1["y"] + b1["height"]) - (b3["y"] + b3["height"])) <= 2, (b1["y"] + b1["height"], b2["y"] + b2["height"], b3["y"] + b3["height"]))
    lb1 = lb.locator(".podium-1").bounding_box()
    fb1 = fb.locator(".podium-1").bounding_box()
    check("첫 화면(1280×800)에 리더·팔뤄 시상식대 동시 노출 (스크롤 없이)", lb1["y"] + lb1["height"] <= 800 and fb1["y"] + fb1["height"] <= 800, (lb1["y"] + lb1["height"], fb1["y"] + fb1["height"]))
    check(
        "데스크톱 비율은 각자 총 표 기준 — 리더 1위 57.1% (4/7) · 팔뤄 1위 50% (3/6)",
        lb.locator(".podium-1 .podium-share").inner_text() == "57.1%" and fb.locator(".podium-1 .podium-share").inner_text() == "50%",
        (lb.locator(".podium-1 .podium-share").inner_text(), fb.locator(".podium-1 .podium-share").inner_text()),
    )
    check("데스크톱 결과 헤더 — SWING FRIENDS 로고 · Goodbye 스크립트 · 스프 어워드 · 메타 배지", page.get_attribute(".results-header .poster-logo", "alt") == "SWING FRIENDS" and "Goodbye" in " ".join(page.inner_text(".results-header .poster-script").split()) and page.inner_text("#eventTitle") == "스프 어워드" and page.inner_text("#eventSubtitle") == "최애 리더 · 팔뤄 투표" and "새해 카운트다운 이후 발표" in page.inner_text(".results-header .poster-meta") and page.inner_text(".results-header .poster-deadline") == "투표는 12/31 23:59까지 진행")
    check("데스크톱 결과 DOM에 실명 미노출", all(n not in page.content() for n in ("스윙보리", "피쉬테일", "린디루나", "재즈핸즈", "부기우기", "로즈스텝")))
    page.screenshot(path=os.path.join(PREVIEWS, "preview-results-desktop.png"), full_page=False)
    page.screenshot(path=os.path.join(PREVIEWS, "preview-results-desktop-full.png"), full_page=True)

    # 리더 탭 데스크톱 스크린샷
    page.click("#tabLeader")
    page.wait_for_timeout(400)
    check("데스크톱 리더 탭: 팔뤄 섹션 숨김 · 리더 섹션 단독", page.locator("#followerBlock").is_hidden() and page.locator("#leaderBlock").is_visible())
    page.screenshot(path=os.path.join(PREVIEWS, "preview-results-desktop-leader.png"), full_page=False)
    page.click("#tabAll")
    page.wait_for_timeout(200)
    check("데스크톱 결과 페이지 콘솔 오류 없음", len(errors) == 0, errors)
    ctx.close()

    # ---------- 7) 진행자 페이지 (데스크톱 1280×900) ----------
    ctx, page, errors = new_page(browser, 1280, 900, 1)
    page.goto(BASE + "/admin", wait_until="networkidle")
    page.wait_for_timeout(400)
    check("관리자 첫 화면: 로그인 카드 보임 · 대시보드 숨김", page.locator("#loginCard").is_visible() and page.locator("#dashboard").is_hidden())

    page.fill("#loginPassword", "wrong-pw")
    page.click("#loginBtn")
    page.wait_for_selector("#loginError:not([hidden])")
    check("틀린 비밀번호 → 오류 메시지", page.inner_text("#loginError") == "비밀번호가 맞지 않아요.", page.inner_text("#loginError"))

    page.fill("#loginPassword", ADMIN_PW)
    page.click("#loginBtn")
    page.wait_for_selector("#dashboard:not([hidden])", timeout=8000)
    page.wait_for_timeout(400)
    check("로그인 성공 → 대시보드 · 로그아웃 버튼", page.locator("#dashboard").is_visible() and page.locator("#logoutBtn").is_visible())
    check("관리자 KPI 13 / 7 / 6 / 12", [page.inner_text(s) for s in ("#adminKpiTotal", "#adminKpiLeader", "#adminKpiFollower", "#adminKpiMessages")] == ["13", "7", "6", "12"])
    check("투표 내역 13건 카드", page.locator(".admin-vote").count() == 13 and page.inner_text("#adminVoteCount") == "13")
    check("최신 투표가 맨 위 (#13 · 체리홉 · 🌹 팔뤄)", "체리홉" in page.locator(".admin-vote").first.inner_text() and "팔뤄" in page.locator(".admin-vote").first.inner_text())
    admin_list_text = page.inner_text("#adminVoteList")
    check("관리자 페이지는 최애 실명 그대로 표시 (시상식 발표용)", "스윙보리" in admin_list_text and "피쉬테일" in admin_list_text and "로즈스텝" in admin_list_text and "스●●●" not in admin_list_text)
    page.evaluate("document.getElementById('toast').hidden = true")
    page.wait_for_timeout(120)
    page.screenshot(path=os.path.join(PREVIEWS, "preview-admin-desktop.png"), full_page=True)

    # 투표 닫기/열기
    page.click("#toggleOpenBtn")
    page.wait_for_function("document.getElementById('openStateText').textContent === '투표 마감됨'", timeout=5000)
    check("투표 닫기 → 상태 문구/버튼 변경", page.inner_text("#openStateText") == "투표 마감됨" and page.inner_text("#toggleOpenBtn") == "투표 열기")

    ctx_v, page_v, errors_v = new_page(browser, 390, 844, 2)
    page_v.goto(BASE + "/", wait_until="networkidle")
    page_v.wait_for_timeout(400)
    check("닫힌 상태 투표 페이지: 마감 카드 · 폼 숨김", page_v.locator("#closedPanel").is_visible() and page_v.locator("#voteSection").is_hidden())
    page_v.screenshot(path=os.path.join(PREVIEWS, "preview-vote-mobile-closed.png"), full_page=True)
    code, cfg = api("GET", "/api/config")
    check("닫힘 상태 API 반영 (totalVotes 13)", cfg["settings"]["open"] is False and cfg["totalVotes"] == 13)
    page_v.close()
    ctx_v.close()

    page.click("#toggleOpenBtn")
    page.wait_for_function("document.getElementById('openStateText').textContent === '투표 받는 중'", timeout=5000)
    check("투표 다시 열기 → '투표 받는 중'", page.inner_text("#openStateText") == "투표 받는 중" and page.inner_text("#toggleOpenBtn") == "투표 닫기")

    # 행사 설정 저장
    page.fill("#configTitle", "2026 스윙프렌즈 연말파티")
    page.fill("#configSubtitle", "최애 리더 · 팔뤄 시상식")
    page.fill("#configNotice", "23:00에 투표를 마감하고 시상식이 시작돼요!")
    page.click("#configSaveBtn")
    page.wait_for_selector("#toast:not([hidden])", timeout=5000)
    page.wait_for_timeout(200)
    check("행사 설정 저장 토스트", "행사 설정을 저장했어요" in page.inner_text("#toast"), page.inner_text("#toast"))
    code, cfg = api("GET", "/api/config")
    check(
        "설정 저장이 API·DB에 반영",
        cfg["settings"]["title"] == "2026 스윙프렌즈 연말파티"
        and cfg["settings"]["subtitle"] == "최애 리더 · 팔뤄 시상식"
        and cfg["settings"]["notice"] == "23:00에 투표를 마감하고 시상식이 시작돼요!",
        cfg["settings"],
    )
    check("설정 저장 후 관리자 헤더 타이틀 갱신", "2026 스윙프렌즈 연말파티" in page.inner_text("#adminEventLine"))

    # 설정이 결과/투표 페이지에 반영되는지
    ctx_r, page_r, errors_r = new_page(browser, 390, 844, 2)
    page_r.goto(BASE + "/results", wait_until="networkidle")
    page_r.wait_for_selector(".podium-card")
    page_r.wait_for_timeout(300)
    check("결과 페이지 타이틀/부제/공지 반영", page_r.inner_text("#eventTitle") == "2026 스윙프렌즈 연말파티" and page_r.inner_text("#eventSubtitle") == "최애 리더 · 팔뤄 시상식" and page_r.locator("#noticeBanner").is_visible() and "23:00에 투표를 마감" in page_r.inner_text("#noticeBanner"))
    page_r.close()
    ctx_r.close()

    # CSV 다운로드
    with page.expect_download(timeout=8000) as dl_info:
        page.click("#csvBtn")
    download = dl_info.value
    csv_path = download.path()
    raw = open(csv_path, "rb").read()
    text = raw.decode("utf-8-sig")
    lines = text.strip().split("\r\n")
    check("CSV 다운로드 파일명", download.suggested_filename.startswith("swing-awards-votes-") and download.suggested_filename.endswith(".csv"), download.suggested_filename)
    check("CSV UTF-8 BOM 포함", raw.startswith(b"\xef\xbb\xbf"))
    check("CSV 헤더", lines[0] == "번호,보낸사람,익명,구분,최애,한마디,보낸시각", lines[0])
    check("CSV 행 수 = 13건 + 헤더", len(lines) == 14, len(lines))
    check("CSV에 익명·리더/팔뤄 데이터 포함", ",Y," in text and "익명" in text and "리더" in text and "팔뤄" in text and "스윙보리" in text)

    # 투표 삭제 (최신 1건 = 체리홉)
    page.once("dialog", lambda d: d.accept())
    page.locator(".admin-vote").first.locator(".btn-delete").click()
    page.wait_for_function("document.querySelectorAll('.admin-vote').length === 12", timeout=8000)
    page.wait_for_timeout(200)
    check("투표 삭제 → 목록 12건 · KPI 12", page.locator(".admin-vote").count() == 12 and page.inner_text("#adminKpiTotal") == "12")
    check("삭제 토스트", "삭제했어요" in page.inner_text("#toast"), page.inner_text("#toast"))
    code, data = api("GET", "/api/results")
    check("삭제 후 DB 총 12표 (리더 7 · 팔뤄 5)", data["totals"] == {"total": 12, "leader": 7, "follower": 5, "messages": 11}, data["totals"])

    # 로그아웃
    page.click("#logoutBtn")
    page.wait_for_selector("#loginCard:not([hidden])", timeout=5000)
    check("로그아웃 → 로그인 카드 복귀", page.locator("#loginCard").is_visible() and page.locator("#dashboard").is_hidden())

    # 로그인 안 한 상태로 API 직접 호출 → 401
    code, data = api("GET", "/api/admin/votes")
    check("로그아웃 후 관리자 API 401", code == 401 and data.get("code") == "unauthorized", (code, data))
    check("관리자 페이지 콘솔 오류 없음", len(errors) == 0, errors)
    ctx.close()

    # ---------- 8) 관리자 모바일(390×844) 레이아웃 ----------
    ctx, page, errors = new_page(browser, 390, 844, 2)
    page.goto(BASE + "/admin", wait_until="networkidle")
    page.fill("#loginPassword", ADMIN_PW)
    page.click("#loginBtn")
    page.wait_for_selector("#dashboard:not([hidden])", timeout=8000)
    page.wait_for_timeout(300)
    check("모바일 관리자 가로 넘침 없음", page.evaluate("document.documentElement.scrollWidth") == 390)
    page.screenshot(path=os.path.join(PREVIEWS, "preview-admin-mobile.png"), full_page=False)
    ctx.close()

    # ---------- 9) 같은 사람 합치기 (별칭) — /admin 저장 → /results 합산 반영 ----------
    c1, r1 = api("POST", "/api/votes", json={"isAnonymous": True, "targetRole": "leader", "targetName": "기업사장", "message": "늘 든든한 리더!"})
    c2, r2 = api("POST", "/api/votes", json={"isAnonymous": True, "targetRole": "leader", "targetName": "기사", "message": "무대 위 스텝이 멋져요"})
    check("별칭 합산 확인용 리더 표 2건 추가 201", c1 == 201 and c2 == 201, (c1, r1, c2, r2))

    ctx_a, page_a, errors_a = new_page(browser, 1280, 900, 1)
    page_a.goto(BASE + "/admin", wait_until="networkidle")
    page_a.fill("#loginPassword", ADMIN_PW)
    page_a.click("#loginBtn")
    page_a.wait_for_selector("#dashboard:not([hidden])", timeout=8000)
    page_a.wait_for_timeout(300)
    help_text = " ".join(page_a.inner_text("#configAliasesHelp").split())
    check(
        "관리자 설정에 '같은 사람 합치기 (별칭)' 입력칸 + 안내 문구",
        page_a.locator("#configAliases").is_visible()
        and '한 줄에 하나씩 "대표닉네임 = 별명1, 별명2" 형식으로 적으면 같은 사람으로 합산돼요. 예) 기업사장 = 기사' in help_text,
        help_text,
    )

    page_a.fill("#configAliases", "기업사장 = 기사")
    page_a.click("#configSaveBtn")
    page_a.wait_for_selector("#toast:not([hidden])", timeout=5000)
    page_a.wait_for_timeout(500)
    check("별칭 저장 토스트", "행사 설정을 저장했어요" in page_a.inner_text("#toast"), page_a.inner_text("#toast"))

    admin_items = [" ".join(t.split()) for t in page_a.locator(".admin-vote").all_inner_texts()]
    check(
        "관리자 목록: 원본 표기('기사')는 그대로 + 작은 태그 '→ 기업사장'",
        any("최애: 기사" in t and "→ 기업사장" in t for t in admin_items)
        and any("최애: 기업사장" in t and "→ 기업사장" not in t for t in admin_items)
        and page_a.locator(".admin-vote .alias-tag").count() == 1,
        admin_items[:4],
    )
    check("별칭 저장 후 원본 투표 행은 지워지지 않음 (내역 14건)", page_a.locator(".admin-vote").count() == 14 and page_a.inner_text("#adminVoteCount") == "14", page_a.inner_text("#adminVoteCount"))
    check("관리자 KPI 총 14 / 리더 9", page_a.inner_text("#adminKpiTotal") == "14" and page_a.inner_text("#adminKpiLeader") == "9")
    page_a.screenshot(path=os.path.join(PREVIEWS, "preview-admin-desktop.png"), full_page=True)
    check("관리자 별칭 화면 콘솔 오류 없음", len(errors_a) == 0, errors_a)
    ctx_a.close()

    raw_cfg = requests.get(BASE + "/api/config", timeout=10).text
    check("공개 /api/config 응답에 aliases·별칭·원본 닉네임 미노출", all(s not in raw_cfg for s in ("aliases", "기업사장", "기사")))
    raw_res = requests.get(BASE + "/api/results", timeout=10).text
    check("공개 /api/results 원문 응답에 aliases·원본 닉네임 미노출", all(s not in raw_res for s in ("aliases", "기업사장", "기사")))
    code, res_json = api("GET", "/api/results")
    gear = [e for e in res_json["rankings"]["leader"] if e["nameMasked"] == "기●●●"]
    check(
        "별칭 합산 API: 리더 '기●●●' 1명으로 묶여 2표 (모자이크 3칸 · 익명 키)",
        len(gear) == 1 and gear[0]["count"] == 2 and gear[0]["nameFirst"] == "기" and gear[0]["nameMaskCount"] == 3 and gear[0]["key"].startswith("c") and "name" not in gear[0],
        gear,
    )
    check("별칭 합산 후에도 리더 랭킹 합계 = 9표", sum(e["count"] for e in res_json["rankings"]["leader"]) == 9 and res_json["totals"]["leader"] == 9)

    ctx_r, page_r, errors_r = new_page(browser, 390, 844, 2)
    page_r.goto(BASE + "/results", wait_until="networkidle")
    page_r.wait_for_selector(".podium-card")
    page_r.wait_for_timeout(350)
    lblock = page_r.locator('.ranking-block[data-role="leader"]')
    cards = lblock.locator(".podium-card")
    gi_card = None
    for i in range(cards.count()):
        if cards.nth(i).locator(".name-first").inner_text() == "기":
            gi_card = cards.nth(i)
    gi_text = " ".join(gi_card.inner_text().split()) if gi_card is not None else ""
    check(
        "/results 리더 시상식대에 합산된 '기●●●' 2표 카드 (모자이크 3칸 · 실명 미노출)",
        gi_card is not None and gi_card.locator(".name-mosaic i").count() == 3 and "2표" in gi_text and "기업사장" not in gi_text and "기사" not in gi_text,
        gi_text,
    )
    check(
        "/results DOM에 별칭·원본 닉네임 미노출",
        all(n not in page_r.content() for n in ("기업사장", "기사", "aliases")),
    )
    check("결과 페이지 별칭 반영 화면 콘솔 오류 없음", len(errors_r) == 0, errors_r)
    ctx_r.close()

    # ---------- 10) 관리자 전용: 투표 직접 추가 (§ 원하는 만큼 같은 사람에게 중복 투표) ----------
    code, res_before = api("GET", "/api/results")
    t0 = res_before["totals"]
    leader_before = next(e for e in res_before["rankings"]["leader"] if e["nameFirst"] == "스")
    before_count = leader_before["count"]
    before_total = t0["total"]

    ctx_d, page_d, errors_d = new_page(browser, 1280, 900, 1)
    page_d.goto(BASE + "/admin", wait_until="networkidle")
    page_d.fill("#loginPassword", ADMIN_PW)
    page_d.click("#loginBtn")
    page_d.wait_for_selector("#dashboard:not([hidden])", timeout=8000)
    page_d.wait_for_timeout(300)

    add_head = " ".join(page_d.inner_text("#addVoteHeading").split())
    check(
        "관리자 페이지에 [+ 투표 직접 추가] 카드 (관리자 전용 · 중복 허용)",
        page_d.locator("#addVoteForm").is_visible()
        and "투표 직접 추가" in add_head
        and "관리자 전용 · 중복 허용" in add_head
        and page_d.inner_text("#addVoteSubmit") == "＋ 표 추가하기",
        add_head,
    )
    check(
        "직접 추가 폼 기본: 익명 해제 · 닉네임 입력칸 보임 · 리더/팔뤄 선택",
        not page_d.is_checked("#addAnon")
        and page_d.locator("#addVoterField").is_visible()
        and page_d.locator("#addRoleLeader").count() == 1
        and page_d.locator("#addRoleFollower").count() == 1,
    )
    page_d.evaluate("document.getElementById('toast').hidden = true")
    page_d.wait_for_timeout(150)
    page_d.screenshot(path=os.path.join(PREVIEWS, "preview-admin-desktop.png"), full_page=True)

    page_d.click("label[for=addAnon]")
    check(
        "익명 체크 → 닉네임 입력칸 숨김/비활성",
        page_d.is_checked("#addAnon") and page_d.locator("#addVoterField").is_hidden() and page_d.locator("#addVoterName").is_disabled(),
    )
    page_d.click("label[for=addAnon]")
    check(
        "익명 해제 → 닉네임 입력칸 복구",
        not page_d.is_checked("#addAnon") and page_d.locator("#addVoterField").is_visible() and page_d.locator("#addVoterName").is_enabled(),
    )

    page_d.click("#addVoteSubmit")
    page_d.wait_for_selector("#addVoteError:not([hidden])")
    check("보낸 사람 없이 제출 → 안내 문구 + 포커스", page_d.inner_text("#addVoteError") == "보낸 사람 닉네임을 적어주세요." and page_d.evaluate("document.activeElement.id") == "addVoterName", page_d.inner_text("#addVoteError"))
    page_d.fill("#addVoterName", "대리입력")
    page_d.click("#addVoteSubmit")
    page_d.wait_for_timeout(120)
    check("구분 미선택 → 안내 문구", page_d.inner_text("#addVoteError") == "최애가 리더인지 팔뤄인지 골라주세요.", page_d.inner_text("#addVoteError"))
    page_d.click("label[for=addRoleLeader]")
    check("리더 선택 → 선택 스타일", page_d.locator("#addRoleToggle .role-leader.is-selected").count() == 1 and page_d.locator("#addRoleToggle .role-follower.is-selected").count() == 0)
    page_d.click("#addVoteSubmit")
    page_d.wait_for_timeout(120)
    check("최애 미입력 → 안내 문구", page_d.inner_text("#addVoteError") == "최애 닉네임을 적어주세요.", page_d.inner_text("#addVoteError"))

    # 첫 번째 대리 표
    page_d.fill("#addVoterName", "대리입력")
    page_d.fill("#addTargetName", "스윙보리")
    page_d.fill("#addMessage", "관리자 대신 첫 번째 표")
    page_d.click("#addVoteSubmit")
    page_d.wait_for_selector("#addVoteStatus:not([hidden])", timeout=8000)
    page_d.wait_for_function(f"document.querySelectorAll('.admin-vote').length === {before_total + 1}", timeout=8000)
    page_d.wait_for_timeout(200)
    status1 = " ".join(page_d.inner_text("#addVoteStatus").split())
    first_item = " ".join(page_d.locator(".admin-vote").first.inner_text().split())
    check(
        "첫 번째 대리 표 추가 → 목록·KPI 즉시 새로고침 (+1 · 리더 +1)",
        page_d.locator(".admin-vote").count() == before_total + 1
        and page_d.inner_text("#adminKpiTotal") == str(t0["total"] + 1)
        and page_d.inner_text("#adminKpiLeader") == str(t0["leader"] + 1)
        and page_d.inner_text("#adminVoteCount") == str(before_total + 1),
        (page_d.inner_text("#adminKpiTotal"), page_d.inner_text("#adminVoteCount")),
    )
    check("성공 메시지 표시 (추가 완료 · 대리입력 · 리더 → 스윙보리)", "추가 완료" in status1 and "대리입력" in status1 and "리더" in status1 and "스윙보리" in status1, status1)
    check("성공 토스트 표시", "표를 추가했어요" in page_d.inner_text("#toast"), page_d.inner_text("#toast"))
    check("목록 맨 위에 새 표 (대리입력 · 리더 · 스윙보리 · 한 마디)", "대리입력" in first_item and "스윙보리" in first_item and "리더" in first_item and "관리자 대신 첫 번째 표" in first_item, first_item)
    check(
        "추가 후 입력칸 초기화 (글자칸 비움 · 익명/구분 선택은 유지)",
        page_d.input_value("#addVoterName") == ""
        and page_d.input_value("#addTargetName") == ""
        and page_d.input_value("#addMessage") == ""
        and not page_d.is_checked("#addAnon")
        and page_d.is_checked("#addRoleLeader")
        and page_d.locator("#addVoteError").is_hidden(),
    )

    # 같은 닉네임·같은 최애로 두 번째 표 (연속 입력)
    page_d.fill("#addVoterName", "대리입력")
    page_d.fill("#addTargetName", "스윙보리")
    page_d.fill("#addMessage", "관리자 대신 두 번째 표")
    page_d.click("#addVoteSubmit")
    page_d.wait_for_function(f"document.querySelectorAll('.admin-vote').length === {before_total + 2}", timeout=8000)
    page_d.wait_for_timeout(200)
    check(
        "같은 닉네임·같은 최애로 연속 2표 추가 가능 (중복 차단 없음) → KPI 총 +2 · 리더 +2 · 한 마디 +2",
        page_d.locator(".admin-vote").count() == before_total + 2
        and page_d.inner_text("#adminKpiTotal") == str(t0["total"] + 2)
        and page_d.inner_text("#adminKpiLeader") == str(t0["leader"] + 2)
        and page_d.inner_text("#adminKpiFollower") == str(t0["follower"])
        and page_d.inner_text("#adminKpiMessages") == str(t0["messages"] + 2),
        [page_d.inner_text(s) for s in ("#adminKpiTotal", "#adminKpiLeader", "#adminKpiFollower", "#adminKpiMessages")],
    )
    check(
        "목록 맨 위 두 표 모두 보낸 사람 '대리입력'",
        page_d.locator(".admin-vote").nth(0).locator(".vote-voter").inner_text() == "대리입력"
        and page_d.locator(".admin-vote").nth(1).locator(".vote-voter").inner_text() == "대리입력",
    )

    # 익명·팔뤄로 한 표 더
    page_d.click("label[for=addAnon]")
    page_d.click("label[for=addRoleFollower]")
    page_d.fill("#addTargetName", "로즈스텝")
    page_d.click("#addVoteSubmit")
    page_d.wait_for_function(f"document.querySelectorAll('.admin-vote').length === {before_total + 3}", timeout=8000)
    page_d.wait_for_timeout(200)
    anon_item = " ".join(page_d.locator(".admin-vote").first.inner_text().split())
    check(
        "익명·팔뤄로 추가 → 목록 맨 위 익명 배지 · 🌹 팔뤄 · 로즈스텝 (한 마디 없음)",
        page_d.locator(".admin-vote").first.locator(".badge-anon").count() == 1
        and "팔뤄" in anon_item
        and "로즈스텝" in anon_item
        and "한 마디 없음" in anon_item,
        anon_item,
    )
    check(
        "익명·팔뤄 추가 후 KPI: 총 +3 · 리더 +2 · 팔뤄 +1",
        page_d.inner_text("#adminKpiTotal") == str(t0["total"] + 3)
        and page_d.inner_text("#adminKpiFollower") == str(t0["follower"] + 1),
        [page_d.inner_text(s) for s in ("#adminKpiTotal", "#adminKpiLeader", "#adminKpiFollower", "#adminKpiMessages")],
    )

    # /api/results 반영
    code, res_after = api("GET", "/api/results")
    ta = res_after["totals"]
    leader_after = next(e for e in res_after["rankings"]["leader"] if e["nameFirst"] == "스")
    check(
        "/api/results: 총 +3표 (리더 +2 · 팔뤄 +1 · 한 마디 +2)",
        ta["total"] == t0["total"] + 3 and ta["leader"] == t0["leader"] + 2 and ta["follower"] == t0["follower"] + 1 and ta["messages"] == t0["messages"] + 2,
        ta,
    )
    check(
        "/api/results 리더 '스' 표 +2 (모자이크 '스●●●' 유지 · 원본 닉네임 미노출)",
        leader_after["count"] == before_count + 2
        and leader_after["nameMasked"] == "스●●●"
        and leader_after["nameMaskCount"] == 3
        and "스윙보리" not in json.dumps(res_after, ensure_ascii=False)
        and "로즈스텝" not in json.dumps(res_after, ensure_ascii=False),
        leader_after,
    )

    ctx_dr, page_dr, errors_dr = new_page(browser, 390, 844, 2)
    page_dr.goto(BASE + "/results", wait_until="networkidle")
    page_dr.wait_for_selector(".podium-card")
    page_dr.wait_for_timeout(350)
    lblock_d = page_dr.locator('.ranking-block[data-role="leader"]')
    cards_d = lblock_d.locator(".podium-card")
    se_card = None
    for i in range(cards_d.count()):
        if cards_d.nth(i).locator(".name-first").inner_text() == "스":
            se_card = cards_d.nth(i)
    se_text = " ".join(se_card.inner_text().split()) if se_card is not None else ""
    check(
        "/results 리더 '스●●●' 카드에 관리자 추가 2표 반영",
        se_card is not None and se_card.locator(".name-mosaic i").count() == 3 and f"{before_count + 2}표" in se_text and "스윙보리" not in page_dr.content(),
        se_text,
    )
    check("/results KPI 총 투표 수 = 관리자 추가 반영값", page_dr.inner_text("#kpiTotal") == str(t0["total"] + 3), page_dr.inner_text("#kpiTotal"))
    check("결과 페이지(관리자 추가 반영) 콘솔 오류 없음", len(errors_dr) == 0, errors_dr)
    ctx_dr.close()

    code, data = api("POST", "/api/admin/votes", json={"isAnonymous": True, "targetRole": "leader", "targetName": "스윙보리"})
    check("미인증 POST /api/admin/votes → 401", code == 401 and (data or {}).get("code") == "unauthorized", (code, data))
    check("관리자 직접 추가 화면 콘솔 오류 없음", len(errors_d) == 0, errors_d)
    ctx_d.close()

    # ---------- 11) 결과 발표 전용 페이지 (/reveal) ----------
    print("\n=== [11] 결과 발표 페이지 /reveal ===")
    # 이 시점 상태: 전체 17표 (리더 11 · 팔뤄 6) — 리더 1위 스윙보리 6표, 팔뤄 1위 피쉬테일 3표
    ctx, page, errors = new_page(browser, 1280, 800, 1)
    page.goto(BASE + "/reveal", wait_until="networkidle")
    page.wait_for_selector("#lockScreen:not([hidden])", timeout=8000)
    page.wait_for_timeout(300)
    check("발표 페이지 미인증: 발표 전 잠금 화면 표시 · 무대 숨김", page.locator("#lockScreen").is_visible() and page.locator("#revealStage").is_hidden())
    check("발표 페이지 robots noindex, nofollow", page.get_attribute('meta[name="robots"]', "content") == "noindex, nofollow")
    lock_text = " ".join(page.inner_text("#lockScreen").split())
    check("잠금 화면 문구 — 발표 전 잠금 화면 · 진행자 비밀번호 안내", "발표 전 잠금 화면" in lock_text and "진행자 비밀번호를 입력하면 시상식 결과가 열립니다" in lock_text, lock_text)
    lock_html = page.content()
    check(
        "미인증 잠금 화면 DOM에 실명·결과 미노출",
        all(n not in lock_html for n in ("스윙보리", "피쉬테일", "린디루나", "재즈핸즈", "부기우기", "로즈스텝", "기업사장"))
        and "35.3" not in lock_html
        and "17.6" not in lock_html,
    )
    check("잠금 화면 1280 가로 넘침 없음", page.evaluate("document.documentElement.scrollWidth") == 1280)
    page.screenshot(path=os.path.join(PREVIEWS, "preview-reveal-locked.png"), full_page=False)

    page.click("#lockBtn")
    page.wait_for_selector("#lockError:not([hidden])")
    check("빈 비밀번호 → 잠금 화면 안내", page.inner_text("#lockError") == "비밀번호를 입력해 주세요.", page.inner_text("#lockError"))
    page.fill("#lockPassword", "wrong-pw")
    page.click("#lockBtn")
    page.wait_for_function("document.getElementById('lockError').textContent === '비밀번호가 맞지 않아요.'", timeout=5000)
    check("틀린 비밀번호 → 오류 · 무대는 계속 잠김", page.locator("#revealStage").is_hidden() and page.locator("#lockScreen").is_visible())

    page.fill("#lockPassword", ADMIN_PW)
    page.click("#lockBtn")
    page.wait_for_selector("#revealStage:not([hidden])", timeout=8000)
    page.wait_for_timeout(450)
    check("진행자 로그인 → 시상식 무대 열림 · 잠금 화면 숨김", page.locator("#revealStage").is_visible() and page.locator("#lockScreen").is_hidden())
    check(
        "무대 공식 포스터 헤더 — SWING FRIENDS 로고 · Goodbye 스크립트 · 어워드 타이틀 · 날짜 · 새해 카운트다운 이후 발표 · SWING TIME BAR",
        page.get_attribute(".reveal-header .poster-logo", "alt") == "SWING FRIENDS"
        and " ".join(page.inner_text(".reveal-header .poster-script").split()) == "Goodbye 2026, Hello 2027"
        and page.inner_text("#revealEventTitle") == "2026 스윙프렌즈 연말파티"
        and "2026. 12. 31. (목)" in page.inner_text(".reveal-header .poster-meta")
        and "새해 카운트다운 이후 발표" in page.inner_text(".reveal-header .poster-meta")
        and "SWING TIME BAR" in page.inner_text(".reveal-header .poster-meta")
        and page.locator(".reveal-header .poster-deadline").count() == 0,
        page.inner_text(".reveal-header"),
    )
    check(
        "두 수상자 카드 제목 — 올해의 최애 리더 · 올해의 최애 팔뤄",
        "올해의 최애 리더" in page.inner_text("#leaderCard") and "올해의 최애 팔뤄" in page.inner_text("#followerCard"),
    )
    check(
        "초기 베일 상태: 두 카드 모두 가림(🏆 ?) · 수상자 영역 없음",
        page.get_attribute("#leaderCard", "data-state") == "veiled"
        and page.get_attribute("#followerCard", "data-state") == "veiled"
        and page.locator("#leaderCard .reveal-veil").is_visible()
        and page.locator("#followerCard .reveal-veil").is_visible()
        and "?" in page.inner_text("#leaderCard .reveal-veil")
        and "🏆" in page.inner_text("#leaderCard .reveal-veil")
        and page.locator(".reveal-winner").count() == 0,
    )
    veil_html = page.content()
    check(
        "베일 상태 DOM에 실명·득표율 미노출",
        all(n not in veil_html for n in ("스윙보리", "피쉬테일", "린디루나", "재즈핸즈", "부기우기", "로즈스텝", "기업사장"))
        and "35.3" not in veil_html
        and "17.6" not in veil_html,
    )
    check(
        "발표 컨트롤 4종 — 최애 리더 공개 · 최애 팔뤄 공개 · 둘 다 공개 · 다시 가리기",
        page.inner_text("#revealLeaderBtn") == "👑 최애 리더 공개"
        and page.inner_text("#revealFollowerBtn") == "🌹 최애 팔뤄 공개"
        and "둘 다 공개" in page.inner_text("#revealBothBtn")
        and page.inner_text("#hideAllBtn") == "다시 가리기",
        (page.inner_text("#revealLeaderBtn"), page.inner_text("#revealFollowerBtn"), page.inner_text("#revealBothBtn"), page.inner_text("#hideAllBtn")),
    )
    check(
        "유틸리티 — 새로고침 버튼 · 관리자로 돌아가기(/admin)",
        page.locator("#revealRefreshBtn").is_visible()
        and page.get_attribute("#toAdminLink", "href") == "/admin"
        and "관리자로 돌아가기" in page.inner_text("#toAdminLink"),
    )
    page.screenshot(path=os.path.join(PREVIEWS, "preview-reveal-veiled.png"), full_page=False)

    # 리더 공개
    page.click("#revealLeaderBtn")
    page.wait_for_selector("#leaderCard .reveal-winner", timeout=5000)
    page.wait_for_timeout(700)
    lt_text = " ".join(page.inner_text("#leaderCard").split())
    lt_pct = "".join(page.inner_text("#leaderCard .reveal-pct").split())
    check(
        "리더 공개 → 베일이 걷히고 팔뤄 카드는 그대로 베일",
        page.get_attribute("#leaderCard", "data-state") == "revealed"
        and page.locator("#leaderCard .reveal-veil").count() == 0
        and page.get_attribute("#followerCard", "data-state") == "veiled"
        and page.locator("#followerCard .reveal-veil").is_visible(),
    )
    check("리더 1위 닉네임 전체 공개 — 스윙보리 (모자이크 없음)", page.locator("#leaderCard .reveal-name").all_inner_texts() == ["스윙보리"] and "●" not in lt_text, lt_text)
    check(
        "리더 1위 전체 투표 수 대비 득표율 — 6/17 = 35.3% (득표 수 비노출)",
        lt_pct == "35.3%" and page.locator("#leaderCard .reveal-total").count() == 0,
        lt_pct,
    )
    check("리더 부문 보조 표기 — (리더 부문 54.5%)", page.inner_text("#leaderCard .reveal-role-note") == "(리더 부문 54.5%)", page.inner_text("#leaderCard .reveal-role-note"))
    check("리더 공개 시점에 팔뤄 실명은 아직 DOM에 없음", "피쉬테일" not in page.content() and "부기우기" not in page.content())

    # 팔뤄 공개
    page.click("#revealFollowerBtn")
    page.wait_for_selector("#followerCard .reveal-winner", timeout=5000)
    page.wait_for_timeout(700)
    ft_pct = "".join(page.inner_text("#followerCard .reveal-pct").split())
    check(
        "팔뤄 공개 → 팔뤄 1위 닉네임 전체 공개 — 피쉬테일",
        page.get_attribute("#followerCard", "data-state") == "revealed" and page.locator("#followerCard .reveal-name").all_inner_texts() == ["피쉬테일"],
        page.locator("#followerCard .reveal-name").all_inner_texts(),
    )
    check(
        "팔뤄 1위 전체 투표 수 대비 득표율 — 3/17 = 17.6% (득표 수 비노출)",
        ft_pct == "17.6%" and page.locator("#followerCard .reveal-total").count() == 0,
        ft_pct,
    )
    check("팔뤄 부문 보조 표기 — (팔뤄 부문 50%)", page.inner_text("#followerCard .reveal-role-note") == "(팔뤄 부문 50%)", page.inner_text("#followerCard .reveal-role-note"))
    stage_text = page.inner_text("#revealStage")
    stage_html = page.inner_html("#revealStage")
    check(
        "공개 상태 화면·DOM에 득표 수(\\d+표) 미노출",
        re.search(r"\d+\s*표", stage_text) is None and re.search(r"\d+\s*표", stage_html) is None,
        (re.findall(r".{0,12}\d+\s*표.{0,8}", stage_text), re.findall(r".{0,12}\d+\s*표.{0,8}", stage_html)),
    )
    check(
        "공개 후에도 딱 두 카드만 — 공동 1위 배지 · 전체 순위표 · 한 마디 피드 없음",
        page.locator(".reveal-tie-badge").count() == 0 and page.locator(".rank-list").count() == 0 and page.locator(".message-card").count() == 0,
    )

    # 데스크톱 1280×800 — 둘 다 공개 상태 (컨페티 한 번 더)
    page.click("#revealBothBtn")
    page.wait_for_timeout(450)
    lb, fb = page.locator("#leaderCard").bounding_box(), page.locator("#followerCard").bounding_box()
    cb = page.locator(".reveal-controls").bounding_box()
    check(
        "데스크톱 1280: 두 수상자 카드 2열 나란히 · 같은 높이",
        abs(lb["y"] - fb["y"]) <= 2 and abs(lb["height"] - fb["height"]) <= 2 and lb["x"] + lb["width"] <= fb["x"] + 1,
        (lb, fb),
    )
    check(
        "데스크톱 1280×800: 스크롤 없이 헤더 · 두 카드 · 컨트롤 한 화면에 꽉",
        page.evaluate("document.documentElement.scrollHeight") <= 800
        and page.evaluate("document.documentElement.scrollWidth") == 1280
        and lb["y"] + lb["height"] <= 800
        and fb["y"] + fb["height"] <= 800
        and cb["y"] + cb["height"] <= 800,
        (page.evaluate("document.documentElement.scrollHeight"), lb, fb, cb),
    )
    check("데스크톱 카드가 화면을 크게 채움 (높이 ≥ 480)", lb["height"] >= 480 and fb["height"] >= 480, (lb["height"], fb["height"]))
    page.screenshot(path=os.path.join(PREVIEWS, "preview-reveal-desktop.png"), full_page=False)

    # 1920×1080 빔프로젝터
    page.set_viewport_size({"width": 1920, "height": 1080})
    page.wait_for_timeout(400)
    lb2, fb2 = page.locator("#leaderCard").bounding_box(), page.locator("#followerCard").bounding_box()
    cb2 = page.locator(".reveal-controls").bounding_box()
    check(
        "1920×1080 빔프로젝터: 스크롤 없이 두 카드 + 컨트롤 한 화면",
        page.evaluate("document.documentElement.scrollHeight") <= 1080
        and page.evaluate("document.documentElement.scrollWidth") == 1920
        and lb2["y"] + lb2["height"] <= 1080
        and fb2["y"] + fb2["height"] <= 1080
        and cb2["y"] + cb2["height"] <= 1080,
        (page.evaluate("document.documentElement.scrollHeight"), lb2, cb2),
    )
    page.set_viewport_size({"width": 1280, "height": 800})
    page.wait_for_timeout(300)

    # 다시 가리기 / 둘 다 공개
    page.click("#hideAllBtn")
    page.wait_for_timeout(250)
    check(
        "다시 가리기 → 두 카드 모두 베일 · 실명 DOM에서 사라짐",
        page.get_attribute("#leaderCard", "data-state") == "veiled"
        and page.get_attribute("#followerCard", "data-state") == "veiled"
        and page.locator(".reveal-winner").count() == 0
        and "스윙보리" not in page.content()
        and "피쉬테일" not in page.content(),
    )
    page.click("#revealBothBtn")
    page.wait_for_timeout(700)
    check(
        "둘 다 공개 → 두 카드 동시에 공개 · 실명 전체 공개",
        page.get_attribute("#leaderCard", "data-state") == "revealed"
        and page.get_attribute("#followerCard", "data-state") == "revealed"
        and page.locator("#leaderCard .reveal-name").all_inner_texts() == ["스윙보리"]
        and page.locator("#followerCard .reveal-name").all_inner_texts() == ["피쉬테일"],
    )

    # 동점(공동 1위) — 관리자 API로 기업사장에 4표 더해 스윙보리(6표)와 동점 만들기
    r_login = requests.post(BASE + "/api/admin/login", json={"password": ADMIN_PW}, timeout=10)
    sc = r_login.headers.get("set-cookie", "")
    token = sc.split("av_admin=")[1].split(";")[0] if "av_admin=" in sc else ""
    adm_headers = {"Cookie": "av_admin=" + token}
    added_ids = []
    for _ in range(4):
        r_add = requests.post(BASE + "/api/admin/votes", json={"isAnonymous": True, "targetRole": "leader", "targetName": "기업사장"}, headers=adm_headers, timeout=10)
        if r_add.status_code == 201:
            added_ids.append(r_add.json()["vote"]["id"])
    check("동점 확인용 기업사장 4표 추가 (관리자 API)", len(added_ids) == 4, added_ids)
    page.click("#revealRefreshBtn")
    page.wait_for_function("document.querySelectorAll('#leaderCard .reveal-name').length === 2", timeout=5000)
    page.wait_for_timeout(650)
    tie_names = page.locator("#leaderCard .reveal-name").all_inner_texts()
    tie_pct = "".join(page.inner_text("#leaderCard .reveal-pct").split())
    check(
        "공동 1위: '공동 1위' 배지 + 두 닉네임 모두 전체 공개",
        page.locator("#leaderCard .reveal-tie-badge").is_visible()
        and "공동 1위" in page.inner_text("#leaderCard .reveal-tie-badge")
        and tie_names == ["스윙보리", "기업사장"],
        (tie_names, " ".join(page.inner_text("#leaderCard").split())),
    )
    check(
        "공동 1위 득표율 — 6/21 = 28.6% · (리더 부문 40%) · 득표 수 비노출",
        tie_pct == "28.6%"
        and page.locator("#leaderCard .reveal-total").count() == 0
        and page.inner_text("#leaderCard .reveal-role-note") == "(리더 부문 40%)"
        and re.search(r"\d+\s*표", page.inner_html("#revealStage")) is None,
        (tie_pct, page.inner_text("#leaderCard .reveal-role-note")),
    )
    check(
        "동점이어도 팔뤄 카드는 그대로 · 1280×800 안에 넘침 없음",
        page.locator("#followerCard .reveal-name").all_inner_texts() == ["피쉬테일"]
        and page.evaluate("document.documentElement.scrollHeight") <= 800
        and page.evaluate("document.documentElement.scrollWidth") == 1280,
    )
    page.screenshot(path=os.path.join(PREVIEWS, "preview-reveal-tie-desktop.png"), full_page=False)
    ok_del = True
    for vid in added_ids:
        r_del = requests.delete(BASE + "/api/admin/votes/" + str(vid), headers=adm_headers, timeout=10)
        ok_del = ok_del and r_del.status_code == 200
    page.click("#revealRefreshBtn")
    page.wait_for_function("document.querySelectorAll('#leaderCard .reveal-name').length === 1", timeout=5000)
    page.wait_for_timeout(400)
    check(
        "동점 표 정리 후 단독 1위 복귀 — 스윙보리 · 6/17 35.3% · 공동 1위 배지 없음",
        ok_del
        and page.locator("#leaderCard .reveal-tie-badge").count() == 0
        and page.locator("#leaderCard .reveal-name").all_inner_texts() == ["스윙보리"]
        and "".join(page.inner_text("#leaderCard .reveal-pct").split()) == "35.3%",
    )
    check("발표 무대 콘솔 오류 없음", len(errors) == 0, errors)
    ctx.close()

    # 관리자 페이지 상단 '🎬 결과 발표 페이지 열기' 링크 → /reveal
    ctx_a, page_a, errors_a = new_page(browser, 1280, 800, 1)
    page_a.goto(BASE + "/admin", wait_until="networkidle")
    page_a.fill("#loginPassword", ADMIN_PW)
    page_a.click("#loginBtn")
    page_a.wait_for_selector("#dashboard:not([hidden])", timeout=8000)
    page_a.wait_for_timeout(250)
    link = page_a.locator("#toRevealLink")
    check(
        "관리자 상단에 '🎬 결과 발표 페이지 열기' 링크(/reveal)",
        link.is_visible() and link.get_attribute("href") == "/reveal" and "🎬 결과 발표 페이지 열기" in " ".join(link.inner_text().split()),
        link.inner_text(),
    )
    link.click()
    page_a.wait_for_selector("#revealStage:not([hidden])", timeout=8000)
    page_a.wait_for_timeout(300)
    check(
        "관리자 링크 클릭 → /reveal 무대 진입 (로그인 유지 · 처음엔 베일 상태)",
        page_a.url.rstrip("/").endswith("/reveal") and page_a.locator("#revealStage").is_visible() and page_a.get_attribute("#leaderCard", "data-state") == "veiled",
        page_a.url,
    )
    check("관리자 → 발표 페이지 이동 콘솔 오류 없음", len(errors_a) == 0, errors_a)
    ctx_a.close()

    # 모바일 390 — 잠금 화면 → 로그인 → 베일 → 둘 다 공개
    ctx_m, page_m, errors_m = new_page(browser, 390, 844, 2)
    page_m.goto(BASE + "/reveal", wait_until="networkidle")
    page_m.wait_for_selector("#lockScreen:not([hidden])", timeout=8000)
    page_m.wait_for_timeout(250)
    check("모바일 잠금 화면: 가로 넘침 없음 (390)", page_m.evaluate("document.documentElement.scrollWidth") == 390)
    page_m.fill("#lockPassword", ADMIN_PW)
    page_m.click("#lockBtn")
    page_m.wait_for_selector("#revealStage:not([hidden])", timeout=8000)
    page_m.wait_for_timeout(300)
    page_m.click("#revealBothBtn")
    page_m.wait_for_timeout(700)
    mlb, mfb = page_m.locator("#leaderCard").bounding_box(), page_m.locator("#followerCard").bounding_box()
    check("모바일 390: 두 카드가 세로로 위·아래 배치", abs(mlb["x"] - mfb["x"]) <= 2 and mlb["y"] + mlb["height"] <= mfb["y"] + 1, (mlb, mfb))
    check(
        "모바일 390: 가로 넘침 0 · 두 카드 모두 화면 폭 안에",
        page_m.evaluate("document.documentElement.scrollWidth") == 390
        and mlb["x"] >= 0
        and mlb["x"] + mlb["width"] <= 390
        and mfb["x"] + mfb["width"] <= 390,
        (page_m.evaluate("document.documentElement.scrollWidth"), mlb, mfb),
    )
    check(
        "모바일에서도 실명·전체 대비 득표율 공개 (스윙보리 35.3% · 피쉬테일 17.6%)",
        page_m.locator("#leaderCard .reveal-name").all_inner_texts() == ["스윙보리"]
        and page_m.locator("#followerCard .reveal-name").all_inner_texts() == ["피쉬테일"]
        and "".join(page_m.inner_text("#leaderCard .reveal-pct").split()) == "35.3%"
        and "".join(page_m.inner_text("#followerCard .reveal-pct").split()) == "17.6%",
    )
    page_m.screenshot(path=os.path.join(PREVIEWS, "preview-reveal-mobile.png"), full_page=True)
    check("발표 페이지 모바일 콘솔 오류 없음", len(errors_m) == 0, errors_m)
    ctx_m.close()


def run_demo(browser):
    print("\n=== [B] 미리보기(데모) 모드 — /api 가 없는 localhost ===")
    ctx, page, errors = new_page(browser, 390, 844, 2)
    page.goto(DEMO_BASE + "/results.html", wait_until="networkidle")
    page.wait_for_selector(".podium-card")
    page.wait_for_timeout(400)

    check("데모 모드 배지 표시", page.locator("#previewBadge").is_visible() and "미리보기 모드" in page.inner_text("#previewBadge"))
    check("데모 샘플 12표 / 6 / 6 / 11", [page.inner_text(s) for s in ("#kpiTotal", "#kpiLeader", "#kpiFollower", "#kpiMessages")] == ["12", "6", "6", "11"])
    names = page.locator(".podium-name .name-first").all_inner_texts()
    check("데모: 리더·팔뤄 분리된 두 포디움 [스, 린, 재] / [피, 부, 로] + 각 3칸 모자이크 (실명 미노출)", names == ["스", "린", "재", "피", "부", "로"] and page.locator(".podium-name .name-mosaic i").count() == 18 and all(n not in page.content() for n in ("스윙보리", "피쉬테일", "린디루나")), names)
    check("데모: 전체 탭은 두 섹션 모두 노출 · 리더 6표 / 팔뤄 6표 기준", page.locator(".ranking-block[data-role=\"leader\"]").is_visible() and page.locator(".ranking-block[data-role=\"follower\"]").is_visible() and page.inner_text("#leaderScope") == "리더 총 6표 기준 · 3명" and page.inner_text("#followerScope") == "팔뤄 총 6표 기준 · 3명")
    page.click("#tabLeader")
    page.wait_for_timeout(150)
    check("데모 리더 탭: [스, 린, 재] · 팔뤄 섹션 숨김", page.locator("#leaderPodium .podium-name .name-first").all_inner_texts() == ["스", "린", "재"] and page.locator("#followerBlock").is_hidden(), page.locator("#leaderPodium .podium-name .name-first").all_inner_texts())
    check("데모에서도 공백 표기 합산 (스윙 보리 → 스 3표, 모자이크 3칸 · 리더 6표 기준 50%)", "3표" in page.locator("#leaderPodium .podium-1").inner_text() and "50%" in page.locator("#leaderPodium .podium-1").inner_text() and page.inner_text("#leaderPodium .podium-1 .name-first") == "스" and page.locator("#leaderPodium .podium-1 .name-mosaic i").count() == 3)
    page.click("#tabFollower")
    page.wait_for_timeout(150)
    check("데모 팔뤄 탭: [피, 부, 로] · 리더 섹션 숨김", page.locator("#followerPodium .podium-name .name-first").all_inner_texts() == ["피", "부", "로"] and page.locator("#leaderBlock").is_hidden(), page.locator("#followerPodium .podium-name .name-first").all_inner_texts())
    page.click("#tabAll")
    page.wait_for_timeout(150)
    page.add_style_tag(content=".tabs-row{position:static !important}")
    page.evaluate("window.scrollTo(0, 0)")
    page.wait_for_timeout(120)
    page.screenshot(path=os.path.join(PREVIEWS, "preview-demo-results-mobile.png"), full_page=True)

    # 데모 투표 제출
    page.goto(DEMO_BASE + "/index.html", wait_until="networkidle")
    page.wait_for_timeout(400)
    check("데모 투표 페이지 배지 + 12표 힌트", page.locator("#previewBadge").is_visible() and "12" in page.inner_text("#voteCountText"))
    page.fill("#voterName", "데모테스터")
    page.click("label[for=roleLeader]")
    page.fill("#targetName", "스윙보리")
    page.fill("#message", "데모 투표 테스트 🥂")
    page.click("#submitBtn")
    page.wait_for_selector("#donePanel:not([hidden])", timeout=6000)
    check("데모 모드 투표 완료 화면", page.inner_text("#doneVoter") == "데모테스터" and page.inner_text("#doneTarget") == "스윙보리")
    page.reload(wait_until="networkidle")
    page.wait_for_selector("#alreadyVotedPanel:not([hidden])", timeout=6000)
    check("데모: 제출 후 새로고침 → '이미 소중한 한 표를 보내셨어요!' 잠금 카드", page.locator("#alreadyVotedPanel").is_visible() and page.locator("#voteSection").is_hidden() and "이미 소중한 한 표를 보내셨어요!" in page.inner_text("#alreadyVotedPanel"))
    page.goto(DEMO_BASE + "/results.html", wait_until="networkidle")
    page.wait_for_selector(".podium-card")
    page.wait_for_timeout(300)
    check("데모 투표가 결과에 반영 (13표 · 리더 1위 스 4표 · 7표 기준 57.1%)", page.inner_text("#kpiTotal") == "13" and "4표" in page.locator("#leaderPodium .podium-1").inner_text() and "57.1%" in page.locator("#leaderPodium .podium-1").inner_text() and page.inner_text("#leaderPodium .podium-1 .name-first") == "스" and "스윙보리" not in page.content())
    check("데모 결과: 팔뤄 포디움은 그대로 피 3표 · 50%", "3표" in page.locator("#followerPodium .podium-1").inner_text() and "50%" in page.locator("#followerPodium .podium-1").inner_text())

    # 데모 관리자: 아무 비밀번호나 통과
    page.goto(DEMO_BASE + "/admin.html", wait_until="networkidle")
    page.wait_for_timeout(400)
    check("데모 관리자: 로그인 안내 문구 노출", page.locator("#loginDemoHint").is_visible() and "아무 비밀번호나" in page.inner_text("#loginDemoHint"))
    page.fill("#loginPassword", "아무거나-123")
    page.click("#loginBtn")
    page.wait_for_selector("#dashboard:not([hidden])", timeout=6000)
    page.wait_for_timeout(300)
    check("데모 관리자: 아무 비밀번호나 통과 · 13건", page.locator(".admin-vote").count() == 13 and page.inner_text("#adminKpiTotal") == "13")
    check("데모 관리자에도 최애 실명 노출", "스윙보리" in page.inner_text("#adminVoteList") and "피쉬테일" in page.inner_text("#adminVoteList"))
    # 데모에서도 별칭 합치기 동작 (스윙보리 4표 + 린디루나 2표 → 스윙보리 6표)
    page.fill("#configAliases", "스윙보리 = 린디루나")
    page.click("#configSaveBtn")
    page.wait_for_selector("#toast:not([hidden])", timeout=5000)
    page.wait_for_timeout(400)
    demo_items = [" ".join(t.split()) for t in page.locator(".admin-vote").all_inner_texts()]
    check("데모 관리자 목록: '린디루나' 행에 '→ 스윙보리' 태그", any("최애: 린디루나" in t and "→ 스윙보리" in t for t in demo_items), demo_items[:2])
    page.goto(DEMO_BASE + "/results.html", wait_until="networkidle")
    page.wait_for_selector(".podium-card")
    page.wait_for_timeout(300)
    lp1_text = " ".join(page.locator("#leaderPodium .podium-1").inner_text().split())
    check(
        "데모 결과: 별칭 합산으로 스 6표 · 85.7% (리더 7표 기준) · 린디루나 별도 후보 사라짐",
        "6표" in lp1_text and "85.7%" in lp1_text and page.locator("#leaderPodium .podium-name .name-first").all_inner_texts() == ["스", "재"] and "스윙보리" not in page.content() and "린디루나" not in page.content(),
        (lp1_text, page.locator("#leaderPodium .podium-name .name-first").all_inner_texts()),
    )
    page.goto(DEMO_BASE + "/admin.html", wait_until="networkidle")
    page.wait_for_selector("#dashboard:not([hidden])", timeout=6000)
    page.wait_for_timeout(200)
    page.click("#toggleOpenBtn")
    page.wait_for_function("document.getElementById('openStateText').textContent === '투표 마감됨'", timeout=5000)
    page.goto(DEMO_BASE + "/index.html", wait_until="networkidle")
    page.wait_for_timeout(300)
    check("데모: 투표 닫으면 투표 페이지가 마감 카드", page.locator("#closedPanel").is_visible() and page.locator("#voteSection").is_hidden())

    # 데모: 관리자 직접 추가 (마감 상태에서도 가능 · 중복 허용)
    page.goto(DEMO_BASE + "/admin.html", wait_until="networkidle")
    page.wait_for_selector("#dashboard:not([hidden])", timeout=6000)
    page.wait_for_timeout(200)
    demo_before = page.locator(".admin-vote").count()
    check("데모 관리자: 투표 마감 상태 · 직접 추가 폼 보임", page.inner_text("#openStateText") == "투표 마감됨" and page.locator("#addVoteForm").is_visible(), page.inner_text("#openStateText"))
    page.fill("#addVoterName", "데모관리자")
    page.click("label[for=addRoleLeader]")
    page.fill("#addTargetName", "스윙보리")
    page.fill("#addMessage", "데모 대리 표")
    page.click("#addVoteSubmit")
    page.wait_for_function(f"document.querySelectorAll('.admin-vote').length === {demo_before + 1}", timeout=6000)
    page.wait_for_timeout(200)
    check(
        "데모 관리자 직접 추가: 마감 상태에서도 1표 추가 · 목록/KPI 갱신 · 입력칸 초기화",
        page.locator(".admin-vote").count() == demo_before + 1
        and page.inner_text("#adminKpiTotal") == str(demo_before + 1)
        and page.input_value("#addVoterName") == ""
        and "추가 완료" in page.inner_text("#addVoteStatus"),
        page.inner_text("#addVoteStatus"),
    )
    page.fill("#addVoterName", "데모관리자")
    page.fill("#addTargetName", "스윙보리")
    page.click("#addVoteSubmit")
    page.wait_for_function(f"document.querySelectorAll('.admin-vote').length === {demo_before + 2}", timeout=6000)
    page.wait_for_timeout(200)
    check("데모 관리자 직접 추가: 같은 닉네임으로 연속 2표", page.locator(".admin-vote").count() == demo_before + 2 and page.inner_text("#adminKpiTotal") == str(demo_before + 2), page.inner_text("#adminKpiTotal"))
    page.goto(DEMO_BASE + "/results.html", wait_until="networkidle")
    page.wait_for_selector(".podium-card")
    page.wait_for_timeout(300)
    lp1_after = " ".join(page.locator("#leaderPodium .podium-1").inner_text().split())
    check(
        "데모 /results에 관리자 추가 2표 반영 (스 8표 · 리더 9표 기준 88.9% · 실명 미노출)",
        "8표" in lp1_after and "88.9%" in lp1_after and "스윙보리" not in page.content(),
        lp1_after,
    )

    # 데모: 결과 발표 페이지 (/reveal.html) — 진행자 세션이 있으니 바로 무대
    page.goto(DEMO_BASE + "/reveal.html", wait_until="networkidle")
    page.wait_for_selector("#revealStage:not([hidden])", timeout=6000)
    page.wait_for_timeout(300)
    check(
        "데모 발표 페이지: 미리보기 배지 + 초기 베일 상태",
        page.locator("#previewBadge").is_visible() and page.get_attribute("#leaderCard", "data-state") == "veiled" and page.locator(".reveal-winner").count() == 0,
    )
    page.click("#revealBothBtn")
    page.wait_for_timeout(700)
    demo_l_pct = "".join(page.inner_text("#leaderCard .reveal-pct").split())
    demo_f_pct = "".join(page.inner_text("#followerCard .reveal-pct").split())
    check(
        "데모 발표 페이지: 둘 다 공개 → 스윙보리 · 피쉬테일 실명 + 전체 대비 % (스윙보리 8/15 53.3% · 피쉬테일 3/15 20%)",
        page.locator("#leaderCard .reveal-name").all_inner_texts() == ["스윙보리"]
        and page.locator("#followerCard .reveal-name").all_inner_texts() == ["피쉬테일"]
        and demo_l_pct == "53.3%"
        and demo_f_pct == "20%",
        (demo_l_pct, demo_f_pct),
    )
    check(
        "데모 발표 페이지: 공개 상태에 득표 수(\\d+표) 미노출",
        re.search(r"\d+\s*표", page.inner_text("#revealStage")) is None and re.search(r"\d+\s*표", page.inner_html("#revealStage")) is None,
        page.inner_text("#revealStage"),
    )
    ctx.close()

    # 데모: 로그인 전에는 잠금 화면 (새 브라우저)
    ctx_d2, page_d2, errors_d2 = new_page(browser, 390, 844, 2)
    page_d2.goto(DEMO_BASE + "/reveal.html", wait_until="networkidle")
    page_d2.wait_for_selector("#lockScreen:not([hidden])", timeout=6000)
    check(
        "데모 발표 페이지: 로그인 전 잠금 화면 + 아무 비밀번호 안내",
        page_d2.locator("#lockDemoHint").is_visible() and "아무 비밀번호나" in page_d2.inner_text("#lockDemoHint") and page_d2.locator("#revealStage").is_hidden(),
    )
    page_d2.fill("#lockPassword", "demo")
    page_d2.click("#lockBtn")
    page_d2.wait_for_selector("#revealStage:not([hidden])", timeout=6000)
    check(
        "데모 발표 페이지: 아무 비밀번호나 통과 → 베일 상태 무대",
        page_d2.locator("#revealStage").is_visible() and page_d2.get_attribute("#leaderCard", "data-state") == "veiled" and "스윙보리" not in page_d2.content(),
    )
    check("데모 발표 페이지 콘솔 오류 없음", len(errors_d2) == 0, errors_d2)
    ctx_d2.close()


def make_og_image(browser):
    print("\n=== [C] OG 공유 이미지 (1200×630) 생성 ===")
    try:
        ctx = browser.new_context(viewport={"width": 1200, "height": 630}, device_scale_factor=1, locale="ko-KR")
        page = ctx.new_page()
        page.goto(DEMO_BASE + "/index.html", wait_until="networkidle")
        page.set_content(
            """<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8">
<link rel="stylesheet" href="style.css">
<style>
  html, body { width:1200px; height:630px; overflow:hidden; margin:0; }
  body { min-height:0; }
  .bg-deco { position:absolute; }
  .og { position:relative; z-index:1; width:1200px; height:630px; display:flex; flex-direction:column; align-items:center; justify-content:center; text-align:center; gap:2px; padding:34px 70px; }
  .og::after { content:''; position:absolute; inset:20px; border:1px solid rgba(230,189,99,.38); border-radius:26px; pointer-events:none; }
  .og-logo { height: 92px; width:auto; margin-bottom: 2px; filter: drop-shadow(0 4px 20px rgba(230,189,99,.35)); }
  .og-script { font-family: var(--script); font-size: 104px; line-height: 1.02; padding: 0 .08em .06em; background: linear-gradient(180deg, #fff7e2 0%, #f2d78a 42%, #c9963c 100%); -webkit-background-clip:text; background-clip:text; color:transparent; }
  .og-sub { font-size: 31px; color: var(--ink-soft); font-weight: 650; margin-top: 4px; }
  .og-chips { display:flex; gap:14px; margin-top: 22px; }
  .og-chip { padding: 10px 24px; border-radius:999px; border:1px solid rgba(230,189,99,.48); background: rgba(230,189,99,.1); color:#fbe8b8; font-size: 20px; font-weight: 700; }
  .og-chip.rose { border-color: rgba(216,91,123,.55); background: rgba(216,91,123,.14); color:#ffc6d4; }
  .og-foot { margin-top: 24px; letter-spacing: .16em; font-size: 16px; font-weight: 600; color: var(--gold); }
</style></head>
<body class="page-vote"><div class="bg-deco"></div>
  <div class="og">
    <img class="og-logo" src="assets/swing-friends-logo.png" alt="SWING FRIENDS">
    <p class="og-script">Goodbye 2026, Hello 2027</p>
    <p class="og-sub">스프 어워드 · 최애 리더 · 팔뤄 투표</p>
    <div class="og-chips">
      <span class="og-chip">👑 최애 리더</span>
      <span class="og-chip rose">🌹 최애 팔뤄</span>
      <span class="og-chip">💌 한 마디</span>
    </div>
    <p class="og-foot">2026. 12. 31. (목) · 새해 카운트다운 이후 발표 · SWING TIME BAR</p>
  </div>
</body></html>""",
            wait_until="networkidle",
        )
        page.evaluate("document.fonts.ready")
        page.wait_for_timeout(500)
        out = os.path.join(ROOT, "assets", "og-awards.png")
        page.screenshot(path=out, clip={"x": 0, "y": 0, "width": 1200, "height": 630})
        ok = os.path.isfile(out) and os.path.getsize(out) > 10000
        check("OG 이미지 생성 assets/og-awards.png", ok, os.path.getsize(out) if os.path.isfile(out) else 0)
        ctx.close()
    except Exception as exc:
        check("OG 이미지 생성 assets/og-awards.png", False, str(exc))


if __name__ == "__main__":
    main()
