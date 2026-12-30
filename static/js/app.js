/**
 * 결(GYEOL) - 편집 화면 스크립트
 * 왼쪽 슬라이드 목록 · 가운데 미리보기/조작/대본 · 오른쪽 테마 갤러리 · 하단 AI 생성
 */
document.addEventListener("DOMContentLoaded", () => {
  const $ = (id) => document.getElementById(id);

  const state = {
    project: null,
    themes: [],
    fonts: [],
    slides: [],
    idx: 0,
    presetId: "pitch-deck",
    styleFilter: "all",
    favorites: [],
    favFilter: false,
    tone: "all",
    search: "",
    opts: {},
  };

  const frame = $("preview-frame");
  const deck = () => { try { return frame.contentWindow.__deck || null; } catch (e) { return null; } };

  // ───────────────── 공통 ─────────────────
  let toastTimer;
  function toast(msg, isErr, action) {
    const t = $("toast");
    t.textContent = msg;
    if (action) {
      const b = document.createElement("button");
      b.textContent = action.label;
      b.onclick = action.run;
      t.appendChild(b);
    }
    t.classList.toggle("err", !!isErr);
    t.classList.add("on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("on"), isErr ? 6000 : action ? 8000 : 3000);
  }
  // 편집 상태 (아래 '바로 편집'에서 씀). 서버에 무언가 보내기 전에 고치던 내용을 먼저 저장해 순서가 꼬이지 않게 한다.
  let editing = null, saveTimer = null, saveChain = Promise.resolve();
  async function api(path, body, noWait) {
    if (!noWait && body !== undefined) { if (editing) flushEdit(); await saveChain; }
    const opt = body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
    const res = await fetch(path, opt);
    const data = await res.json();
    if (res.status === 403 && data && data.license_required) {
      showLicense(data, true);   // 호출한 곳은 ok:false + message 로 안내만 띄움
    }
    return data;
  }

  // ───────────────── 첫 실행 안내 ─────────────────
  const WELCOME_EXAMPLES = [
    ["📊 업무 보고", "business-proposal", "2026년 우리 팀 하반기 성과와 내년 계획 보고"],
    ["🎓 교육 자료", "tech-sharing", "직장인을 위한 생성형 AI 활용법 입문 교육"],
    ["🚀 제안서", "pitch-deck", "소상공인을 위한 예약 관리 앱 서비스 제안"],
  ];
  let welcomeChecked = false;
  function renderWelcomeExamples() {
  $("welcome-examples").innerHTML = WELCOME_EXAMPLES.map((x, i) =>
    `<button class="btn" data-ex="${i}" style="text-align:left;padding:10px 12px"><b>${esc(x[0])}</b> &nbsp;${esc(x[2])}</button>`).join("");
  $("welcome-examples").querySelectorAll("[data-ex]").forEach((b) => b.onclick = () => {
    const x = WELCOME_EXAMPLES[+b.dataset.ex];
    $("welcome-modal").classList.remove("open");
    state.presetId = x[1];
    $("prompt-input").value = x[2];
    generate();
  });
  }
  function closeWelcome() {
    $("welcome-modal").classList.remove("open");
    api("/api/config", { welcome_done: true });
  }
  async function maybeWelcome() {
    if (welcomeChecked) return;
    if (!lic || (!lic.usable && !lic.dev_bypass)) return;   // 라이선스를 넣은 뒤에 다시 호출됨
    welcomeChecked = true;
    const c = (await api("/api/config")).config || {};
    if (c.welcome_done || c.gemini_api_key || c.provider !== "gemini") return;
    renderWelcomeExamples();
    $("welcome-modal").classList.add("open");
  }
  function welcomeMsg(text, ok) {
    const m = $("welcome-msg");
    m.textContent = text; m.style.color = ok ? "#16a34a" : "#dc2626";
  }
  $("welcome-open").onclick = () => api("/api/open_key_page", {});
  $("welcome-skip").onclick = closeWelcome;
  $("welcome-test").onclick = async () => {
    const key = $("welcome-key").value.trim();
    if (!key) { welcomeMsg("키를 붙여 넣어 주세요."); $("welcome-key").focus(); return; }
    const b = $("welcome-test");
    b.disabled = true; welcomeMsg("확인하는 중…", true);
    try {
      const r = await api("/api/test_key", { key });
      if (!r.ok) { welcomeMsg(r.message); return; }
      await api("/api/config", { gemini_api_key: key, provider: "gemini", welcome_done: true });
      $("welcome-step1").style.display = "none";
      $("welcome-step2").style.display = "";
    } catch (e) { welcomeMsg("연결을 확인하지 못했습니다. 다시 시도해 주세요."); }
    finally { b.disabled = false; }
  };
  $("welcome-key").addEventListener("keydown", (e) => { if (e.key === "Enter") $("welcome-test").click(); });
  $("welcome-src").onclick = () => { $("welcome-modal").classList.remove("open"); $("src-file").click(); };
  $("welcome-own").onclick = () => { $("welcome-modal").classList.remove("open"); $("prompt-input").focus(); };

  // ───────────────── 종료 확인 (X 버튼) ─────────────────
  // 작업이 없으면 "종료할까요?", 작업 중이면 진행 내용을 보여 주고 '끝나면 자동 종료'를 고를 수 있다
  let autoQuitTimer = 0;
  function renderAutoQuit(on, items) {
    const bar = $("autoquit-bar");
    bar.style.display = on ? "flex" : "none";
    if (on) $("autoquit-text").textContent = items && items.length ? `작업이 끝나면 자동으로 종료합니다 — ${items.join(" · ")}` : "작업이 끝나 곧 종료합니다";
    clearTimeout(autoQuitTimer);
    if (on) autoQuitTimer = setTimeout(pollAutoQuit, 2000);
  }
  async function pollAutoQuit() {
    try { const r = await api("/api/busy"); if (r) renderAutoQuit(!!r.auto_quit, r.items); } catch (e) { autoQuitTimer = setTimeout(pollAutoQuit, 3000); }
  }
  window.openCloseDialog = async () => {
    let st = { busy: false, items: [], auto_quit: false };
    try { st = (await api("/api/busy")) || st; } catch (e) {}
    const busy = !!st.busy;
    $("close-title").textContent = busy ? "작업이 진행 중입니다" : "결을 종료할까요?";
    $("close-text").textContent = st.auto_quit ? "이미 '작업이 끝나면 자동 종료'로 예약되어 있습니다."
      : busy ? `${(st.items || []).join(" · ") || "작업"}입니다. 끝날 때까지 기다렸다가 자동으로 종료할 수 있습니다.`
      : "만들던 내용은 저장되어 있습니다.";
    $("close-idle").style.display = busy && !st.auto_quit ? "" : "none";
    $("close-tray").style.display = busy ? "" : "none";
    $("close-now").textContent = busy ? "바로 종료 (진행 중인 작업 중단)" : "종료";
    $("close-now").style.color = busy ? "#dc2626" : "";
    $("close-remember-row").style.display = busy ? "none" : "flex";
    $("close-remember").checked = false;
    $("close-modal").classList.add("open");
  };
  $("close-cancel").onclick = () => $("close-modal").classList.remove("open");
  $("close-now").onclick = () => api("/api/app/close", { mode: "quit", remember: $("close-remember").checked });
  $("close-idle").onclick = async () => {
    $("close-modal").classList.remove("open");
    const r = await api("/api/app/close", { mode: "when_idle" });
    if (r && r.ok) { renderAutoQuit(true, []); pollAutoQuit(); toast("작업이 끝나면 자동으로 종료합니다. 창은 그대로 두셔도 됩니다."); }
  };
  $("autoquit-cancel").onclick = async () => { await api("/api/app/close", { mode: "cancel_auto" }); renderAutoQuit(false); toast("자동 종료를 취소했습니다."); };
  $("close-tray").onclick = async () => {
    $("close-modal").classList.remove("open");
    const r = await api("/api/app/close", { mode: "tray" });
    if (r.ok === false) toast(r.message || "트레이로 내리지 못했습니다.", true);
  };

  // ───────────────── 업데이트 ─────────────────
  let updateHidden = "";
  function renderUpdate(s) {
    const bar = $("update-bar"), title = $("update-title"), text = $("update-text");
    const go = $("update-go"), later = $("update-later");
    $("app-version").textContent = `버전 ${s.current}`;
    const show = (t, d, canGo, canLater) => {
      title.textContent = t; text.textContent = d; text.title = d;
      go.style.display = canGo ? "" : "none"; later.style.display = canLater ? "" : "none";
      bar.style.display = "flex";
    };
    const ju = s.just_updated;
    if (ju) {
      show(ju.ok ? `✅ v${ju.to}으로 업데이트되었습니다` : "⚠️ 업데이트가 완료되지 않았습니다", (ju.notes || "").replace(/\n+/g, " · "), false, true);
      later.textContent = "확인";
      later.onclick = async () => { renderUpdate(await api("/api/update/ack", {})); later.textContent = "나중에"; };
    } else if (s.state === "error") {
      show("⚠️ 업데이트 실패", s.error, true, true);
    } else if (s.state === "downloading") {
      show("업데이트 받는 중", `${s.progress}% (${s.downloaded_mb}/${s.total_mb}MB)`, false, false);
    } else if (s.state === "verifying" || s.state === "installing") {
      show("업데이트 적용 중", "프로그램이 잠시 닫혔다가 자동으로 다시 시작됩니다.", false, false);
      if (s.state === "installing") setTimeout(() => window.close(), 2500);   // 브라우저 창으로 연 경우에도 닫힌다
    } else if (s.available && s.can_install && updateHidden !== s.latest) {
      show(`새 버전 v${s.latest}`, (s.notes || "").replace(/\n+/g, " · "), true, true);
      later.onclick = () => { updateHidden = s.latest; $("update-bar").style.display = "none"; };
    } else if (s.available && !s.can_install && updateHidden !== s.latest) {
      // 소스로 직접 실행 중이면 자동 설치는 못 하지만, 새 버전이 나온 것은 알려 준다
      show(`새 버전 v${s.latest} 배포됨`, "소스로 실행 중이라 자동 설치는 하지 않습니다. 프로그램을 다시 실행하면 폴더의 최신 코드가 적용됩니다.", false, true);
      later.onclick = () => { updateHidden = s.latest; $("update-bar").style.display = "none"; };
    } else {
      bar.style.display = "none";
    }
    return s;
  }
  async function pollUpdate(fresh) {
    try {
      const s = renderUpdate(await api("/api/update/status" + (fresh === true ? "?fresh=1" : "")));
      setTimeout(pollUpdate, ["downloading", "verifying", "installing"].includes(s.state) ? 1000 : 30000);
    } catch (e) { setTimeout(pollUpdate, 30000); }
  }
  // 창을 다시 보거나 앞으로 가져오면 바로 새 버전을 확인한다 (기다리지 않고 알림)
  let focusPoll = 0;
  const focusCheck = () => { if (document.visibilityState === "hidden" || Date.now() - focusPoll < 15000) return; focusPoll = Date.now(); api("/api/update/status?fresh=1").then(renderUpdate).catch(() => {}); };
  window.addEventListener("focus", focusCheck);
  document.addEventListener("visibilitychange", focusCheck);
  $("update-go").onclick = async () => {
    if (!confirm("업데이트를 받으면 프로그램이 잠시 닫혔다가 자동으로 다시 시작됩니다.\n만들던 내용은 저장되어 있습니다. 진행할까요?")) return;
    const r = await api("/api/update/install", {});
    if (r.ok === false) { alert(r.message); return; }
    renderUpdate(r);
    setTimeout(pollUpdate, 800);
  };
  setTimeout(pollUpdate, 500);
  setTimeout(pollAutoQuit, 1200);   // 새로고침해도 '자동 종료 예약' 표시를 이어 보여 준다

  // ───────────────── 라이선스 ─────────────────
  let lic = null;
  function fmtDate(ts) { const d = new Date(ts * 1000); return `${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()}`; }
  function renderLicense(st) {
    lic = st || {};
    const L = lic.license || {};
    const chip = $("lic-chip");
    if (lic.dev_bypass && !lic.has_key) chip.textContent = "개발 실행";
    else if (!lic.usable) chip.textContent = "키 입력 필요";
    else {
      const tk = L.unlimited ? "무제한" : `${Number(L.tokens_left || 0).toLocaleString()} 토큰`;
      chip.textContent = L.expires_at ? `${tk} · ${lic.days_left}일` : tk;
    }
    $("btn-license").classList.toggle("on", !lic.usable && !lic.dev_bypass);
    let html;
    if (lic.usable && lic.has_key) {
      html = `<b style="color:#16a34a">✓ 사용 중</b> · 키 ${esc(lic.key_hint)}<br>` +
        (L.expires_at ? `사용 기한: <b>${fmtDate(L.expires_at)}</b>까지 (남은 ${lic.days_left}일)` : `사용 기한: <b>무기한</b>`);
    } else if (lic.has_key && L.expired) {
      html = `<b style="color:#dc2626">사용 기간이 끝났습니다.</b><br>연장하시려면 구매처로 문의해 주세요. 새 키를 받으셨다면 아래에 넣어 주세요.`;
    } else if (lic.has_key && L.status === "revoked") {
      html = `<b style="color:#dc2626">사용이 중지된 라이선스입니다.</b><br>구매처로 문의해 주세요.`;
    } else if (lic.has_key) {
      html = `<b>라이선스를 확인하지 못했습니다.</b><br>인터넷 연결을 확인한 뒤 다시 확인을 눌러 주세요.`;
    } else {
      html = `결(GYEOL)을 사용하려면 <b>라이선스 키</b>가 필요합니다.<br>키를 넣기 전에도 화면은 둘러보실 수 있지만, 만들기·편집·내보내기는 키 확인 후에 됩니다.`;
    }
    if (lic.error && !(lic.usable && lic.has_key)) html += `<div style="margin-top:6px;color:#b45309">${esc(lic.error)}</div>`;
    $("lic-status").innerHTML = html;
    $("btn-lic-logout").style.display = lic.has_key ? "" : "none";
    $("btn-lic-activate").textContent = lic.has_key && !lic.usable ? "다시 확인" : "확인";
    $("lic-input-wrap").querySelector("label").textContent = lic.usable && lic.has_key ? "다른 키로 바꾸기 (선택)" : "라이선스 키 (16자리)";
  }
  // 라이선스가 없으면 입력 창을 닫을 수 없고 뒤 화면도 보이지 않게 가린다
  function lockScreen() {
    const locked = !(lic && (lic.usable || lic.dev_bypass));
    const m = $("license-modal");
    m.style.background = locked ? "#14112a" : "";
    $("btn-close-license").style.display = locked ? "none" : "";
    if (locked) m.classList.add("open");
    return locked;
  }
  function showLicense(st, blocked) {
    if (st) renderLicense(st);
    lockScreen();
    $("lic-msg").style.display = "none";
    if (blocked) { $("lic-msg").textContent = "라이선스 키를 확인한 뒤에 사용할 수 있습니다."; $("lic-msg").style.display = ""; }
    $("license-modal").classList.add("open");
    setTimeout(() => $("lic-key").focus(), 50);
  }
  async function loadLicense() {
    try { renderLicense(await (await fetch("/api/license")).json()); } catch (e) { /* 다음 확인 때 다시 */ }
    return lic;
  }
  const esc = (s) => String(s || "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  // ───────────────── 슬라이드 파싱 / 목록 ─────────────────
  function parseSlides(html) {
    const doc = new DOMParser().parseFromString(`<div>${html || ""}</div>`, "text/html");
    return Array.from(doc.querySelectorAll("section.slide, .slide")).map((s, i) => {
      const note = s.querySelector("aside.notes, .notes, .speaker-notes");
      const h = s.querySelector("h1, h2, h3");
      return {
        title: s.getAttribute("data-title") || (h ? h.textContent.trim() : `슬라이드 ${i + 1}`),
        notes: note ? note.innerHTML.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").trim() : "",
      };
    });
  }

  let dragFrom = -1;
  function renderSlideList() {
    const list = $("slide-list");
    const stamp = Date.now();
    list.innerHTML = "";
    state.slides.forEach((s, i) => {
      const item = document.createElement("div");
      item.className = "thumb-item" + (i === state.idx ? " active" : "");
      item.innerHTML = `<div class="thumb-num">${i + 1}</div>
        <div class="thumb-box"><iframe tabindex="-1" data-src="/preview?preview=${i + 1}&thumb=1&t=${stamp}"></iframe>
        <div class="thumb-cap">${esc(s.title)}</div>
        <div class="thumb-acts">
          <button data-a="up" title="위로">↑</button><button data-a="down" title="아래로">↓</button>
          <button data-a="dup" title="복제">⧉</button><button data-a="del" class="del" title="삭제">✕</button>
        </div></div>`;
      item.addEventListener("click", (e) => {
        const b = e.target.closest("[data-a]");
        if (!b) { goTo(i); return; }
        e.stopPropagation();
        const a = b.dataset.a;
        if (a === "up" && i > 0) slideOp("move", { idx: i, to: i - 1 });
        else if (a === "down" && i < state.slides.length - 1) slideOp("move", { idx: i, to: i + 1 });
        else if (a === "dup") slideOp("duplicate", { idx: i });
        else if (a === "del") slideOp("delete", { idx: i }, `${i + 1}번 슬라이드를 삭제했습니다.`);
      });
      item.draggable = true;
      item.addEventListener("dragstart", (e) => { dragFrom = i; item.classList.add("drag"); e.dataTransfer.effectAllowed = "move"; });
      item.addEventListener("dragend", () => { dragFrom = -1; document.querySelectorAll(".thumb-item").forEach((x) => x.classList.remove("drag", "drop-before", "drop-after")); });
      item.addEventListener("dragover", (e) => {
        if (dragFrom < 0) return;
        e.preventDefault();
        const r = item.getBoundingClientRect(), after = e.clientY > r.top + r.height / 2;
        document.querySelectorAll(".thumb-item").forEach((x) => x.classList.remove("drop-before", "drop-after"));
        item.classList.add(after ? "drop-after" : "drop-before");
      });
      item.addEventListener("drop", (e) => {
        e.preventDefault();
        if (dragFrom < 0) return;
        const r = item.getBoundingClientRect(), after = e.clientY > r.top + r.height / 2;
        let to = i + (after ? 1 : 0);
        if (dragFrom < to) to -= 1;
        const from = dragFrom;
        dragFrom = -1;
        if (to !== from) slideOp("move", { idx: from, to });
      });
      list.appendChild(item);
    });
    $("slide-total").textContent = `${state.slides.length}장`;
    requestAnimationFrame(scaleSlideThumbs);
    // 썸네일은 같은 화면 스레드를 함께 쓰므로 한꺼번에 띄우면 본 화면까지 느려진다.
    // 지금 보는 슬라이드 가까운 것부터 2개씩 차례로 불러온다.
    const frames = [...list.querySelectorAll("iframe[data-src]")];
    const order = frames.map((f, i) => [Math.abs(i - state.idx), f]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
    frameQueue.reset("slides", order);
  }

  // iframe 미리보기를 정해진 개수씩 차례로 불러오는 대기열 (슬라이드 목록·테마 창 공용)
  const frameQueue = (() => {
    const lanes = {};
    function pump(name) {
      const ln = lanes[name];
      while (ln.active < ln.limit && ln.items.length) {
        const f = ln.items.shift();
        if (!f.isConnected || !f.dataset.src) continue;
        ln.active++;
        let done = false;
        const fin = () => { if (done) return; done = true; ln.active--; pump(name); };
        f.addEventListener("load", fin, { once: true });
        f.addEventListener("error", fin, { once: true });
        setTimeout(fin, 4000);   // 멈춘 미리보기가 줄 전체를 막지 않게
        f.src = f.dataset.src;
        delete f.dataset.src;
      }
    }
    return {
      reset(name, items, limit = 2) { lanes[name] = { items: items.slice(), active: 0, limit }; pump(name); },
      add(name, f, limit = 3) { if (!lanes[name]) lanes[name] = { items: [], active: 0, limit }; lanes[name].items.push(f); pump(name); },
    };
  })();
  function scaleSlideThumbs() {
    document.querySelectorAll(".thumb-box").forEach((box) => {
      const f = box.querySelector("iframe");
      if (f) f.style.transform = `scale(${box.clientWidth / 1280})`;
    });
  }
  window.addEventListener("resize", () => { scaleSlideThumbs(); scaleThemeThumbs(); });

  function markActive() {
    document.querySelectorAll(".thumb-item").forEach((el, i) => el.classList.toggle("active", i === state.idx));
    const active = document.querySelectorAll(".thumb-item")[state.idx];
    if (active) active.scrollIntoView({ block: "nearest", behavior: "smooth" });
    $("slide-count").textContent = `${state.slides.length ? state.idx + 1 : 0} / ${state.slides.length}`;
    const s = state.slides[state.idx];
    $("notes-title").textContent = s ? `발표자 대본 · ${state.idx + 1}. ${s.title}` : "발표자 대본";
    $("notes-text").textContent = s && s.notes ? s.notes : "";
    if ($("ai-pop").classList.contains("open")) updateAiTarget();
  }

  // 미리보기 iframe이 슬라이드를 넘기면 알려줌
  window.addEventListener("message", (e) => {
    if (e.data && e.data.type === "deck-go" && e.source === frame.contentWindow) {
      if (editing && editing.idx !== e.data.idx) finishEdit();
      state.idx = e.data.idx;
      markActive();
      autoEdit();
    }
  });

  function goTo(i) {
    if (editing && editing.idx !== i) finishEdit();
    i = Math.max(0, Math.min(state.slides.length - 1, i));
    state.idx = i;
    const d = deck();
    if (d) d.go(i);
    markActive();
    autoEdit();
    if ($("ai-pop").classList.contains("open") && typeof updateAiTarget === "function") updateAiTarget();   // 열려 있는 AI 창이 이 슬라이드의 대화를 보이게
  }

  function reloadPreview(keepIdx = true) {
    if (editing) finishEdit();
    const n = keepIdx ? state.idx + 1 : 1;
    if (!keepIdx) state.idx = 0;
    frame.src = `/preview?t=${Date.now()}#/${n}`;
  }

  function applyProject(p, keepIdx = false) {
    $("find-result").textContent = "";
    if (editing) stopEditUi();
    state.project = p;
    $("project-title").value = p.title || "";
    state.slides = parseSlides(p.slides_html);
    if (!keepIdx || state.idx >= state.slides.length) state.idx = 0;
    $("font-select").value = p.font || "theme";
    reloadPreview(true);
    renderSlideList();
    markActive();
    markActiveTheme();
    renderInspector();
  }

  // ───────────────── 조작 버튼 ─────────────────
  $("btn-prev").onclick = () => goTo(state.idx - 1);
  $("btn-next").onclick = () => goTo(state.idx + 1);
  $("btn-notes").onclick = () => {
    const open = $("notes-pane").classList.toggle("open");
    $("btn-notes").classList.toggle("on", open);
  };
  $("btn-overview").onclick = () => { const d = deck(); if (d) d.toggleOverview(); frame.focus(); };
  $("btn-fullscreen").onclick = () => fullscreenStage();
  $("btn-present").onclick = () => { goTo(0); fullscreenStage(); };
  $("btn-presenter").onclick = () => {
    const d = deck();
    if (!d) return;
    const w = window.open("", "gyeol-presenter", "width=1280,height=820,menubar=no,toolbar=no");
    if (!w) { toast("발표자 창을 열 수 없습니다. 팝업 차단을 해제해 주세요.", true); return; }
    d.openPresenter(w);
  };
  function fullscreenStage() {
    const el = document.querySelector(".slide-stage");
    const req = el.requestFullscreen || el.webkitRequestFullscreen;
    if (req) req.call(el).then(() => frame.focus()).catch(() => { const d = deck(); if (d) d.fullscreen(); });
  }

  document.addEventListener("keydown", (e) => {
    if (panelShortcut(e)) { e.stopPropagation(); return; }
    const tag = (document.activeElement && document.activeElement.tagName) || "";
    const inField = /INPUT|TEXTAREA|SELECT/.test(tag) || (document.activeElement && document.activeElement.isContentEditable);
    if (!inField && (e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key === "z" || e.key === "Z")) { e.preventDefault(); undo(); return; }
    if (e.key === "Escape") { $("ai-pop").classList.remove("open"); $("media-modal").classList.remove("open"); }
    // 편집 중 선택한 그림·도형: 키보드 초점이 바깥 화면에 있어도 삭제·이동되게
    if (editing && editing.sel && !inField) {
      if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); objAction("del"); return; }
      if (e.key === "Escape") { editing.select(null); return; }
      if (e.key.startsWith("Arrow") && editing.sel.classList.contains("g-obj")) { e.preventDefault(); nudge(editing.sel, e.key, e.shiftKey ? 10 : 1); return; }
    }
    // 패널 버튼을 누른 뒤(초점이 바깥 화면)에도 Esc로 글자 선택을 풀 수 있게
    if (editing && editing.text && !inField && e.key === "Escape") { try { editing.text.blur(); } catch (err) {} editing.pickText(null); return; }
    if (inField || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "ArrowRight" || e.key === "PageDown") { goTo(state.idx + 1); e.preventDefault(); }
    else if (e.key === "ArrowLeft" || e.key === "PageUp") { goTo(state.idx - 1); e.preventDefault(); }
    else if (e.key === "Home") goTo(0);
    else if (e.key === "End") goTo(state.slides.length - 1);
    else if (e.key === "o" || e.key === "O") $("btn-overview").click();
    else if (e.key === "s" || e.key === "S") $("btn-presenter").click();
    else if (e.key === "f" || e.key === "F") fullscreenStage();
  });

  // 제목 수정
  $("project-title").addEventListener("change", () => updateStyle({ title: $("project-title").value.trim() }));

  // ───────────────── 분위기 ↔ 테마 연결 ─────────────────
  // 분위기를 고르면 어울리는 스타일의 테마를 추천한다. 분위기가 '자동'이면 고른 테마의 스타일을 따라간다(생성할 때 서버가 정함)
  function moodOfStyle(style) {
    for (const [m, sts] of Object.entries(state.moodStyles || {})) if (sts.includes(style)) return m;
    return "";
  }
  function suggestThemeForMood() {
    const m = state.opts.mood;
    if (!m || m === "auto") return;
    const styles = (state.moodStyles || {})[m] || [];
    const cur = state.themes.find((t) => t.id === (state.project && state.project.theme));
    if (!styles.length || (cur && styles.includes(cur.style))) return;   // 이미 어울리는 테마
    const pool = state.themes.filter((t) => styles.includes(t.style));
    const pick = pool.find((t) => !cur || !!t.dark === !!cur.dark) || pool[0];   // 지금 테마와 밝기가 같은 것을 우선
    if (!pick) return;
    toast(`'${MOOD_LABEL[m]}' 분위기에는 ${pick.name}(${pick.style_label}) 같은 테마가 어울립니다.`, false,
      { label: "이 테마로 바꾸기", run: () => updateStyle({ theme: pick.id }) });
  }

  // ───────────────── 테마 갤러리 ─────────────────
  function renderStyleChips() {
    const styles = [];
    state.themes.forEach((t) => { if (!styles.find((s) => s.id === t.style)) styles.push({ id: t.style, label: t.style_label, desc: t.style_desc }); });
    const box = $("style-chips");
    box.innerHTML = "";
    const favoriteChip = { id: "favorites", label: `★ 즐겨찾기 ${state.favorites.length}` };
    [favoriteChip, { id: "all", label: `전체 ${state.themes.length}`, desc: "" }, ...styles].forEach((s) => {
      const c = document.createElement("button");
      c.type = "button";
      const active = (state.favFilter ? favoriteChip.id : state.styleFilter) === s.id;
      c.className = "chip" + (active ? " on" : "");
      c.setAttribute("aria-pressed", String(active));
      c.textContent = s.label;
      c.onclick = () => {
        state.favFilter = s === favoriteChip && !state.favFilter;
        state.styleFilter = s === favoriteChip ? "all" : s.id;
        const mm = moodOfStyle(s.id);
        $("style-desc").textContent = s.desc ? `${s.label} — ${s.desc}${mm ? ` · 어울리는 분위기: ${MOOD_LABEL[mm]}` : ""}` : "";
        renderStyleChips();
        renderThemeGrid();
      };
      box.appendChild(c);
    });
  }

  const thumbObserver = new IntersectionObserver((entries) => {
    entries.forEach((en) => {
      if (!en.isIntersecting) return;
      const box = en.target;
      if (!box.querySelector("iframe")) {
        const f = document.createElement("iframe");
        f.tabIndex = -1;
        f.dataset.src = `/theme_preview?theme=${encodeURIComponent(box.dataset.theme)}&font=${encodeURIComponent($("font-select").value || "theme")}`;
        f.style.transform = `scale(${box.clientWidth / 1280})`;
        f.onload = () => { box.querySelector(".sw") && box.querySelector(".sw").remove(); };
        box.appendChild(f);
        frameQueue.add("themes", f, 3);
      }
      thumbObserver.unobserve(box);
    });
  }, { root: null, rootMargin: "200px" });

  function scaleThemeThumbs() {
    document.querySelectorAll(".t-thumb iframe").forEach((f) => { f.style.transform = `scale(${f.parentElement.clientWidth / 1280})`; });
  }

  function filteredThemes() {
    const q = (state.search || "").trim().toLowerCase();
    return state.themes.filter((t) =>
      (state.favFilter ? state.favorites.includes(t.id) : state.styleFilter === "all" || t.style === state.styleFilter) &&
      (state.tone === "all" || (state.tone === "dark") === !!t.dark) &&
      (!q || `${t.name || ""} ${t.style_label || ""} ${t.category || ""}`.toLowerCase().includes(q)));
  }

  let favoriteQueue = Promise.resolve();
  async function toggleFavorite(theme) {
    try {
      const result = await api("/api/theme_favorite", { theme: theme.id });
      if (!result.ok) return toast(result.message, true);
      state.favorites = result.favorites;
      renderStyleChips();
      renderThemeGrid();
      toast(state.favorites.includes(theme.id)
        ? `즐겨찾기에 추가했습니다: ${theme.name}`
        : `즐겨찾기에서 뺐습니다: ${theme.name}`);
    } catch {
      toast("즐겨찾기를 저장하지 못했습니다.", true);
    }
  }

  function renderThemeGrid() {
    const grid = $("theme-grid");
    const list = filteredThemes();
    thumbObserver.disconnect();
    const empty = state.favFilter && !state.favorites.length
      ? "즐겨찾기한 테마가 없습니다. 카드의 별을 눌러 모아 보세요."
      : "조건에 맞는 테마가 없습니다.";
    grid.innerHTML = list.length ? "" : `<div class="empty">${empty}</div>`;
    list.forEach((t) => {
      const card = document.createElement("div");
      card.className = "t-card";
      card.dataset.theme = t.id;
      card.innerHTML = `<div class="t-thumb" data-theme="${esc(t.id)}" style="--tb:${esc(t.bg)}">
          <div class="sw"><i style="background:${esc(t.accent)}"></i><i style="background:${esc(t.accent2)}"></i><i style="background:${esc(t.text)}"></i></div>
        </div>
        <div class="t-name">${esc(t.name)}</div><div class="t-style">${esc(t.style_label)}</div>`;
      const saved = state.favorites.includes(t.id);
      const star = document.createElement("button");
      star.type = "button";
      star.className = saved ? "t-star on" : "t-star";
      star.textContent = saved ? "★" : "☆";
      star.title = saved ? "즐겨찾기에서 빼기" : "즐겨찾기";
      star.setAttribute("aria-label", star.title);
      star.setAttribute("aria-pressed", String(saved));
      star.onclick = (event) => {
        event.stopPropagation();
        favoriteQueue = favoriteQueue.then(() => toggleFavorite(t));
      };
      card.appendChild(star);
      card.onclick = () => updateStyle({ theme: t.id });
      grid.appendChild(card);
      thumbObserver.observe(card.querySelector(".t-thumb"));
    });
    $("theme-total").textContent = `${list.length}종`;
    markActiveTheme();
  }

  function markActiveTheme() {
    const cur = state.project && state.project.theme;
    document.querySelectorAll(".t-card").forEach((c) => c.classList.toggle("active", c.dataset.theme === cur));
  }

  $("theme-search").addEventListener("input", (e) => { state.search = e.target.value; renderThemeGrid(); });
  document.querySelectorAll("#tone-seg button").forEach((b) => b.onclick = () => {
    state.tone = b.dataset.tone;
    document.querySelectorAll("#tone-seg button").forEach((x) => x.classList.toggle("on", x === b));
    renderThemeGrid();
  });
  $("font-select").addEventListener("change", () => { updateStyle({ font: $("font-select").value }); renderThemeGrid(); });

  function toggleThemes(force) {
    const open = $("theme-panel").classList.toggle("open", force);
    $("btn-themes").classList.toggle("on", open);
    if (open && !$("theme-grid").children.length) renderThemeGrid();
    setTimeout(() => { scaleSlideThumbs(); scaleThemeThumbs(); }, 300);
  }
  $("btn-themes").onclick = () => toggleThemes();
  $("btn-close-themes").onclick = () => toggleThemes(false);

  async function updateStyle(patch) {
    const res = await api("/api/update_style", patch);
    if (!res.ok && res.message) toast(res.message, true);
    if (res.ok) {
      applyProject(res.project, true);
      if (patch.theme) {
        const t = state.themes.find((x) => x.id === patch.theme);
        if (t) toast(`테마 적용: ${t.name} · ${t.style_label}`);
      }
    }
  }

  // ───────────────── AI 생성 ─────────────────
  document.querySelectorAll(".dock .chip").forEach((chip) => chip.onclick = () => {
    $("prompt-input").value = chip.dataset.prompt;
    state.presetId = chip.dataset.preset || "pitch-deck";
    autoGrow();
    $("prompt-input").focus();
  });
  const autoGrow = () => { const p = $("prompt-input"); p.style.height = "auto"; p.style.height = Math.min(p.scrollHeight, 90) + "px"; };
  $("prompt-input").addEventListener("input", autoGrow);
  $("prompt-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); generate(); }
  });
  $("btn-generate").onclick = generate;

  function setStep(id, cls) { const el = $(id); el.classList.remove("run", "done"); if (cls) el.classList.add(cls); }

  // ───────────────── 내 자료로 만들기 ─────────────────
  let sourceFiles = [];   // [{name, text, chars, truncated, images:[{url, desc, where, w, h}]}] 파일 자체는 저장하지 않음
  let sourceResearch = false;
  function renderSources() {
    const box = $("src-list");
    box.style.display = sourceFiles.length ? "flex" : "none";
    box.innerHTML = sourceFiles.map((f, i) => `<span class="chip" style="cursor:default">${f.photo_only ? "🖼" : "📄"} ${esc(f.name)}${f.chars ? ` · ${f.chars.toLocaleString()}자` : ""}${f.truncated ? " (앞부분만 사용)" : f.long ? " (길어서 핵심만 요약해 사용)" : ""}${f.ocr ? " · 스캔 글자 읽음" : ""}${(f.images || []).length ? ` · 사진 ${f.images.length}장` : ""}
      <a href="#" data-src-del="${i}" title="빼기" style="margin-left:4px;text-decoration:none">✕</a></span>`).join("") +
      (sourceFiles.length ? `<label style="display:inline-flex;gap:4px;align-items:center;margin-left:4px"><input type="checkbox" id="src-research"${sourceResearch ? " checked" : ""}> 최신 인터넷 조사도 함께 반영</label>` : "");
    box.querySelectorAll("[data-src-del]").forEach((a) => a.onclick = (e) => { e.preventDefault(); sourceFiles.splice(+a.dataset.srcDel, 1); renderSources(); });
    const c = $("src-research");
    if (c) c.onchange = () => { sourceResearch = c.checked; };
    $("prompt-input").placeholder = sourceFiles.length ? "자료로 어떤 발표를 만들까요? 비워 두면 핵심을 정리합니다 (예: 임원 보고용으로 요약)"
      : "어떤 발표 자료를 만들까요? 예) 2026년 대한민국 고용 동향 보고서";
  }
  async function addSources(files) {
    for (const f of files) {
      const isPic = /\.(png|jpe?g|webp)$/i.test(f.name);
      const nDocs = sourceFiles.filter((x) => !x.photo_only).length, nPics = sourceFiles.filter((x) => x.photo_only).length;
      if (!isPic && nDocs >= 5) { toast("문서는 5개까지 넣을 수 있습니다.", true); continue; }
      if (isPic && nPics >= 16) { toast("사진 파일은 16장까지 넣을 수 있습니다.", true); continue; }
      if (f.size > 20 * 1024 * 1024) { toast(`${f.name}: 20MB 이하 파일만 넣을 수 있습니다.`, true); continue; }
      const data = await new Promise((ok, no) => {
        const r = new FileReader();
        r.onload = () => ok(String(r.result).split(",")[1] || "");
        r.onerror = no;
        r.readAsDataURL(f);
      });
      $("btn-src").disabled = true;
      if (/\.(pdf|png|jpe?g|webp|pptx|docx|hwpx)$/i.test(f.name)) toast(`${f.name}: 글자와 사진을 읽는 중입니다. 스캔 문서나 사진이 많으면 최대 1분 걸립니다.`, false);
      try {
        const res = await api("/api/read_source", { name: f.name, data });
        if (!res.ok) toast(`${f.name}: ${res.message}`, true);
        else sourceFiles.push(res);
      } finally { $("btn-src").disabled = false; }
    }
    renderSources();
  }
  $("btn-src").onclick = () => $("src-file").click();
  $("src-file").onchange = async (e) => { await addSources([...e.target.files]); e.target.value = ""; };
  const dock = document.querySelector(".dock");
  dock.addEventListener("dragover", (e) => e.preventDefault());
  dock.addEventListener("drop", (e) => { e.preventDefault(); if (e.dataTransfer.files.length) addSources([...e.dataTransfer.files]); });

  // ───────────────── 가이드 맞춤 ─────────────────
  const guidePop = $("guide-pop");
  function guideText() { return $("guide-text").value.trim(); }
  function guideSync() {
    const n = guideText().length;
    $("btn-guide").classList.toggle("on", n > 0);
    $("btn-guide").textContent = n ? "📋 가이드 ✓" : "📋 가이드";
    $("guide-count").textContent = n ? `${n.toLocaleString()}자` + (n > 20000 ? " (앞 20,000자만 사용)" : "") : "";
  }
  $("btn-guide").onclick = (e) => { e.stopPropagation(); $("opts-pop").classList.remove("open"); guidePop.classList.toggle("open"); if (guidePop.classList.contains("open")) $("guide-text").focus(); };
  $("btn-guide-close").onclick = () => guidePop.classList.remove("open");
  $("guide-text").oninput = guideSync;
  $("btn-guide-clear").onclick = () => { $("guide-text").value = ""; guideSync(); };
  $("btn-guide-file").onclick = () => $("guide-file").click();
  $("guide-file").onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = "";
    if (!f) return;
    if (f.size > 20 * 1024 * 1024) { toast("20MB 이하 파일만 넣을 수 있습니다.", true); return; }
    const data = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] || ""); r.onerror = no; r.readAsDataURL(f); });
    $("btn-guide-file").disabled = true;
    try {
      const res = await api("/api/read_source", { name: f.name, data });
      if (!res.ok) { toast(`${f.name}: ${res.message}`, true); return; }
      const cur = guideText();
      $("guide-text").value = (cur ? cur + "\n\n" : "") + (res.text || "");
      guideSync();
      toast(`${f.name} 내용을 가이드에 넣었습니다.`);
    } catch (err) { toast("파일을 읽지 못했습니다.", true); }
    finally { $("btn-guide-file").disabled = false; }
  };
  document.addEventListener("click", (e) => {
    if (!guidePop.contains(e.target) && e.target !== $("btn-guide")) guidePop.classList.remove("open");
    if (!$("guide-res").contains(e.target)) $("guide-res").classList.remove("open");
  });
  function showGuideResult(res) {
    const box = $("guide-res");
    if (!res.guide_found) {
      box.innerHTML = `<b>📋 가이드</b><div style="margin-top:6px">가이드에서 발표 자료 요구 사항(장수·목차·키워드 등)을 찾지 못해, 가이드 내용을 참고 자료로 써서 만들었습니다.</div>`;
      box.classList.add("open"); return;
    }
    const cs = res.guide_checks || [];
    const icon = (ok) => ok === true ? "✅" : ok === false ? "⚠️" : "👀";
    const groups = [["count", "분량"], ["section", "구성 (가이드 순서)"], ["keyword", "키워드"], ["phrase", "그대로 넣을 문구"],
      ["forbidden", "금지어"], ["include", "꼭 넣을 자료 — 직접 확인"], ["other", "그 밖의 지침 — 직접 확인"]];
    const bad = cs.filter((c) => c.ok === false).length;
    let html = `<div style="display:flex;justify-content:space-between;align-items:center"><b>📋 가이드 반영 확인</b><button class="icon-btn" onclick="this.closest('.guide-res').classList.remove('open')">✕</button></div>`
      + `<div style="margin:4px 0 6px;color:${bad ? "#b45309" : "#15803d"}">${bad ? `⚠️ ${bad}개 항목이 덜 반영됐습니다. 해당 장에서 ✨ AI 수정으로 보완해 주세요.` : "✅ 확인할 수 있는 요구 사항은 모두 반영됐습니다."}</div>`;
    for (const [k, name] of groups) {
      const items = cs.filter((c) => c.kind === k);
      if (!items.length) continue;
      html += `<div class="gr-sec">${name}</div>` + items.map((c) => `<div class="gr-item"><span>${icon(c.ok)}</span><span>${esc(c.item.replace(/^[^:]+:\s*/, ""))}</span></div>`).join("");
    }
    box.innerHTML = html;
    box.classList.add("open");
  }

  async function generate() {
    const prompt = $("prompt-input").value.trim();
    const hasSrc = sourceFiles.length > 0;
    const guide = guideText();
    if (!prompt && !hasSrc && !guide) { toast("만들고 싶은 발표 주제를 입력하거나 내 자료·가이드를 넣어 주세요.", true); $("prompt-input").focus(); return; }
    guidePop.classList.remove("open");
    const research = hasSrc ? sourceResearch : !!state.opts.research;
    $("opts-pop").classList.remove("open");

    $("btn-generate").disabled = true;
    $("loading").classList.add("on");
    $("step-research").style.display = research ? "" : "none";
    setStep("step-research", research ? "run" : null);
    setStep("step-write", research ? null : "run");
    setStep("step-design", null);
    const t0 = Date.now();
    const timer = setInterval(() => {
      const sec = Math.round((Date.now() - t0) / 1000);
      $("loading-time").textContent = `${sec}초 경과 · ${guide ? "가이드 분석·확인까지 보통 1~3분" : "보통 30초~1분"} 걸립니다`;
      if (research && sec === 15) { setStep("step-research", "done"); setStep("step-write", "run"); }
    }, 1000);

    try {
      const res = await api("/api/generate", {
        prompt, title: "", preset_id: state.presetId,
        theme: (state.project && state.project.theme) || "pitch-deck-vc",
        font: $("font-select").value || "theme",
        opts: { ...state.opts, research },
        material: sourceFiles.map((f) => ({ name: f.name, text: f.text })),
        images: sourceFiles.flatMap((f) => f.images || []),
        guide,
      });
      if (!res.ok) { toast(res.message || "생성에 실패했습니다.", true); return; }
      setStep("step-research", "done"); setStep("step-write", "done"); setStep("step-design", "done");
      state.idx = 0;
      applyProject(res.project, false);
      const extra = res.research_used ? ` · 최신 자료 ${res.source_count}건 반영${res.research_how === "web" ? " (인터넷 조사)" : ""}` : "";
      const ph = res.photos_pending ? ` · 사진 ${res.photos_pending}장은 찾는 대로 넣습니다` : "";
      const mine = res.my_photos ? ` · 내 사진 ${res.my_photos_used}/${res.my_photos}장 배치` : "";
      toast(`${res.message}${extra}${mine}${ph}`);
      if (res.research_failed) setTimeout(() => toast(res.research_note || "최신 자료 검색을 쓸 수 없어(네트워크 확인) AI가 알고 있는 내용으로 만들었습니다. 수치는 직접 확인해 주세요.", true), 1800);
      if (res.photos_pending) watchPhotos(res.project.id);
      if (guide) showGuideResult(res);
    } catch (e) {
      toast("서버와 통신하지 못했습니다. 프로그램을 다시 실행해 주세요.", true);
    } finally {
      clearInterval(timer);
      $("loading").classList.remove("on");
      $("btn-generate").disabled = false;
    }
  }

  // 생성 뒤 사진이 하나씩 들어오면 미리보기를 새로 고친다 (글자 편집 중에는 끝날 때까지 미룸)
  let photoTimer = null;
  function watchPhotos(pid) {
    clearInterval(photoTimer);
    let seenRev = -1, dirty = false;
    const badge = $("photo-badge");
    const tick = async () => {
      let st;
      try { st = await api("/api/photo_status"); } catch (e) { return; }
      if (!state.project || state.project.id !== pid || st.pid !== pid) { stop(); return; }
      if (badge) { badge.textContent = `🖼 사진 찾는 중 ${st.pending}장`; badge.style.display = st.pending ? "" : "none"; }
      if (seenRev < 0) seenRev = st.rev;
      else if (st.rev !== seenRev) { dirty = true; seenRev = st.rev; }
      // 글자를 고치는 중이거나 그림을 고른 상태면 끝날 때까지 미룬다
      const busy = editing && (saveTimer || editing.sel || editing.text);
      if (dirty && !busy) {
        dirty = false;
        try { const r = await api("/api/active_project"); if (r.project && r.project.id === pid) applyProject(r.project, true); } catch (e) {}
      }
      if (!st.pending && !dirty) { stop(); }
    };
    const stop = () => { clearInterval(photoTimer); photoTimer = null; if (badge) badge.style.display = "none"; };
    photoTimer = setInterval(tick, 3000);
    tick();
  }

  // ───────────────── 내보내기 (저장 위치 선택) ─────────────────
  const exportMenu = $("export-menu");
  $("btn-export").onclick = (e) => { e.stopPropagation(); exportMenu.classList.toggle("open"); };
  document.addEventListener("click", (e) => {
    if (!exportMenu.contains(e.target)) exportMenu.classList.remove("open");
    if (!$("opts-pop").contains(e.target) && e.target !== $("btn-opts")) $("opts-pop").classList.remove("open");
  });
  const FMT_LABEL = { pptx: "편집 가능한 파워포인트", pptx_img: "파워포인트(이미지)", pdf: "PDF", html: "HTML", png: "이미지 묶음", md: "Markdown", txt: "TXT", mp4: "MP4" };
  exportMenu.querySelectorAll("button").forEach((b) => b.onclick = async () => {
    exportMenu.classList.remove("open");
    const fmt = b.dataset.fmt;
    $("busy-text").textContent = `${FMT_LABEL[fmt]}로 저장`;
    $("busy-sub").textContent = "저장할 위치를 선택해 주세요. 선택 후 변환에 10~30초 걸릴 수 있습니다.";
    $("busy").classList.add("on");
    try {
      const r = await api("/api/export", { format: fmt });
      if (r.ok) toast(`${r.message} · ${r.path}`, false, { label: "폴더 열기", run: () => api("/api/reveal", { path: r.path }) });
      else if (!r.cancelled) toast(r.message || "저장에 실패했습니다.", true);
    } catch (e) { toast("저장에 실패했습니다.", true); }
    finally { $("busy").classList.remove("on"); }
  });

  // ───────────────── 생성 옵션 ─────────────────
  const OPT_TEXT = {
    closing: { thanks: "감사합니다", qna: "Q&A", none: "" },
    tone: { formal: "보고서체", concise: "개조식", friendly: "친근한", academic: "학술" },
    language: { ko: "", en: "영어", ko_en: "한영" },
  };
  const MOOD_LABEL = { swiss: "에디토리얼", quiet: "차분한 여백", magazine: "매거진", bold: "대담한", spec: "사양서", cardnews: "카드뉴스", luxury: "고급·절제", playful: "경쾌한", tech: "기술·데이터" };
  function optsSummary() {
    const o = state.opts, parts = [`본문 ${o.slide_count}장`];
    if (o.toc) parts.push("목차");
    if (o.sources) parts.push("출처");
    if (o.research) parts.push("최신 검색");
    if (o.visuals === "photos") parts.push(`아이콘·사진${{ few: "(적게)", many: "(많이)" }[o.photo_level] || ""}`); else if (o.visuals !== "none") parts.push("아이콘");
    const mood = MOOD_LABEL[o.mood]; if (mood) parts.push(mood);
    if (o.elements === "rich") parts.push("표·그래프 적극"); else if (o.elements === "minimal") parts.push("표·그래프 최소");
    const FIELD_LABEL = { sales: "영업", ir: "IR", plan: "사업계획", marketing: "마케팅", edu: "교육", report: "보고", research: "연구", company: "회사소개", event: "행사" };
    if (FIELD_LABEL[o.field]) parts.unshift(FIELD_LABEL[o.field]);
    if (o.infographic === "many") parts.push("인포그래픽 많이"); else if (o.infographic === "none") parts.push("인포그래픽 없음");
    const row = $("photo-level-row"); if (row) row.style.display = o.visuals === "photos" ? "" : "none";   // 사진을 쓸 때만 사용량 선택
    if (OPT_TEXT.closing[o.closing]) parts.push(OPT_TEXT.closing[o.closing]);
    parts.push(OPT_TEXT.tone[o.tone] || "");
    if (OPT_TEXT.language[o.language]) parts.push(OPT_TEXT.language[o.language]);
    $("opts-summary").textContent = parts.filter(Boolean).join(" · ");
  }
  function bindOpts() {
    document.querySelectorAll("[data-o]").forEach((el) => {
      const k = el.dataset.o, v = state.opts[k];
      if (el.type === "checkbox") el.checked = !!v; else el.value = v == null ? "" : v;
      el.onchange = el.oninput = () => {
        state.opts[k] = el.type === "checkbox" ? el.checked : (k === "slide_count" ? parseInt(el.value, 10) : el.value);
        optsSummary();
        if (k === "mood") suggestThemeForMood();
      };
    });
    optsSummary();
  }
  $("btn-opts").onclick = (e) => { e.stopPropagation(); $("opts-pop").classList.toggle("open"); };
  $("btn-opts-close").onclick = () => $("opts-pop").classList.remove("open");

  // ───────────────── 슬라이드 표시 설정 ─────────────────
  const DISP_DEFAULT = { numbers: true, cover_number: false, progress: true, footer: "", logo: "", logo_pos: "tr", transition: "slide", motion: "subtle" };
  function bindDisplay() {
    const d = Object.assign({}, DISP_DEFAULT, (state.project && state.project.display) || {});
    document.querySelectorAll("[data-d]").forEach((el) => {
      const k = el.dataset.d;
      if (el.type === "checkbox") el.checked = !!d[k]; else el.value = d[k] || "";
    });
    $("logo-img").src = d.logo || "";
    $("logo-img").style.display = d.logo ? "" : "none";
  }
  document.querySelectorAll("[data-d]").forEach((el) => {
    el.addEventListener("change", () => {
      updateStyle({ display: { [el.dataset.d]: el.type === "checkbox" ? el.checked : el.value } });
    });
  });
  $("btn-display").onclick = () => {
    bindDisplay();
    $("drawer-history").classList.remove("open");
    $("btn-display").classList.toggle("on", $("drawer-display").classList.toggle("open"));
  };
  $("btn-close-display").onclick = () => { $("drawer-display").classList.remove("open"); $("btn-display").classList.remove("on"); };
  $("btn-logo").onclick = () => $("logo-file").click();
  $("btn-logo-clear").onclick = () => updateStyle({ display: { logo: "" } }).then(bindDisplay);
  $("logo-file").onchange = () => {
    const f = $("logo-file").files[0];
    if (!f) return;
    const rd = new FileReader();
    rd.onload = () => {
      const img = new Image();
      img.onload = async () => {
        // 너무 큰 이미지는 높이 160px로 줄여서 저장
        const sc = Math.min(1, 160 / img.height);
        const c = Object.assign(document.createElement("canvas"), { width: Math.round(img.width * sc), height: Math.round(img.height * sc) });
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        const data = f.type === "image/svg+xml" && rd.result.length < 200000 ? rd.result : c.toDataURL("image/png");
        await updateStyle({ display: { logo: data } });
        bindDisplay();
      };
      img.src = rd.result;
    };
    rd.readAsDataURL(f);
    $("logo-file").value = "";
  };

  // ───────────────── 프로젝트 목록 ─────────────────
  $("btn-history").onclick = async () => {
    const d = $("drawer-history");
    $("drawer-display").classList.remove("open"); $("btn-display").classList.remove("on");
    if (d.classList.toggle("open")) {
      const list = $("history-list");
      list.innerHTML = `<div class="empty">불러오는 중…</div>`;
      const data = await api("/api/history");
      const items = data.history || [];
      list.innerHTML = items.length ? "" : `<div class="empty">저장된 프로젝트가 없습니다.</div>`;
      items.forEach((p) => {
        const n = (p.slides_html || "").split('class="slide"').length - 1;
        const el = document.createElement("div");
        el.className = "proj";
        el.innerHTML = `<b>${esc(p.title)}</b><span>${esc(p.created_at || "")} · ${n}장 · ${esc(p.prompt || "")}</span>`;
        el.onclick = async () => {
          const r = await api("/api/load_project", { id: p.id });
          if (r.ok) { state.idx = 0; applyProject(r.project, false); d.classList.remove("open"); }
          else toast(r.message, true);
        };
        list.appendChild(el);
      });
    }
  };
  $("btn-close-history").onclick = () => $("drawer-history").classList.remove("open");

  // ───────────────── 설정 ─────────────────
  const modal = $("settings-modal");
  // 구독 로그인(공식 CLI): 로그인 버튼 → 기본 브라우저(크롬 등)에서 로그인 → 상태가 '연결됨'이 되면 바로 사용
  let cliTimer = null, cliProvider = "";
  const CLI_NAME = { codex_cli: "ChatGPT", claude_cli: "Claude", gemini_cli: "Google(Gemini)" };
  async function refreshCli() {
    const pv = $("cfg-provider").value;
    const box = $("cli-box");
    cliProvider = pv;
    if (!CLI_NAME[pv]) { box.style.display = "none"; clearInterval(cliTimer); cliTimer = null; return; }
    box.style.display = "";
    $("cli-title").textContent = pv === "gemini_cli" ? "Google 계정 로그인 (Gemini)" : `${CLI_NAME[pv]} 구독 로그인`;
    $("cli-state").textContent = "확인 중…"; $("cli-state").style.color = "#6b7280"; $("cli-help").textContent = "";   // 이전 공급자의 상태가 남아 보이지 않게
    $("btn-cli-login").disabled = true;
    let st;
    try { st = await api(`/api/cli/status?provider=${pv}`); } catch (e) { return; }
    if (pv !== cliProvider) return;
    const stEl = $("cli-state"), help = $("cli-help"), btn = $("btn-cli-login");
    if (!st.ok) { stEl.textContent = st.message || "쓸 수 없습니다."; stEl.style.color = "#b3261e"; btn.disabled = true; return; }
    btn.disabled = !st.installed;
    if (!st.installed) {
      stEl.textContent = "❌ 프로그램이 설치되어 있지 않습니다"; stEl.style.color = "#b3261e";
      help.textContent = `먼저 설치해 주세요 (명령 프롬프트에서): ${st.install}`;
    } else if (st.logged_in) {
      stEl.textContent = `✅ 연결됨${st.detail ? " · " + st.detail : ""}`; stEl.style.color = "#1a7f4b";
      help.textContent = "이 구독 계정으로 슬라이드를 만들고 고칩니다. 별도 API 키는 필요 없습니다. 생성 속도는 Gemini보다 느릴 수 있고(1~3분), 최신 자료 검색은 쓸 수 없습니다.";
      if (cliTimer) { clearInterval(cliTimer); cliTimer = null; toast(`${CLI_NAME[pv]} 로그인이 연결되었습니다.`); }
    } else {
      stEl.textContent = st.logging_in ? "⏳ 브라우저에서 로그인을 마쳐 주세요…" : "로그인이 필요합니다"; stEl.style.color = "#b45309";
      help.textContent = "버튼을 누르면 기본 브라우저(크롬 등)에 로그인 창이 열립니다. 로그인을 마치면 이 화면이 자동으로 '연결됨'으로 바뀝니다.";
    }
  }
  $("cfg-provider").addEventListener("change", refreshCli);
  $("btn-cli-refresh").onclick = refreshCli;
  $("btn-cli-login").onclick = async () => {
    const r = await api("/api/cli/login", { provider: $("cfg-provider").value });
    toast(r.message || (r.ok ? "로그인 창을 열었습니다." : "로그인을 시작하지 못했습니다."), !r.ok);
    if (r.ok) { clearInterval(cliTimer); let n = 0; cliTimer = setInterval(() => { if (++n > 60 || !modal.classList.contains("open")) { clearInterval(cliTimer); cliTimer = null; return; } refreshCli(); }, 3000); }
    refreshCli();
  };
  $("btn-settings").onclick = async () => {
    const { config: c = {}, edition } = await api("/api/config");
    document.querySelectorAll("#cfg-provider option[data-cli]").forEach((o) => { o.hidden = o.disabled = edition === "retail"; });   // 판매판은 구독 로그인 숨김
    $("cfg-provider").value = c.provider || "gemini";
    $("cfg-ui-lang").value = (window.GYEOL_I18N && GYEOL_I18N.lang) || "ko";
    refreshCli();
    { const gm = c.gemini_model || "";   // 2.5 등 예전 모델 저장값은 3.5로 보여 준다(무료 키는 3.5 이상만)
      const ok = [...$("cfg-gemini-model").options].some((o) => o.value === gm);
      $("cfg-gemini-model").value = ok ? gm : "gemini-3.5-flash"; }
    $("cfg-gemini-key").value = c.gemini_api_key || "";
    $("cfg-openai-key").value = c.openai_api_key || "";
    $("cfg-pixabay-key").value = c.pixabay_api_key || "";
    modal.classList.add("open");
  };
  $("btn-close-settings").onclick = $("btn-cancel-settings").onclick = () => { modal.classList.remove("open"); clearInterval(cliTimer); cliTimer = null; };
  $("btn-save-settings").onclick = async () => {
    await api("/api/config", {
      provider: $("cfg-provider").value,
      gemini_model: $("cfg-gemini-model").value,
      gemini_api_key: $("cfg-gemini-key").value.trim(),
      openai_api_key: $("cfg-openai-key").value.trim(),
      pixabay_api_key: $("cfg-pixabay-key").value.trim(),
    });
    const uiLang = $("cfg-ui-lang").value, langChanged = uiLang !== ((window.GYEOL_I18N && GYEOL_I18N.lang) || "ko");
    if (langChanged) {   // 화면 언어를 바꾸면 만드는 슬라이드 언어도 같이 맞추고 화면을 다시 불러온다
      await api("/api/config", { ui_lang: uiLang });
      sessionStorage.setItem("gyeol_deck_lang", uiLang);
      location.reload();
      return;
    }
    modal.classList.remove("open");
    clearInterval(cliTimer); cliTimer = null;
    toast("설정을 저장했습니다.");
  };

  // ───────────────── 슬라이드 한 장 편집 ─────────────────
  async function slideOp(op, body, okMsg) {
    let res;
    try { res = await api("/api/slide_op", Object.assign({ op }, body)); }
    catch (e) { toast("서버와 통신하지 못했습니다.", true); return null; }
    if (!res.ok) { if (res.message) toast(res.message, true); return res; }
    $("btn-undo").disabled = !res.can_undo;
    if (!["replace", "notes", "ai_edit", "set_photo", "add_obj"].includes(op)) aiChat = {};   // 순서·개수가 바뀌면 대화 기록 번호가 어긋나므로 비운다
    if (res.project) {
      // 글자·대본 저장은 그 사이 다른 슬라이드로 옮겨 갔을 수 있으므로 현재 위치를 유지
      if (op !== "replace" && op !== "notes") state.idx = res.idx || 0;
      applyProject(res.project, true);
    }
    const msg = okMsg || res.message;
    if (msg) toast(msg, false, op !== "undo" ? { label: "되돌리기", run: undo } : null);
    return res;
  }
  function undo() { if (!$("btn-undo").disabled) slideOp("undo", {}); }
  $("btn-undo").onclick = undo;

  let notesSave;
  const timePop = $("present-pop"), timeButton = $("btn-present-time");
  let timeRequest = 0;
  function closeTime() {
    timeRequest++;
    timePop.classList.remove("open");
    timeButton.setAttribute("aria-expanded", "false");
  }
  function timeRow(slide) {
    const row = document.createElement("button");
    const title = document.createElement("span"), bar = document.createElement("i");
    row.textContent = String(slide.idx + 1);
    title.textContent = slide.title;
    bar.style.width = (slide.share * 100) + "%";
    const duration = document.createElement("b");
    duration.textContent = slide.text;
    row.append(title, duration, bar);
    row.onclick = () => { closeTime(); goTo(slide.idx); frame.focus(); };
    return row;
  }
  async function refreshTime() {
    const request = ++timeRequest;
    for (const id of ["pt-total", "pt-verdict", "pt-advice", "pt-list"]) $(id).textContent = "";
    $("pt-msg").textContent = "발표 시간을 계산하고 있어요.";
    const failure = "발표 시간을 계산하지 못했습니다.";
    try {
      const response = await fetch("/api/present_time?target=" + $("pt-target").value);
      const data = await response.json();
      if (request !== timeRequest) return;
      if (!data.ok) { $("pt-msg").textContent = data.message || failure; return; }
      $("pt-msg").textContent = "";
      $("pt-total").textContent = data.total_text;
      $("pt-verdict").textContent = data.verdict_text;
      $("pt-advice").textContent = data.advice;
      $("pt-list").replaceChildren(...data.slides.map(timeRow));
    } catch {
      if (request === timeRequest) $("pt-msg").textContent = failure;
    }
  }
  timeButton.onclick = () => {
    if (timePop.classList.contains("open")) return closeTime();
    closeFind();
    $("ai-pop").classList.remove("open");
    timePop.classList.add("open");
    timeButton.setAttribute("aria-expanded", "true");
    $("pt-target").focus();
    refreshTime();
  };
  $("pt-target").onchange = refreshTime;
  $("pt-close").onclick = () => { closeTime(); timeButton.focus(); };
  document.addEventListener("click", (e) => {
    if (timePop.classList.contains("open") && !timePop.contains(e.target) && !timeButton.contains(e.target)) closeTime();
  }, true);

  const findPop = $("find-pop");
  function closeFind() {
    findPop.classList.remove("open");
    $("btn-find").setAttribute("aria-expanded", "false");
  }
  function openFind() {
    closeTime();
    $("ai-pop").classList.remove("open");
    findPop.classList.add("open");
    $("btn-find").setAttribute("aria-expanded", "true");
    $("find-query").focus();
    $("find-query").select();
  }
  function panelShortcut(e) {
    if (!e.isComposing && e.key === "Escape" && timePop.classList.contains("open")) {
      e.preventDefault();
      $("pt-close").click();
      return true;
    }
    if (e.isComposing) return false;
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "f") {
      e.preventDefault();
      openFind();
      return true;
    }
    if (e.key === "Escape" && findPop.classList.contains("open")) {
      e.preventDefault();
      closeFind();
      $("btn-find").focus();
      return true;
    }
    return false;
  }
  $("btn-find").onclick = () => findPop.classList.contains("open") ? closeFind() : openFind();
  $("btn-find-close").onclick = closeFind;
  document.addEventListener("click", (e) => {
    if (!findPop.contains(e.target) && !$("btn-find").contains(e.target)) closeFind();
  }, true);
  findPop.addEventListener("input", () => { $("find-result").textContent = ""; });
  $("find-query").onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) $("btn-find-run").click();
  };
  $("btn-find-run").onclick = () => runFind("find");
  $("btn-find-replace").onclick = () => runFind("replace");
  async function runFind(action) {
    const out = $("find-result"), query = $("find-query").value;
    if (!query.trim()) { out.textContent = "찾을 내용을 입력해 주세요."; return; }
    const body = { action, query, notes: $("find-notes").checked, case_sensitive: $("find-case").checked };
    if (action === "replace") Object.assign(body, { replacement: $("find-replace").value, idx: state.idx });
    $("btn-find-run").disabled = $("btn-find-replace").disabled = true;
    out.textContent = "";
    try {
      await notesSave;
      const res = await api("/api/find_replace", body);
      if (!res.ok) { out.textContent = res.message; return; }
      if (!res.total) { out.textContent = "찾는 내용이 없습니다."; return; }
      if (action === "replace") {
        if (!res.changed) { out.textContent = "변경된 내용이 없습니다."; return; }
        applyProject(res.project, true);
        $("btn-undo").disabled = false;
        out.textContent = `${res.changed}곳을 바꿨습니다. 되돌리기로 복원할 수 있습니다.`;
        toast(out.textContent, false, { label: "되돌리기", run: undo });
        return;
      }
      const summary = document.createElement("div");
      summary.textContent = `${res.slides.length}장에서 ${res.total}곳`;
      out.append(summary);
      for (const { idx, count } of res.slides) {
        const button = document.createElement("button");
        button.className = "btn";
        button.textContent = `${idx + 1}장 (${count}곳)`;
        button.onclick = () => goTo(idx);
        out.append(button);
      }
    } catch (e) {
      out.textContent = "서버와 통신하지 못했습니다.";
    } finally {
      $("btn-find-run").disabled = $("btn-find-replace").disabled = false;
    }
  }

  // 대본 고치기
  $("notes-text").addEventListener("blur", () => {
    const s = state.slides[state.idx];
    if (!s) return;
    const text = $("notes-text").innerText.trim();
    if (text !== (s.notes || "").trim()) notesSave = slideOp("notes", { idx: state.idx, text });
  });
  $("notes-text").addEventListener("keydown", (e) => { if (e.key === "Escape") { markActive(); $("notes-text").blur(); } });

  // ── 바로 편집: 미리보기의 글자는 누르면 바로 고치고, 그림·도형은 끌어서 옮긴다 ──
  // 누른 대상에 맞는 옵션(글꼴·크기·색 / 위치·크기·투명도)은 오른쪽 속성 패널에 뜨고, 고친 내용은 잠시 뒤 자동 저장된다.
  const EDIT_CSS = `[data-ep]{outline:2px dashed transparent;outline-offset:5px;border-radius:3px;cursor:text;transition:outline-color .12s}
    [data-ep]:hover{outline-color:rgba(124,58,237,.35)}
    [data-ep]:focus,[data-ep].__tsel{outline:2px solid #7c3aed;background:rgba(124,58,237,.06)}
    [data-gobj]{cursor:move;user-select:none;-webkit-user-select:none}
    [data-gobj] img{-webkit-user-drag:none;user-select:none;pointer-events:none}
    [data-gobj]:hover{outline:2px dashed rgba(124,58,237,.6);outline-offset:2px}
    .__gsel{outline:3px solid #7c3aed!important;outline-offset:2px}
    .g-photo.__gsel{outline-offset:-3px}
    .__gh{position:absolute;width:22px;height:22px;background:#fff;border:3px solid #7c3aed;border-radius:50%;z-index:99;line-height:0}
    .__gh[data-h=nw]{left:-11px;top:-11px;cursor:nwse-resize}.__gh[data-h=ne]{right:-11px;top:-11px;cursor:nesw-resize}
    .__gh[data-h=sw]{left:-11px;bottom:-11px;cursor:nesw-resize}.__gh[data-h=se]{right:-11px;bottom:-11px;cursor:nwse-resize}`;
  // 색 견본: 테마 색(var)을 쓰면 테마를 바꿔도 함께 바뀐다
  const THEME_COLORS = [["var(--accent)", "강조색"], ["var(--accent-2)", "보조색"], ["var(--accent-3)", "포인트색"], ["var(--text-1)", "글자색"], ["var(--surface-2)", "연한 배경색"]];
  const FIXED_COLORS = [["#ffffff", "흰색"], ["#111111", "검은색"]];
  function hasOwnText(el) { return Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim()); }
  function frameSlide(i) {
    let doc;
    try { doc = frame.contentDocument; } catch (e) { doc = null; }
    return doc ? doc.querySelectorAll(".deck .slide")[i] : null;
  }
  function liveObjs(sec) { return Array.from(sec.querySelectorAll(":scope > .g-obj, :scope > .g-photo")); }
  function cleanObj(el) {
    const c = el.cloneNode(true);
    c.querySelectorAll(".__gh").forEach((h) => h.remove());
    c.classList.remove("__gsel");
    c.removeAttribute("data-gobj");
    c.querySelectorAll("img").forEach((im) => im.removeAttribute("draggable"));
    if (!c.getAttribute("class")) c.removeAttribute("class");
    return c.outerHTML.replace(/\s(contenteditable|spellcheck|data-ep)="[^"]*"/g, "");
  }
  function objSnapshot(sec) { return (sec.classList.contains("with-photo") ? "P|" : "-|") + liveObjs(sec).map(cleanObj).join(""); }
  const canEdit = () => state.slides.length && !document.fullscreenElement && !$("loading").classList.contains("on");
  function autoEdit() { if (!editing && canEdit()) startEdit(); }

  function startEdit(selectLast) {
    if (editing) { if (selectLast) selectLastObj(); return; }
    const sec = frameSlide(state.idx);
    if (!sec) return;
    const doc = sec.ownerDocument, win = doc.defaultView;
    const els = [];
    (function walk(el, path) {
      Array.from(el.children).forEach((c, i) => {
        if (c.matches("aside, .notes, .g-footer, .g-logo, .g-obj, .g-photo, .g-ico, br, img, svg")) return;
        const p = path.concat(i);
        if (hasOwnText(c)) { c.setAttribute("data-ep", p.join(".")); c.contentEditable = "true"; c.spellcheck = false; els.push(c); }
        else walk(c, p);
      });
    })(sec, []);
    let st = doc.getElementById("__gyeol_edit_css");
    if (!st) { st = doc.createElement("style"); st.id = "__gyeol_edit_css"; st.textContent = EDIT_CSS; doc.head.appendChild(st); }
    // styled: 패널에서 바꾼 요소별 CSS 속성 (저장 때 원본 요소에 옮겨 적는다)
    const ed = { idx: state.idx, sec, els, orig: els.map((el) => el.innerHTML), paths: els.map((el) => el.dataset.ep), win, doc,
      sel: null, text: null, range: null, styled: new Map(), objOrig: objSnapshot(sec) };
    editing = ed;
    liveObjs(sec).forEach((o) => { o.setAttribute("data-gobj", ""); o.querySelectorAll("img").forEach((im) => im.setAttribute("draggable", "false")); });

    const scale = () => sec.getBoundingClientRect().width / sec.offsetWidth || 1;
    const num = (v) => parseFloat(v) || 0;
    function select(o) {
      if (ed.sel === o) return;
      if (ed.sel) { ed.sel.classList.remove("__gsel"); ed.sel.querySelectorAll(".__gh").forEach((h) => h.remove()); }
      ed.sel = o;
      if (o) {
        pickText(null);
        o.classList.add("__gsel");
        if (o.classList.contains("g-obj")) ["nw", "ne", "sw", "se"].forEach((h) => { const d = doc.createElement("span"); d.className = "__gh"; d.dataset.h = h; o.appendChild(d); });
        if (doc.activeElement && doc.activeElement.blur) doc.activeElement.blur();
      }
      renderInspector();
    }
    function pickText(el) {
      if (ed.text === el) return;
      if (ed.text) ed.text.classList.remove("__tsel");
      ed.text = el;
      ed.range = null;
      if (el) el.classList.add("__tsel");
    }
    ed.select = select;
    ed.pickText = (el) => { if (el && ed.sel) select(null); pickText(el); renderInspector(); };
    ed.onDown = (e) => {
      if (findPop.classList.contains("open")) closeFind();
      if (timePop.classList.contains("open")) closeTime();
      const o = e.target.closest && e.target.closest("[data-gobj]");
      if (!o) {
        const t = e.target.closest && e.target.closest("[data-ep]");
        if (ed.sel) select(null);
        ed.pickText(t || null);
        return;
      }
      e.preventDefault();
      select(o);
      if (!o.classList.contains("g-obj")) return;  // 사진 패널은 옮기지 않는다
      const k = scale(), h = e.target.dataset && e.target.dataset.h;
      const s0 = { x: e.clientX, y: e.clientY, l: num(o.style.left), t: num(o.style.top), w: o.offsetWidth, h: o.offsetHeight };
      const keepRatio = objKeepsRatio(o);
      let moved = false;
      const move = (ev) => {
        moved = true;
        const dx = (ev.clientX - s0.x) / k, dy = (ev.clientY - s0.y) / k;
        if (!h) { o.style.left = Math.round(s0.l + dx) + "px"; o.style.top = Math.round(s0.t + dy) + "px"; return; }
        let w = s0.w + (h.includes("e") ? dx : -dx), hh = s0.h + (h.includes("s") ? dy : -dy);
        if (keepRatio !== ev.shiftKey) { const r = s0.w / s0.h; if (Math.abs(dx) > Math.abs(dy)) hh = w / r; else w = hh * r; }
        w = Math.max(24, w); hh = Math.max(o.dataset.line ? 4 : 24, hh);
        o.style.width = Math.round(w) + "px"; o.style.height = Math.round(hh) + "px";
        if (h.includes("w")) o.style.left = Math.round(s0.l + s0.w - w) + "px";
        if (h.includes("n")) o.style.top = Math.round(s0.t + s0.h - hh) + "px";
      };
      const up = () => {
        doc.removeEventListener("mousemove", move); doc.removeEventListener("mouseup", up);
        if (moved) { scheduleSave(); renderInspector(); }
      };
      doc.addEventListener("mousemove", move);
      doc.addEventListener("mouseup", up);
    };
    ed.onKey = (e) => {
      if (panelShortcut(e)) { e.stopPropagation(); return; }
      const inText = e.target.closest && e.target.closest("[data-ep]");
      const mod = e.ctrlKey || e.metaKey;
      // 글자를 고치거나 그림을 고른 동안에는 미리보기 자체의 단축키(슬라이드 넘김)를 막는다.
      // 아무것도 고르지 않았으면 그대로 넘겨 화살표로 슬라이드를 넘길 수 있게 한다.
      if (inText || ed.sel || (mod && (e.key === "z" || e.key === "Z"))) e.stopPropagation();
      if (inText) {
        if (e.key === "Enter") { e.preventDefault(); doc.execCommand("insertLineBreak"); }
        else if (e.key === "Escape") { e.preventDefault(); inText.blur(); ed.pickText(null); }
        else if (mod && (e.key === "s" || e.key === "S")) { e.preventDefault(); flushEdit(); }
        return;
      }
      if (ed.sel) {
        if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); objAction("del"); return; }
        if (e.key === "Escape") { e.preventDefault(); select(null); return; }
        if (e.key.startsWith("Arrow") && ed.sel.classList.contains("g-obj")) { e.preventDefault(); nudge(ed.sel, e.key, e.shiftKey ? 10 : 1); return; }
      }
      if (mod && !e.shiftKey && (e.key === "z" || e.key === "Z")) { e.preventDefault(); undo(); }
    };
    ed.onPaste = (e) => {
      if (!e.target.closest || !e.target.closest("[data-ep]")) return;
      e.preventDefault();
      doc.execCommand("insertText", false, (e.clipboardData || win.clipboardData).getData("text/plain"));
    };
    ed.onInput = (e) => { if (e.target.closest && e.target.closest("[data-ep]")) scheduleSave(); };
    ed.onSelChange = () => {
      const s = win.getSelection();
      if (!ed.text || !s || !s.rangeCount) return;
      const r = s.getRangeAt(0);
      if (ed.text.contains(r.commonAncestorContainer)) ed.range = r.cloneRange();
    };
    ed.onFocusIn = (e) => { const t = e.target.closest && e.target.closest("[data-ep]"); if (t && t !== ed.text) ed.pickText(t); };
    win.addEventListener("keydown", ed.onKey, true);
    doc.addEventListener("paste", ed.onPaste, true);
    doc.addEventListener("mousedown", ed.onDown, true);
    doc.addEventListener("input", ed.onInput, true);
    doc.addEventListener("selectionchange", ed.onSelChange);
    doc.addEventListener("focusin", ed.onFocusIn, true);
    if (selectLast) selectLastObj();
    renderInspector();
  }
  function selectLastObj() {
    const ed = editing;
    if (!ed) return;
    const objs = liveObjs(ed.sec);
    if (objs.length) { ed.select(objs[objs.length - 1]); try { frame.focus(); } catch (e) {} }
  }
  function nudge(o, key, d) {
    const n = (v) => parseFloat(v) || 0;
    if (key === "ArrowLeft") o.style.left = n(o.style.left) - d + "px";
    if (key === "ArrowRight") o.style.left = n(o.style.left) + d + "px";
    if (key === "ArrowUp") o.style.top = n(o.style.top) - d + "px";
    if (key === "ArrowDown") o.style.top = n(o.style.top) + d + "px";
    scheduleSave();
    renderInspector();
  }
  function objKeepsRatio(o) { return !!o.querySelector("img") || o.classList.contains("ico") || o.dataset.ratio === "1"; }

  function objAction(a) {
    const ed = editing;
    if (!ed || !ed.sel) return;
    const o = ed.sel;
    if (a === "del") {
      ed.select(null);
      if (o.classList.contains("g-photo")) ed.sec.classList.remove("with-photo");
      o.remove();
      if (ed.win.__gyeolFit) ed.win.__gyeolFit(ed.sec);
    } else if (a === "front") { o.classList.remove("back"); ed.sec.appendChild(o); }
    else if (a === "back") { o.classList.add("back"); }
    else if (a === "dup") {
      const holder = ed.doc.createElement("template");
      holder.innerHTML = cleanObj(o);
      const c = holder.content.firstElementChild;
      c.style.left = (parseFloat(o.style.left) || 0) + 30 + "px";
      c.style.top = (parseFloat(o.style.top) || 0) + 30 + "px";
      c.setAttribute("data-gobj", "");
      c.querySelectorAll("img").forEach((im) => im.setAttribute("draggable", "false"));
      o.after(c);
      ed.select(c);
    }
    else if (a === "swap") { openMedia("search", { swap: o }); return; }
    scheduleSave();
    renderInspector();
  }

  // ── 속성 패널 ──
  const rgbHex = (c) => {
    const m = String(c || "").match(/\d+(\.\d+)?/g);
    if (!m || m.length < 3) return "#000000";
    return "#" + m.slice(0, 3).map((v) => Math.round(+v).toString(16).padStart(2, "0")).join("");
  };
  function swatchesHtml(kind) {
    const all = THEME_COLORS.concat(FIXED_COLORS);
    return `<div class="insp-sw">${all.map(([v, n]) => `<button title="${n}" data-${kind}="${esc(v)}"></button>`).join("")}<input type="color" title="직접 고르기" data-${kind}-pick></div>`;
  }
  function paintSwatches(box, kind) {
    const ed = editing;
    const cs = ed && ed.win.getComputedStyle(ed.sec);
    box.querySelectorAll(`[data-${kind}]`).forEach((b) => {
      const v = b.dataset[kind];
      b.style.background = v.startsWith("var(") ? ((cs && cs.getPropertyValue(v.slice(4, -1)).trim()) || "#999") : v;
    });
  }
  function fontOptions(cur) {
    const opts = (state.fonts || []).map((f) => `<option value="${esc(f.id)}"${f.id === cur ? " selected" : ""}>${esc(f.id === "theme" ? "슬라이드 기본 서체" : f.name)}</option>`);
    if (cur === "other") opts.push('<option value="other" selected>(테마 서체)</option>');
    return opts.join("");
  }
  function fontIdOf(family) {
    const fam = String(family || "").replace(/['"]/g, "").toLowerCase();
    const f = (state.fonts || []).find((x) => x.family && fam.startsWith(x.family.split(",")[0].replace(/['"]/g, "").trim().toLowerCase().slice(0, 12)));
    return f ? f.id : "theme";
  }
  let saveState = "";
  function setSaveState(s) {
    saveState = s;
    const el = $("insp-save");
    el.className = "insp-save" + (s === "dirty" ? " dirty" : s === "err" ? " err" : "");
    el.textContent = { dirty: "● 고치는 중", saving: "저장 중…", saved: "✓ 자동 저장됨", err: "저장 실패" }[s] || "";
  }

  function renderInspector() {
    const box = $("insp-body"), ed = editing;
    $("insp").classList.toggle("off", !state.slides.length);
    if (!ed || (!ed.sel && !ed.text)) {
      $("insp-title").textContent = "속성";
      box.innerHTML = `<div class="insp-empty"><b>글자</b>를 누르면 바로 고칠 수 있고, 여기에 글꼴·크기·색 옵션이 나옵니다.<br><br><b>그림·도형</b>을 누르면 끌어서 옮기고, 위치·크기·투명도를 바꿀 수 있습니다.</div>
        <div class="insp-tip">Enter 줄바꿈 · Esc 선택 해제 · Ctrl+Z 되돌리기<br>고친 내용은 자동으로 저장됩니다.</div>`;
      return;
    }
    if (ed.text) return renderTextInspector(box, ed);
    renderObjInspector(box, ed);
  }

  function renderTextInspector(box, ed) {
    const el = ed.text;
    let base = el;
    if (ed.range && !ed.range.collapsed) {
      const n = ed.range.startContainer;
      base = n.nodeType === 1 ? n : n.parentElement;
      if (!el.contains(base)) base = el;
    }
    const cs = ed.win.getComputedStyle(base);
    const fs = parseFloat(cs.fontSize) || 16;
    const lh = cs.lineHeight === "normal" ? 1.2 : (parseFloat(cs.lineHeight) || fs * 1.2) / fs;
    const bold = (parseInt(cs.fontWeight, 10) || 400) >= 600;
    const fontId = el.style.fontFamily || base !== el ? fontIdOf(cs.fontFamily) : "theme";
    $("insp-title").textContent = ed.range && !ed.range.collapsed ? "글자 (선택한 부분)" : "글자";
    const ta = cs.textAlign === "start" ? "left" : cs.textAlign === "end" ? "right" : cs.textAlign;
    box.innerHTML = `
      <div class="insp-grp"><label>글꼴</label><select id="ti-font">${fontOptions(fontId)}</select></div>
      <div class="insp-grp"><label>크기 (px)</label>
        <div class="insp-row"><button class="insp-step" data-fs="-1" title="작게">−</button><input type="number" id="ti-size" min="8" max="240" step="1" value="${Math.round(fs)}"><button class="insp-step" data-fs="1" title="크게">＋</button></div></div>
      <div class="insp-grp"><label>스타일</label>
        <div class="insp-tg"><button data-cmd="bold" class="${bold ? "on" : ""}" title="굵게 (Ctrl+B)"><b>B</b></button><button data-cmd="italic" class="${cs.fontStyle === "italic" ? "on" : ""}" title="기울임 (Ctrl+I)"><i>I</i></button><button data-cmd="underline" class="${/underline/.test(cs.textDecorationLine || cs.textDecoration) ? "on" : ""}" title="밑줄 (Ctrl+U)"><u>U</u></button></div></div>
      <div class="insp-grp"><label>글자색</label>${swatchesHtml("tc")}</div>
      <div class="insp-grp"><label>정렬</label>
        <div class="insp-tg">${[["left", "왼쪽"], ["center", "가운데"], ["right", "오른쪽"]].map(([v, n]) => `<button data-al="${v}" class="${ta === v ? "on" : ""}">${n}</button>`).join("")}</div></div>
      <div class="insp-grp"><label>줄 간격</label>
        <select id="ti-lh">${[1, 1.1, 1.2, 1.35, 1.5, 1.7, 2].map((v) => `<option value="${v}"${Math.abs(v - lh) < 0.06 ? " selected" : ""}>${Number.isInteger(v) ? v.toFixed(1) : v}</option>`).join("")}${[1, 1.1, 1.2, 1.35, 1.5, 1.7, 2].some((v) => Math.abs(v - lh) < 0.06) ? "" : `<option selected value="">${lh.toFixed(2)}</option>`}</select></div>
      <div class="insp-acts"><button class="btn" data-ta="reset" title="이 글자에 준 서식을 모두 지웁니다">서식 지우기</button><button class="btn" data-ta="done">선택 해제</button></div>
      <div class="insp-tip">글자 일부를 드래그해 고르면 그 부분에만 적용됩니다.</div>`;
    const sw = box.querySelector(".insp-sw");
    paintSwatches(sw, "tc");
    sw.querySelector("[data-tc-pick]").value = rgbHex(cs.color);
    sw.querySelectorAll("[data-tc]").forEach((b) => b.onclick = () => styleText("color", b.dataset.tc));
    sw.querySelector("[data-tc-pick]").oninput = (e) => styleText("color", e.target.value, true);
    $("ti-font").onchange = (e) => {
      const f = (state.fonts || []).find((x) => x.id === e.target.value);
      styleText("font-family", f && f.family ? f.family : "");
    };
    const setSize = (v) => { v = Math.max(8, Math.min(240, Math.round(v))); styleText("font-size", v + "px", true); $("ti-size").value = v; };
    $("ti-size").onchange = (e) => setSize(+e.target.value || fs);
    box.querySelectorAll("[data-fs]").forEach((b) => b.onclick = () => {
      const cur = +$("ti-size").value || fs;
      setSize(cur + (+b.dataset.fs) * (cur >= 40 ? 4 : 2));
    });
    box.querySelectorAll("[data-cmd]").forEach((b) => b.onclick = () => toggleTextCmd(b.dataset.cmd));
    box.querySelectorAll("[data-al]").forEach((b) => b.onclick = () => styleBlock("text-align", b.dataset.al));
    $("ti-lh").onchange = (e) => { if (e.target.value) styleBlock("line-height", e.target.value); };
    box.querySelector('[data-ta="reset"]').onclick = () => resetTextStyle();
    box.querySelector('[data-ta="done"]').onclick = () => { if (ed.text) ed.text.blur(); ed.pickText(null); };
  }

  function markStyled(el, prop) {
    const ed = editing;
    if (!ed.styled.has(el)) ed.styled.set(el, new Set());
    ed.styled.get(el).add(prop);
  }
  // 선택한 부분이 있으면 그 부분만 <span style>로 감싸고, 없으면 글자 상자 전체에 적용
  function styleText(prop, val, keepPanel) {
    const ed = editing, el = ed && ed.text;
    if (!el) return;
    const r = ed.range;
    const partial = r && !r.collapsed && el.contains(r.commonAncestorContainer) && r.toString().trim() && r.toString().trim() !== el.textContent.trim();
    if (partial) {
      const span = ed.doc.createElement("span");
      if (val) span.style.setProperty(prop, val);
      try { span.appendChild(r.extractContents()); r.insertNode(span); } catch (e) { return; }
      span.querySelectorAll("span").forEach((s) => { s.style.removeProperty(prop); if (!s.getAttribute("style")) s.replaceWith(...s.childNodes); });
      const s = ed.win.getSelection(), nr = ed.doc.createRange();
      nr.selectNodeContents(span);
      s.removeAllRanges(); s.addRange(nr);
      ed.range = nr.cloneRange();
    } else {
      if (val) el.style.setProperty(prop, val); else el.style.removeProperty(prop);
      // 안쪽 부분 서식이 전체 변경을 가리지 않게 같은 속성은 지운다
      el.querySelectorAll("[style]").forEach((s) => s.style.removeProperty(prop));
      if (prop === "font-size") el.removeAttribute("data-fit-fs");
      markStyled(el, prop);
    }
    scheduleSave();
    if (!keepPanel) renderInspector();
  }
  function styleBlock(prop, val) {
    const el = editing && editing.text;
    if (!el) return;
    el.style.setProperty(prop, val);
    markStyled(el, prop);
    scheduleSave();
    renderInspector();
  }
  function toggleTextCmd(cmd) {
    const ed = editing, el = ed && ed.text;
    if (!el) return;
    const r = ed.range;
    if (r && !r.collapsed && r.toString().trim() && r.toString().trim() !== el.textContent.trim()) {
      el.focus();
      const s = ed.win.getSelection();
      s.removeAllRanges(); s.addRange(r);
      ed.doc.execCommand("styleWithCSS", false, true);
      ed.doc.execCommand(cmd);
      ed.range = s.rangeCount ? s.getRangeAt(0).cloneRange() : null;
      scheduleSave();
    } else {
      const cs = ed.win.getComputedStyle(el);
      if (cmd === "bold") el.style.fontWeight = (parseInt(cs.fontWeight, 10) || 400) >= 600 ? "400" : "800";
      if (cmd === "italic") el.style.fontStyle = cs.fontStyle === "italic" ? "normal" : "italic";
      if (cmd === "underline") el.style.textDecoration = /underline/.test(cs.textDecorationLine || cs.textDecoration) ? "none" : "underline";
      markStyled(el, { bold: "font-weight", italic: "font-style", underline: "text-decoration" }[cmd]);
      scheduleSave();
    }
    renderInspector();
  }
  function resetTextStyle() {
    const ed = editing, el = ed && ed.text;
    if (!el) return;
    ["font-family", "font-size", "font-weight", "font-style", "text-decoration", "color", "text-align", "line-height"].forEach((p) => { el.style.removeProperty(p); markStyled(el, p); });
    el.querySelectorAll("span[style], b[style], i[style], u[style]").forEach((s) => s.replaceWith(...s.childNodes));
    el.normalize();
    scheduleSave();
    renderInspector();
  }

  function renderObjInspector(box, ed) {
    const o = ed.sel, isObj = o.classList.contains("g-obj"), img = o.querySelector("img");
    const fill = o.querySelector(".g-fill");
    const n = (v) => Math.round(parseFloat(v) || 0);
    $("insp-title").textContent = !isObj ? "사진 패널" : img ? "그림" : o.classList.contains("ico") ? "아이콘" : "도형";
    const op = Math.round((parseFloat(o.style.opacity) || 1) * 100);
    const radTarget = img || fill;
    const rad = radTarget ? n(ed.win.getComputedStyle(radTarget).borderTopLeftRadius) : 0;
    box.innerHTML = (isObj ? `
      <div class="insp-grp"><label>위치 · 크기 (슬라이드 1600×900 기준)</label>
        <div class="insp-xy">
          <span>X<input type="number" data-ob="left" value="${n(o.style.left)}"></span><span>Y<input type="number" data-ob="top" value="${n(o.style.top)}"></span>
          <span>폭<input type="number" data-ob="width" min="4" value="${o.offsetWidth}"></span><span>높이<input type="number" data-ob="height" min="4" value="${o.offsetHeight}"></span>
        </div>
        <div class="insp-tip">${objKeepsRatio(o) ? "비율을 지키며 크기가 바뀝니다 (모서리를 Shift+드래그하면 자유 비율)" : "모서리를 끌거나 숫자로 크기를 바꾸세요"} · 화살표 키로 1px, Shift+화살표로 10px 이동</div></div>
      <div class="insp-grp"><label>투명도 <span id="ob-op-v">${op}%</span></label><input type="range" id="ob-op" min="10" max="100" step="5" value="${op}"></div>
      ${radTarget ? `<div class="insp-grp"><label>모서리 둥글게 <span id="ob-rad-v">${rad}px</span></label><input type="range" id="ob-rad" min="0" max="${Math.round(Math.min(o.offsetWidth, o.offsetHeight) / 2)}" step="2" value="${rad}"></div>` : ""}
      ${img ? "" : `<div class="insp-grp"><label>색</label>${swatchesHtml("oc")}</div>`}
      <div class="insp-acts">
        <button class="btn" data-o="front">앞으로</button><button class="btn" data-o="back">글자 뒤로</button>
        <button class="btn" data-o="dup">복제</button>${img ? '<button class="btn" data-o="swap">사진 바꾸기</button>' : ""}
        <button class="btn danger" data-o="del">삭제</button>
      </div>` : `
      <div class="insp-tip">슬라이드 옆에 붙는 사진 자리입니다.</div>
      <div class="insp-acts"><button class="btn" data-o="swap">사진 바꾸기</button><button class="btn danger" data-o="del">삭제</button></div>`)
      + '<div class="insp-tip">Delete 삭제 · Esc 선택 해제</div>';
    box.querySelectorAll("[data-o]").forEach((b) => b.onclick = () => objAction(b.dataset.o));
    box.querySelectorAll("[data-ob]").forEach((inp) => inp.onchange = () => {
      const prop = inp.dataset.ob, v = Math.round(+inp.value || 0);
      if ((prop === "width" || prop === "height") && objKeepsRatio(o)) {
        const r = o.offsetWidth / (o.offsetHeight || 1);
        if (prop === "width") { o.style.width = Math.max(4, v) + "px"; o.style.height = Math.round(Math.max(4, v) / r) + "px"; }
        else { o.style.height = Math.max(4, v) + "px"; o.style.width = Math.round(Math.max(4, v) * r) + "px"; }
      } else o.style[prop] = (prop === "width" || prop === "height" ? Math.max(4, v) : v) + "px";
      scheduleSave();
      renderInspector();
    });
    const opEl = $("ob-op");
    if (opEl) opEl.oninput = () => { const v = +opEl.value; if (v >= 100) o.style.removeProperty("opacity"); else o.style.opacity = (v / 100).toFixed(2); $("ob-op-v").textContent = v + "%"; scheduleSave(); };
    const radEl = $("ob-rad");
    if (radEl) radEl.oninput = () => { radTarget.style.borderRadius = radEl.value + "px"; $("ob-rad-v").textContent = radEl.value + "px"; scheduleSave(); };
    const sw = box.querySelector(".insp-sw");
    if (sw) {
      paintSwatches(sw, "oc");
      sw.querySelector("[data-oc-pick]").value = rgbHex(ed.win.getComputedStyle(o).color);
      sw.querySelectorAll("[data-oc]").forEach((b) => b.onclick = () => { o.style.color = b.dataset.oc; scheduleSave(); });
      sw.querySelector("[data-oc-pick]").oninput = (e) => { o.style.color = e.target.value; scheduleSave(); };
    }
  }

  // ── 자동 저장: 고친 뒤 잠시 멈추면 이 슬라이드만 조용히 저장 (미리보기를 다시 불러오지 않음) ──
  function scheduleSave() {
    clearTimeout(saveTimer);
    setSaveState("dirty");
    saveTimer = setTimeout(() => { saveTimer = null; flushEdit(); }, 900);
  }
  function cleanInline(h) {
    return h.replace(/\s(contenteditable|spellcheck|data-ep|data-fit-fs)="[^"]*"/g, "").replace(/\s?__tsel/g, "").replace(/\sclass=""/g, "").replace(/(<br>\s*)+$/, "").trim();
  }
  // 원본 HTML에서 같은 위치의 요소를 찾아 바뀐 글자·서식·그림만 옮겨 넣은 슬라이드 HTML (바뀐 게 없으면 null)
  function buildChange(ed) {
    const changed = ed.els.map((el, k) => ({ el, k })).filter(({ el, k }) => el.innerHTML !== ed.orig[k] || ed.styled.has(el));
    const objNow = objSnapshot(ed.sec);
    const objChanged = objNow !== ed.objOrig;
    if (!changed.length && !objChanged) return null;
    const tpl = document.createElement("template");
    tpl.innerHTML = state.project.slides_html || "";
    const src = tpl.content.querySelectorAll("section.slide")[ed.idx];
    if (!src) return { error: "원본 슬라이드를 찾지 못했습니다." };
    for (const { el, k } of changed) {
      let node = src;
      for (const i of ed.paths[k].split(".")) node = node && node.children[+i];
      if (!node || node.tagName !== el.tagName) return { error: "수정한 위치를 찾지 못했습니다." };
      node.innerHTML = cleanInline(el.innerHTML);
      const props = ed.styled.get(el);
      if (props) {
        props.forEach((p) => {
          const v = p === "font-size" && el.dataset.fitFs !== undefined ? el.dataset.fitFs : el.style.getPropertyValue(p);
          if (v) node.style.setProperty(p, v); else node.style.removeProperty(p);
        });
        if (!node.getAttribute("style")) node.removeAttribute("style");
      }
    }
    if (objChanged) {
      src.querySelectorAll(":scope > .g-obj, :scope > .g-photo").forEach((x) => x.remove());
      const live = liveObjs(ed.sec);
      const notes = src.querySelector(":scope > aside.notes");
      const holder = document.createElement("template");
      live.forEach((o) => {
        holder.innerHTML = cleanObj(o);
        const x = holder.content.firstElementChild;
        if (x.classList.contains("g-photo")) src.prepend(x); else src.insertBefore(x, notes);
      });
      src.classList.toggle("with-photo", live.some((o) => o.classList.contains("g-photo")));
    }
    return { html: src.outerHTML, objNow };
  }
  // 지금까지 고친 것을 바로 저장 대기열에 넣는다 (다른 서버 요청은 이 저장이 끝난 뒤 나간다)
  function flushEdit() {
    clearTimeout(saveTimer);
    saveTimer = null;
    const ed = editing;
    if (!ed) return saveChain;
    const ch = buildChange(ed);
    if (!ch) { if (saveState === "dirty") setSaveState("saved"); return saveChain; }
    if (ch.error) { toast(ch.error + " 미리보기를 다시 불러옵니다.", true); stopEditUi(); reloadPreview(true); return saveChain; }
    ed.orig = ed.els.map((el) => el.innerHTML);
    ed.styled.clear();
    ed.objOrig = ch.objNow;
    const idx = ed.idx;
    setSaveState("saving");
    saveChain = saveChain.then(async () => {
      let res = null;
      try { res = await api("/api/slide_op", { op: "replace", idx, html: ch.html }, true); } catch (e) {}
      if (!res || !res.ok) { setSaveState("err"); toast((res && res.message) || "자동 저장에 실패했습니다. 서버 연결을 확인해 주세요.", true); return; }
      $("btn-undo").disabled = !res.can_undo;
      if (res.project) { state.project = res.project; state.slides = parseSlides(res.project.slides_html); refreshThumb(idx); }
      if (!saveTimer) setSaveState("saved");
    }).catch(() => {});
    return saveChain;
  }
  function refreshThumb(i) {
    const item = document.querySelectorAll(".thumb-item")[i];
    if (!item) return;
    const f = item.querySelector("iframe"), cap = item.querySelector(".thumb-cap");
    if (cap && state.slides[i]) cap.textContent = state.slides[i].title;
    if (f) f.src = `/preview?preview=${i + 1}&thumb=1&t=${Date.now()}`;
  }

  function stopEditUi() {
    const ed = editing;
    editing = null;
    clearTimeout(saveTimer);
    saveTimer = null;
    if (ed) {
      try {
        ed.win.removeEventListener("keydown", ed.onKey, true);
        ed.doc.removeEventListener("paste", ed.onPaste, true);
        ed.doc.removeEventListener("mousedown", ed.onDown, true);
        ed.doc.removeEventListener("input", ed.onInput, true);
        ed.doc.removeEventListener("selectionchange", ed.onSelChange);
        ed.doc.removeEventListener("focusin", ed.onFocusIn, true);
      } catch (e) {}
    }
    renderInspector();
    return ed;
  }
  // 저장하고 편집 표시를 걷어낸다 (다른 슬라이드로 넘어가거나 발표를 시작할 때)
  function finishEdit() {
    const ed = editing;
    if (!ed) return;
    flushEdit();
    if (ed.sel) ed.select(null);
    if (ed.text) { ed.text.classList.remove("__tsel"); try { ed.text.blur(); } catch (e) {} }
    stopEditUi();
    try {
      ed.els.forEach((el) => { el.removeAttribute("contenteditable"); el.removeAttribute("data-ep"); el.removeAttribute("spellcheck"); });
      liveObjs(ed.sec).forEach((o) => o.removeAttribute("data-gobj"));
    } catch (e) {}
  }
  // 미리보기가 새로 뜰 때마다 그 슬라이드를 바로 편집할 수 있게
  frame.addEventListener("load", () => {
    if (editing) stopEditUi();
    const d = frame.contentDocument;
    (d && d.fonts ? d.fonts.ready : Promise.resolve()).then(() => setTimeout(autoEdit, 150));
  });
  document.addEventListener("fullscreenchange", () => { if (document.fullscreenElement) finishEdit(); else setTimeout(autoEdit, 100); });

  // 미리보기가 새로 뜬 뒤에 할 일 (예: 방금 넣은 그림 선택)
  function afterPreview(fn) {
    const h = () => {
      frame.removeEventListener("load", h);
      const d = frame.contentDocument;
      (d && d.fonts ? d.fonts.ready : Promise.resolve()).then(() => setTimeout(fn, 250));
    };
    frame.addEventListener("load", h);
  }

  // ───────────────── 그림·사진·아이콘·도형 넣기 ─────────────────
  const SHAPES = [
    { n: "사각형", h: '<span class="g-fill"></span>', w: 360, hh: 220 },
    { n: "둥근 사각형", h: '<span class="g-fill" style="border-radius:28px"></span>', w: 360, hh: 220 },
    { n: "원", h: '<span class="g-fill" style="border-radius:50%"></span>', w: 240, hh: 240, ratio: 1 },
    { n: "연한 강조 상자", h: '<span class="g-fill" style="border-radius:20px;opacity:.14"></span>', w: 620, hh: 260 },
    { n: "선", h: '<svg viewBox="0 0 100 10" preserveAspectRatio="none"><line x1="0" y1="5" x2="100" y2="5" stroke="currentColor" stroke-width="4" vector-effect="non-scaling-stroke"/></svg>', w: 420, hh: 12, line: 1 },
    { n: "화살표", h: '<svg viewBox="0 0 100 40" preserveAspectRatio="none"><polygon points="0,12 70,12 70,0 100,20 70,40 70,28 0,28" fill="currentColor"/></svg>', w: 260, hh: 104 },
    { n: "삼각형", h: '<svg viewBox="0 0 100 100" preserveAspectRatio="none"><polygon points="50,0 100,100 0,100" fill="currentColor"/></svg>', w: 220, hh: 200 },
    { n: "별", h: '<svg viewBox="0 0 100 100"><polygon points="50,4 62,38 98,38 69,60 80,95 50,74 20,95 31,60 2,38 38,38" fill="currentColor"/></svg>', w: 200, hh: 200, ratio: 1 },
    { n: "말풍선", h: '<svg viewBox="0 0 100 80" preserveAspectRatio="none"><path d="M10 0h80a10 10 0 0 1 10 10v44a10 10 0 0 1-10 10H40L22 80l4-16H10A10 10 0 0 1 0 54V10A10 10 0 0 1 10 0z" fill="currentColor"/></svg>', w: 360, hh: 260 },
    { n: "체크 원", h: '<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="48" fill="currentColor"/><path d="M28 52l15 15 30-32" fill="none" stroke="#fff" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/></svg>', w: 140, hh: 140, ratio: 1 },
  ];
  let mmTab = "search", mmSwap = null, aiImgUrl = "", iconData = null;
  function openMedia(tab, o) {
    if (!state.slides.length) return;
    mmSwap = (o && o.swap) || null;
    $("insert-menu").classList.remove("open");
    setMmTab(tab);
    $("media-modal").classList.add("open");
    const f = { search: "ps-q", ai: "ai-img-prompt", icon: "ic-q" }[tab];
    if (f) setTimeout(() => $(f).focus(), 50);
  }
  function setMmTab(t) {
    mmTab = t;
    document.querySelectorAll("#mm-tabs button").forEach((b) => b.classList.toggle("on", b.dataset.t === t));
    document.querySelectorAll(".mm-body").forEach((b) => b.classList.toggle("on", b.dataset.t === t));
    $("mm-place").style.display = (["search", "ai", "file"].includes(t) && !mmSwap) ? "" : "none";
    if (t === "icon") renderIcons();
    if (t === "shape" && !$("sh-grid").children.length) renderShapes();
  }
  document.querySelectorAll("#mm-tabs button").forEach((b) => b.onclick = () => setMmTab(b.dataset.t));
  $("btn-mm-close").onclick = () => $("media-modal").classList.remove("open");
  $("btn-insert").onclick = (e) => { e.stopPropagation(); $("insert-menu").classList.toggle("open"); };
  document.querySelectorAll("#insert-menu button").forEach((b) => b.onclick = () => openMedia(b.dataset.t));
  document.addEventListener("click", (e) => { if (!$("insert-menu").contains(e.target) && e.target !== $("btn-insert")) $("insert-menu").classList.remove("open"); });
  const placeMode = () => (document.querySelector('input[name="mm-place"]:checked') || {}).value || "panel";

  function imgSize(url) {
    return new Promise((res) => { const im = new Image(); im.onload = () => res([im.naturalWidth || 4, im.naturalHeight || 3]); im.onerror = () => res([4, 3]); im.src = url; });
  }
  async function insertObjHtml(inner, w, h, cls, extraAttr) {
    // 슬라이드 오른쪽 가운데쯤에 넣고, 바로 편집 모드로 들어가 선택해 둔다
    const left = Math.max(40, 1600 - 120 - w), top = Math.max(40, Math.round((900 - h) / 2));
    const html = `<div class="g-obj${cls ? " " + cls : ""}"${extraAttr || ""} style="left:${left}px;top:${top}px;width:${Math.round(w)}px;height:${Math.round(h)}px;color:var(--accent)">${inner}</div>`;
    flushEdit();
    $("media-modal").classList.remove("open");
    const r = await slideOp("add_obj", { idx: state.idx, html });
    if (r && r.ok) afterPreview(() => startEdit(true));
  }
  async function placeImage(url) {
    if (mmSwap) {
      const o = mmSwap;
      mmSwap = null;
      const im = o.querySelector("img");
      if (im) im.src = url;
      $("media-modal").classList.remove("open");
      if (editing) { scheduleSave(); renderInspector(); }
      toast("사진을 바꿨습니다.");
      return;
    }
    if (placeMode() === "panel") {
      flushEdit();
      $("media-modal").classList.remove("open");
      await slideOp("set_photo", { idx: state.idx, url });
      return;
    }
    const [nw, nh] = await imgSize(url);
    const w = 560, h = Math.round(w * nh / nw);
    insertObjHtml(`<img src="${url}" alt="">`, w, Math.min(h, 760), "round");
  }

  // 무료 사진 검색
  async function photoSearch() {
    const q = $("ps-q").value.trim();
    if (!q) { $("ps-q").focus(); return; }
    $("ps-busy").classList.add("on");
    $("ps-grid").innerHTML = "";
    try {
      const r = await api("/api/photo_search", { q });
      if (!r.ok) { toast(r.message, true); return; }
      if (!r.items.length) { $("ps-grid").innerHTML = `<div class="empty">${esc(r.message || "결과가 없습니다.")}</div>`; return; }
      r.items.forEach((it) => {
        const d = document.createElement("div");
        d.className = "ph";
        d.innerHTML = `<img loading="lazy" src="${esc(it.thumb)}" alt=""><span>${esc(it.title || it.source)}</span>`;
        d.onclick = async () => {
          $("ps-busy").classList.add("on");
          const f = await api("/api/media_fetch", { url: it.url });
          $("ps-busy").classList.remove("on");
          if (!f.ok) { toast(f.message || "사진을 받지 못했습니다. 다른 사진을 골라 주세요.", true); return; }
          placeImage(f.url);
        };
        $("ps-grid").appendChild(d);
      });
    } catch (e) { toast("사진 검색에 실패했습니다.", true); }
    finally { $("ps-busy").classList.remove("on"); }
  }
  $("ps-go").onclick = photoSearch;
  $("ps-q").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) photoSearch(); });

  // AI 그림
  let aiImgStyle = "photo";
  document.querySelectorAll("#ai-img-style button").forEach((b) => b.onclick = () => {
    aiImgStyle = b.dataset.s;
    document.querySelectorAll("#ai-img-style button").forEach((x) => x.classList.toggle("on", x === b));
  });
  async function aiImage() {
    const prompt = $("ai-img-prompt").value.trim();
    if (!prompt) { $("ai-img-prompt").focus(); return; }
    $("ai-img-busy").classList.add("on"); $("ai-img-go").disabled = true;
    $("ai-img-actions").style.display = "none";
    try {
      const r = await api("/api/ai_image", { prompt, style: aiImgStyle });
      if (!r.ok) { toast(r.message, true); return; }
      aiImgUrl = r.url;
      if (r.by === "chatgpt") toast("ChatGPT 구독의 이미지 생성으로 그렸습니다.");
      $("ai-img-prev").src = r.url; $("ai-img-prev").style.display = "block";
      $("ai-img-actions").style.display = "flex";
    } catch (e) { toast("그림을 만들지 못했습니다.", true); }
    finally { $("ai-img-busy").classList.remove("on"); $("ai-img-go").disabled = false; }
  }
  $("ai-img-go").onclick = aiImage;
  $("ai-img-again").onclick = aiImage;
  $("ai-img-use").onclick = () => { if (aiImgUrl) placeImage(aiImgUrl); };

  // 아이콘
  async function renderIcons() {
    if (!iconData) {
      try { iconData = await (await fetch("/static/icons/icons.json")).json(); } catch (e) { toast("아이콘을 불러오지 못했습니다.", true); return; }
    }
    const q = $("ic-q").value.trim().toLowerCase();
    let list = iconData.curated.filter((c) => !q || c.k.toLowerCase().includes(q) || c.n.includes(q)).map((c) => ({ n: c.n, k: c.k.split(" ")[0] }));
    if (q && /[a-z]/.test(q)) {
      const have = new Set(list.map((x) => x.n));
      Object.keys(iconData.icons).filter((n) => n.includes(q) && !have.has(n)).slice(0, 150).forEach((n) => list.push({ n, k: n }));
    }
    const svg = (n) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${iconData.icons[n]}</svg>`;
    $("ic-grid").innerHTML = list.length ? list.slice(0, 260).map((x) => `<div class="ic" data-n="${esc(x.n)}" title="${esc(x.n)}">${svg(x.n)}<span>${esc(x.k)}</span></div>`).join("")
      : `<div class="empty">찾는 아이콘이 없습니다. 다른 말로 찾아 보세요.</div>`;
    $("ic-grid").querySelectorAll(".ic").forEach((d) => d.onclick = () => insertObjHtml(svg(d.dataset.n), 140, 140, "ico", ` data-icon="${esc(d.dataset.n)}"`));
  }
  $("ic-q").addEventListener("input", renderIcons);

  // 도형
  function renderShapes() {
    $("sh-grid").innerHTML = SHAPES.map((s, i) => `<div class="sh" data-i="${i}"><div class="pv">${s.h}</div>${esc(s.n)}</div>`).join("");
    $("sh-grid").querySelectorAll(".pv .g-fill").forEach((f) => { f.style.background = "currentColor"; });
    $("sh-grid").querySelectorAll(".sh").forEach((d) => d.onclick = () => {
      const s = SHAPES[+d.dataset.i];
      insertObjHtml(s.h, s.w, s.hh, "shape", (s.ratio ? ' data-ratio="1"' : "") + (s.line ? ' data-line="1"' : ""));
    });
  }

  // 내 파일 올리기
  $("file-pick").onclick = () => $("file-input").click();
  $("file-input").onchange = () => {
    const f = $("file-input").files[0];
    $("file-input").value = "";
    if (!f) return;
    if (f.size > 20 * 1024 * 1024) { toast("20MB 이하 파일만 올릴 수 있습니다.", true); return; }
    const rd = new FileReader();
    rd.onload = async () => {
      $("file-busy").classList.add("on");
      try {
        const r = await api("/api/media_upload", { data_url: rd.result });
        if (!r.ok) { toast(r.message, true); return; }
        placeImage(r.url);
      } catch (e) { toast("파일을 올리지 못했습니다.", true); }
      finally { $("file-busy").classList.remove("on"); }
    };
    rd.readAsDataURL(f);
  };

  // ── AI로 이 슬라이드 고치기 / 새 슬라이드 추가 ──
  const AI_CHIPS = {
    edit: ["다시 만들기", "더 간결하게", "더 자세하게", "숫자를 그래프로", "카드형으로 정리", "아이콘 넣기", "어울리는 사진 넣기", "제목을 더 강렬하게", "다른 레이아웃으로", "쉬운 말로"],
    insert: ["사례 소개", "핵심 요약", "비교 분석", "추진 일정(로드맵)", "기대 효과", "질의응답 대비 FAQ"],
  };
  let aiMode = "edit";
  // 슬라이드별 대화 기록 (같은 슬라이드를 연달아 고칠 때 "더 짧게", "아까처럼" 같은 말을 알아듣게 함)
  let aiChat = {};
  const chatKey = () => `${state.project ? state.project.id : ""}:${state.idx}`;
  function renderAiLog() {
    const box = $("ai-log");
    const list = aiMode === "edit" ? (aiChat[chatKey()] || []) : [];
    box.classList.toggle("has", list.length > 0);
    box.innerHTML = list.map((m) => `<div class="msg ${m.role}">${esc(m.text)}</div>`).join("");
    box.scrollTop = box.scrollHeight;
  }
  function pushChat(role, text) {
    const k = chatKey();
    (aiChat[k] = aiChat[k] || []).push({ role, text });
    aiChat[k] = aiChat[k].slice(-20);
    renderAiLog();
  }
  function updateAiTarget() {
    const s = state.slides[state.idx];
    const n = state.idx + 1;
    $("ai-target").textContent = aiMode === "edit"
      ? `${n}번 슬라이드 「${s ? s.title : ""}」를 고칩니다. 비워 두면 같은 내용으로 새로 만듭니다.`
      : `${n}번 슬라이드 「${s ? s.title : ""}」 바로 뒤에 새 슬라이드를 넣습니다.`;
    $("ai-text").placeholder = aiMode === "edit"
      ? "예) 3개 카드로 나눠 줘 / 숫자를 막대 그래프로 보여 줘 / 경쟁사 비교를 추가해 줘"
      : "어떤 내용의 슬라이드를 넣을까요? 예) 국내 도입 기업 사례 3가지";
    $("btn-ai-run").textContent = aiMode === "edit" ? "✨ 이 슬라이드 고치기" : "✨ 새 슬라이드 만들기";
    renderAiLog();
  }
  function setAiMode(m) {
    aiMode = m;
    document.querySelectorAll("#ai-mode button").forEach((b) => b.classList.toggle("on", b.dataset.m === m));
    $("ai-chips").innerHTML = AI_CHIPS[m].map((c) => `<span class="chip">${esc(c)}</span>`).join("");
    $("ai-chips").querySelectorAll(".chip").forEach((c) => c.onclick = () => {
      const t = $("ai-text"), v = c.textContent;
      t.value = t.value.trim() ? `${t.value.trim()}, ${v}` : v;
      t.focus();
    });
    updateAiTarget();
  }
  function openAi(m) {
    flushEdit();
    setAiMode(m);
    $("ai-pop").classList.add("open");
    $("ai-text").focus();
  }
  document.querySelectorAll("#ai-mode button").forEach((b) => b.onclick = () => setAiMode(b.dataset.m));
  $("btn-ai-slide").onclick = (e) => { e.stopPropagation(); $("ai-pop").classList.contains("open") ? $("ai-pop").classList.remove("open") : openAi("edit"); };
  $("btn-add-slide").onclick = (e) => { e.stopPropagation(); openAi("insert"); };
  $("btn-ai-close").onclick = () => $("ai-pop").classList.remove("open");
  $("ai-pop").addEventListener("click", (e) => e.stopPropagation());
  document.addEventListener("click", () => $("ai-pop").classList.remove("open"));
  $("ai-text").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); runAi(); }
  });
  $("btn-ai-run").onclick = runAi;
  async function runAi() {
    let instruction = $("ai-text").value.trim();
    if (instruction === "다시 만들기") instruction = "";
    if (aiMode === "insert" && !instruction) { toast("새 슬라이드에 넣을 내용을 적어 주세요.", true); $("ai-text").focus(); return; }
    const research = $("ai-research").checked;
    const idx = state.idx;
    const chatMode = aiMode === "edit";
    const history = chatMode ? (aiChat[chatKey()] || []).filter((m) => m.role !== "err") : [];
    if (chatMode) { pushChat("user", instruction || "다시 만들기"); $("ai-text").value = ""; }
    else $("ai-pop").classList.remove("open");
    $("busy-text").textContent = aiMode === "edit" ? `${idx + 1}번 슬라이드를 AI로 고치는 중` : "새 슬라이드를 만드는 중";
    $("busy-sub").textContent = research ? "최신 자료를 검색한 뒤 작성합니다. 보통 20~40초 걸립니다." : "보통 10~20초 걸립니다.";
    $("busy").classList.add("on");
    try {
      const r = await slideOp(aiMode === "edit" ? "ai_edit" : "ai_insert", { idx, instruction, research, history }, chatMode ? "" : undefined);
      if (!chatMode) { if (r && r.ok) $("ai-text").value = ""; }
      else if (r && r.ok) pushChat("ai", r.reply || "고쳤습니다. 마음에 안 들면 \"되돌리기\"를 누르거나 이어서 말해 주세요.");
      else pushChat("err", (r && r.message) || "고치지 못했습니다. 다시 시도해 주세요.");
    } finally {
      $("busy").classList.remove("on");
      if (chatMode) { $("ai-text").focus(); }
    }
  }

  // 장표 추천: 이 슬라이드에 어울리는 구성·꾸밈·스타일 (계산은 서버에서 바로, 적용은 AI 고치기로)
  function advClose() { $("adv-pop").classList.remove("open"); $("btn-advise").classList.remove("on"); }
  async function advShow() {
    flushEdit();
    $("ai-pop").classList.remove("open");
    $("adv-pop").classList.add("open"); $("btn-advise").classList.add("on");
    $("adv-title").textContent = `${state.idx + 1}번 장표 추천`;
    $("adv-body").innerHTML = '<div class="adv-meta">내용을 살펴보는 중…</div>';
    let r;
    try { r = await api("/api/advise", { idx: state.idx }); } catch (e) { r = { ok: false, message: "서버와 통신하지 못했습니다." }; }
    if (!r.ok) { $("adv-body").innerHTML = `<div class="adv-meta">${esc(r.message || "추천하지 못했습니다.")}</div>`; return; }
    const cur = r.current_name ? ` · 지금 구성: <b>${esc(r.current_name)}</b>` : "";
    let h = `<div class="adv-meta">이 장표는 <b>${esc(r.role_ko)}</b> 장표로 보입니다${cur}</div>`;
    h += '<div class="adv-sec">어울리는 도식·구성</div><div class="adv-cards">';
    if (!r.layouts.length) h += '<div class="adv-meta" style="grid-column:1/-1">표지·간지·마무리 장표는 도식보다 아래 꾸밈으로 분위기를 살리는 편이 좋습니다.</div>';
    h += r.layouts.map((l, i) => `<div class="adv-card${i === 0 ? " first" : ""}"><b>${i === 0 ? "추천 · " : ""}${esc(l.name)}</b><small>${esc(l.why)}</small>`
      + `<button class="btn" data-ins="${esc(l.instruction)}" data-name="${esc(l.name)}">이 구성으로 바꾸기</button></div>`).join("");
    h += '</div><div class="adv-sec">어울리는 도형·꾸밈</div><div class="adv-cards">';
    h += r.decor.map((d) => `<div class="adv-card"><b>${esc(d.name)}</b><small>${esc(d.why)}</small>`
      + `<button class="btn" data-ins="${esc(d.instruction + " 다른 내용과 구성은 그대로 두세요.")}" data-name="${esc(d.name)}">얹기</button></div>`).join("");
    h += "</div>";
    if ((r.styles || []).length) {
      h += '<div class="adv-sec">어울리는 디자인 스타일 (덱 전체에 적용)</div><div class="adv-styles">';
      h += r.styles.map((st) => st.themes.map((t) => `<button class="btn" data-theme="${esc(t.id)}">${esc(st.label)} · ${esc(t.name)}</button>`).slice(0, 2).join("")).join("");
      h += "</div>";
    }
    $("adv-body").innerHTML = h;
  }
  async function advApply(instruction, name) {
    advClose();
    const idx = state.idx;
    $("busy-text").textContent = `${idx + 1}번 슬라이드를 '${name}'(으)로 바꾸는 중`;
    $("busy-sub").textContent = "내용은 그대로 두고 구성만 바꿉니다. 보통 10~20초 걸립니다.";
    $("busy").classList.add("on");
    try { await slideOp("ai_edit", { idx, instruction: instruction + " 글의 내용·수치·대본은 바꾸지 마세요.", research: false, history: [] }, `'${name}' 구성으로 바꿨습니다.`); }
    finally { $("busy").classList.remove("on"); }
  }
  async function advAll() {
    $("adv-title").textContent = "전체 장표 점검";
    $("adv-body").innerHTML = '<div class="adv-meta">모든 장표를 살펴보는 중…</div>';
    const r = await api("/api/advise", { all: true });
    if (!r.ok) { $("adv-body").innerHTML = `<div class="adv-meta">${esc(r.message || "점검하지 못했습니다.")}</div>`; return; }
    const reps = r.slides.filter((x) => x.repeat).length;
    let h = `<div class="adv-meta">장표를 누르면 그 장으로 가서 자세한 추천을 봅니다.${reps ? ` <span class="rep">같은 구성이 연달아 나오는 곳 ${reps}곳</span>` : ""}</div><div class="adv-list">`;
    h += r.slides.map((x) => `<div data-go="${x.idx}"><b>${x.idx + 1}</b><span>${esc(x.role_ko)}</span>`
      + `<span style="color:var(--ink-2)">${x.current_name ? esc(x.current_name) : "일반 구성"}</span>${x.repeat ? '<span class="rep">반복</span>' : ""}`
      + `<span class="spacer" style="flex:1"></span>${x.top ? `→ ${esc(x.top.name)}` : ""}</div>`).join("");
    $("adv-body").innerHTML = h + "</div>";
  }
  $("btn-advise").onclick = (e) => { e.stopPropagation(); $("adv-pop").classList.contains("open") ? advClose() : advShow(); };
  $("btn-adv-close").onclick = advClose;
  $("btn-adv-all").onclick = advAll;
  $("adv-pop").addEventListener("click", (e) => {
    e.stopPropagation();
    const b = e.target.closest("button[data-ins]");
    if (b) return advApply(b.dataset.ins, b.dataset.name);
    const t = e.target.closest("button[data-theme]");
    if (t) return updateStyle({ theme: t.dataset.theme });
    const g = e.target.closest("[data-go]");
    if (g) { goTo(+g.dataset.go); advShow(); }
  });
  document.addEventListener("click", advClose);

  // AI 검수: 모든 슬라이드를 화면으로 찍어 문제를 찾고 AI가 고친다 (끝날 때까지 상태를 확인)
  let reviewTimer = null;
  $("btn-review").onclick = async () => {
    if (reviewTimer) return;
    flushEdit();
    let r;
    try { r = await api("/api/review_start", {}); } catch (e) { toast("서버와 통신하지 못했습니다.", true); return; }
    if (!r.ok) { toast(r.message || "검수를 시작하지 못했습니다.", true); return; }
    $("busy-text").textContent = "AI가 슬라이드를 검수하는 중";
    $("busy-sub").textContent = "화면으로 확인하고 문제가 있는 장만 고칩니다. 한 장에 5~15초 걸립니다.";
    $("busy-stop").style.display = "";
    $("busy-stop").onclick = () => { api("/api/review_stop", {}); $("busy-sub").textContent = "중지하는 중…"; };
    $("busy").classList.add("on");
    const tick = async () => {
      let st;
      try { st = await api("/api/review_status"); } catch (e) { return; }
      if (st.running) { $("busy-sub").textContent = `${st.msg} (${st.done}/${st.total})`; return; }
      clearInterval(reviewTimer); reviewTimer = null;
      $("busy").classList.remove("on"); $("busy-stop").style.display = "none";
      const res = st.result || {};
      if (!res.ok) { toast(res.message || "검수하지 못했습니다.", true); return; }
      if (res.fixed && res.fixed.length) {
        try { const pr = await api("/api/active_project"); if (pr.project) { state.idx = res.fixed[0].i; applyProject(pr.project, true); $("btn-undo").disabled = false; } } catch (e) {}
        const list = res.fixed.map((f) => `${f.i + 1}번`).join(", ");
        const left = res.left && res.left.length ? ` · 아직 확인이 필요한 장: ${res.left.map((i) => i + 1).join(", ")}번` : "";
        toast(`${res.checked}장을 검수해 ${list} 슬라이드를 고쳤습니다.${left}`, false, { label: "되돌리기", run: undo });
      } else if (res.left && res.left.length) {
        toast(`${res.checked}장을 검수했습니다. 확인이 필요한 장: ${res.left.map((i) => i + 1).join(", ")}번 (자동으로 고치지 못했습니다)`, false);
      } else {
        toast(`${res.checked}장을 모두 검수했고 문제가 없습니다.`, false);
      }
    };
    reviewTimer = setInterval(tick, 2000);
  };

  // 라이선스 창
  $("btn-license").onclick = () => showLicense(null, false);
  $("btn-close-license").onclick = () => { if (!lockScreen()) $("license-modal").classList.remove("open"); };
  $("lic-key").addEventListener("input", (e) => {
    const raw = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 16);
    e.target.value = raw.replace(/(.{4})(?=.)/g, "$1 ");
  });
  $("lic-key").addEventListener("keydown", (e) => { if (e.key === "Enter") $("btn-lic-activate").click(); });
  $("btn-lic-activate").onclick = async () => {
    const key = $("lic-key").value.replace(/\s/g, "");
    const btn = $("btn-lic-activate");
    btn.disabled = true; $("lic-msg").style.display = "none";
    try {
      let r;
      if (!key && lic && lic.usable && lic.has_key) { $("license-modal").classList.remove("open"); return; }
      if (!key && lic && lic.has_key) {
        r = await (await fetch("/api/license?force=1")).json();
        renderLicense(r);
        if (!r.usable) { $("lic-msg").textContent = r.error || "아직 사용할 수 없습니다."; $("lic-msg").style.display = ""; return; }
      } else {
        r = await api("/api/license_activate", { key });
        renderLicense(r);
        if (!r.ok) { $("lic-msg").textContent = r.msg; $("lic-msg").style.display = ""; return; }
      }
      $("lic-key").value = "";
      $("license-modal").classList.remove("open");
      location.reload();   // 잠겨 있던 화면 데이터를 다시 불러온다
    } catch (e) {
      $("lic-msg").textContent = "확인 중 문제가 생겼습니다. 다시 시도해 주세요."; $("lic-msg").style.display = "";
    } finally { btn.disabled = false; }
  };
  $("btn-lic-logout").onclick = async () => {
    if (!confirm("이 PC에서 라이선스를 로그아웃할까요?\n다시 쓰려면 키를 다시 넣어야 합니다.")) return;
    renderLicense(await api("/api/license_logout", {}));
    location.reload();
  };
  setInterval(async () => {
    const before = lic && lic.usable;
    await loadLicense();
    if (before && lic && !lic.usable) location.reload();
  }, 5 * 60 * 1000);

  // ───────────────── 시작 ─────────────────
  (async function init() {
    // 라이선스 확인이 끝나기 전에는 어떤 데이터도 요청하지 않는다
    const st = await loadLicense();
    if (!st || (!st.usable && !st.dev_bypass)) { showLicense(null, false); lockScreen(); return; }
    maybeWelcome();
    try {
      const [th, fo, ac, cf] = await Promise.all([api("/api/themes"), api("/api/fonts"), api("/api/active_project"), api("/api/config")]);
      state.opts = Object.assign({ elements: "normal", photo_level: "normal", mood: "auto", field: "auto", infographic: "normal" }, cf.gen_opts || {});
      if (!state.opts.elements) state.opts.elements = state.opts.charts === false ? "minimal" : "normal";   // 예전 '차트 적극 활용' 설정을 이어받음
      { // 화면 언어를 방금 바꿨거나, 영어 화면인데 슬라이드 언어를 정한 적이 없으면 슬라이드도 같은 언어로
        const ui = (window.GYEOL_I18N && GYEOL_I18N.lang) || "ko", just = sessionStorage.getItem("gyeol_deck_lang");
        sessionStorage.removeItem("gyeol_deck_lang");
        if (just) state.opts.language = just;
        else if (ui === "en" && !(cf.config && cf.config.gen_opts && cf.config.gen_opts.language)) state.opts.language = "en";
      }
      bindOpts();
      state.themes = th.themes || [];
      state.favorites = th.favorites || [];
      state.moodStyles = th.mood_styles || {};
      state.fonts = fo.fonts || [];
      $("font-select").innerHTML = state.fonts.map((f) => `<option value="${esc(f.id)}">${esc(f.name)}</option>`).join("");
      renderStyleChips();
      if (ac.project) applyProject(ac.project, false);
    } catch (e) {
      toast("초기 데이터를 불러오지 못했습니다.", true);
    }
  })();
});
