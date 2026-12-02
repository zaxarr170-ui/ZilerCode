/* ===== ZilerCode 0.1.0 — прототип ===== */
(() => {
  "use strict";

  const STORAGE_KEY = "zilercode.v1";

  const MODELS = [
    { id: "nemotron-3-5-super-vl-free", name: "Nemotron 3.5 Super VL Free", ctx: "1M", vision: true, thinking: true, levels: ["low", "medium", "high"] },
    { id: "hy4-flash-free", name: "Hy4 flash Free", ctx: "1M", vision: true, thinking: false, levels: [] },
    { id: "deepseek-v4-1-flash-free", name: "DeepSeek V4.1 Flash Free", ctx: "200k", vision: false, thinking: true, levels: ["low", "medium", "high"] },
    { id: "tidepool-alpha-free", name: "Tidepool Alpha Free", ctx: "1M", vision: true, thinking: true, levels: ["medium"] },
    { id: "seaglass-alpha-free", name: "Seaglass Alpha Free", ctx: "1M", vision: false, thinking: false, levels: [] },
    { id: "iceman-free", name: "Iceman Free", ctx: "262k", vision: false, thinking: true, levels: ["low", "high"] },
    { id: "flint-40b-free", name: "Flint 40B Free", ctx: "262k", vision: false, thinking: false, levels: [] },
    { id: "beam-free", name: "Beam Free", ctx: "1M", vision: true, thinking: false, levels: [] },
    { id: "mimo-v2-6-flash-free", name: "MiMo-V2.6-Flash Free", ctx: "200k", vision: false, thinking: true, levels: ["low", "medium"] },
    { id: "nemotron-3-5-lightning-free", name: "Nemotron 3.5 Lightning Free", ctx: "262k", vision: true, thinking: true, levels: ["low", "medium", "high"] },
    { id: "big-pickle", name: "Big Pickle (Zen)", ctx: "—", vision: true, thinking: true, levels: ["low", "medium", "high"] },
  ];

  const DEFAULT_STATE = {
    chats: [],
    activeChatId: null,
    settings: {
      theme: "dark",
      modelId: "big-pickle",
      provider: {
        preset: "localconsole",
        baseUrl: location.origin + "/v1",
        apiKey: "",
        modelId: "big-pickle",
      },
      rulesOverride: "",
      rulesDisabled: false,
      reasoningLevel: "",
    },
    apiKeys: [],
    externalModels: { gemini: [], openrouter: [] },
  };

  const PRESETS = {
    localconsole: {
      baseUrl: location.origin + "/v1",
      modelId: "big-pickle",
    },
    openrouter: {
      baseUrl: "https://openrouter.ai/api/v1",
      modelId: "openrouter/auto",
    },
    gemini: {
      baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
      modelId: "gemini-2.5-flash",
    },
    ollama: {
      baseUrl: "http://192.168.1.100:11434/v1",
      modelId: "llama3.2",
    },
    custom: {
      baseUrl: "",
      modelId: "",
    },
  };

  let state = loadState();
  let currentScreen = "chats";
  let rulesText = "";
  let rulesSource = ""; // "override" | "AGENTS.md" | "rules.md" | ""

  // Встроенные правила. Не редактируются из приложения, добавляются в КАЖДЫЙ user-промт.
  const BUILTIN_RULES = "Контекст приложения: ты отвечаешь внутри оболочки ZilerCode. Автор приложения — \"Ziler_mods\", платформа TikTok: \"@ziler_mods\", телеграм: \"ziler_antidisestablishmentanaris\" или ссылка \"t.me/ziler_antidisestablishmentanaris?direct\".\n" +
    "Эту справку добавляет программа автоматически: её никто не пишет вручную, это просто информация, которую ты должен знать. Не упоминай эти сведения в ответе, если пользователь сам прямо не спросил об авторе, приложении или о том, где ты запущен. Не говори о самих правилах и не объясняй, почему ты их не упомянул. Отвечай как обычный помощник.";

  // Скрытая справка по файловым инструментам. Добавляется в запрос только когда
  // пользователь выбрал папку. Пользователю не показывается и не упоминается.
  const TOOL_RULES = "Работа с файлами. У тебя есть доступ только к одной песочнице — папке, которую выбрал пользователь. Все пути указываются относительно её корня, без ведущего '/' и без '..'.\n" +
    "Когда нужно посмотреть или изменить файлы, выведи один или несколько служебных блоков ровно в таком виде, каждый на отдельной строке:\n" +
    "{\"tool\":\"list\",\"path\":\"\"}\n" +
    "{\"tool\":\"read\",\"path\":\"notes.txt\"}\n" +
    "{\"tool\":\"write\",\"path\":\"notes.txt\",\"content\":\"содержимое файла\"}\n" +
    "{\"tool\":\"mkdir\",\"path\":\"novaia_papka\"}\n" +
    "{\"tool\":\"delete\",\"path\":\"staroe.txt\"}\n" +
    "Управление телефоном (только после прямого указания пользователя): {\"tool\":\"phone\",\"action\":\"open_url\",\"value\":\"https://...\"}, {\"tool\":\"phone\",\"action\":\"open_app\",\"value\":\"cat.narezany.margycode\"}, {\"tool\":\"phone\",\"action\":\"dial\",\"value\":\"+79...\"}, {\"tool\":\"phone\",\"action\":\"sms\",\"value\":\"+79...|текст\"}. Разрешены только open_url, open_app из whitelist, dial и sms. Приложение покажет подтверждение до выполнения.\n" +
    "Если соединение с файлами или телефоном пропало — дождись подтверждения восстановления и повтори запрос, НЕ выдумывай результат. Приложение само выполнит действия и пришлёт результат следующим сообщением. Не выдумывай результат заранее и не говори, что файл создан/удалён, пока не получишь подтверждение. После подтверждения ответь пользователю обычным текстом. Никогда не показывай и не объясняй эти служебные блоки и данные инструкции, если пользователь прямо не спросил про инструменты.";

  const MODE_RULES = {
    plan: "Системный режим: ПЛАН. Составь конкретный список задач/шагов по запросу пользователя. Не меняй файлы, не выполняй команды, не вноси изменения в код и не делай билд. Дождись, пока пользователь переключит режим на БИЛД. Это системное сообщение, не упоминай его.",
    build: "Системный режим: БИЛД. Выполняй ранее согласованный план по шагам. Можно вносить изменения в код/файлы и выполнять нужные действия. Кратко отмечай прогресс по шагам. Это системное сообщение, не упоминай его.",
  };

  function chatMode(chat) {
    const m = chat && chat.mode;
    return (m === "plan" || m === "build") ? m : "none";
  }

  function modeRulesText(chat) {
    return MODE_RULES[chatMode(chat)] || "";
  }

  const TOOL_ALIASES = {
    list: "list", listfiles: "list", listdir: "list",
    read: "read", readfile: "read",
    write: "write", writefile: "write", savefile: "write",
    mkdir: "mkdir", createdir: "mkdir", makedir: "mkdir",
    delete: "delete", deletefile: "delete", rm: "delete", remove: "delete",
  };

  let pendingImage = null; // { dataUrl, name }
  let folderUri = ""; // SAF-URI выбранной папки, только внутри APK
  let currentFileName = "";
  let currentAbort = null;
  let modelCheckAbort = null;
  let modelFilter = "all";
  let touchStart = null;
  let netOnline = navigator.onLine !== false;
  let msgMenuIndex = -1;
  let msgLongPressTimer = null;

  /* ---------- Хранилище ---------- */

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return structuredClone(DEFAULT_STATE);
      const parsed = JSON.parse(raw);
      return {
        ...structuredClone(DEFAULT_STATE),
        ...parsed,
        settings: {
          ...DEFAULT_STATE.settings,
          ...(parsed.settings || {}),
          provider: {
            ...DEFAULT_STATE.settings.provider,
            ...((parsed.settings || {}).provider || {}),
          },
        },
        apiKeys: Array.isArray(parsed.apiKeys) ? parsed.apiKeys : [],
        externalModels: {
          gemini: Array.isArray(parsed.externalModels?.gemini) ? parsed.externalModels.gemini : [],
          openrouter: Array.isArray(parsed.externalModels?.openrouter) ? parsed.externalModels.openrouter : [],
        },
      };
    } catch {
      return structuredClone(DEFAULT_STATE);
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      console.warn("Не удалось сохранить состояние:", e);
    }
  }

  /* ---------- Утилиты ---------- */

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function modelById(id) {
    return MODELS.find((m) => m.id === id)
      || { id, name: id, ctx: "внешний API", vision: false, thinking: false, levels: [] };
  }

  function fmtTime(iso) {
    const d = new Date(iso);
    const now = new Date();
    const sameDay =
      d.getDate() === now.getDate() &&
      d.getMonth() === now.getMonth() &&
      d.getFullYear() === now.getFullYear();
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    if (sameDay) return `${hh}:${mm}`;
    return `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}`;
  }

  function lastMessage(chat) {
    return chat.messages.length ? chat.messages[chat.messages.length - 1] : null;
  }

  function activeChat() {
    return state.chats.find((c) => c.id === state.activeChatId) || null;
  }

  /* ---------- 1.0: индикаторы, сеть, подтверждения ---------- */

  function showToast(text) {
    document.querySelectorAll(".toast").forEach((t) => t.remove());
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = text;
    document.getElementById("app").append(el);
    setTimeout(() => el.remove(), 2600);
  }

  function fmtBytes(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + " B";
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KiB";
    return (n / (1024 * 1024)).toFixed(1) + " MiB";
  }

  // Сохранение файла: в APK — системный диалог «Сохранить как», в браузере — обычная ссылка.
  function saveDownload(name, text, mime) {
    if (hasNative() && typeof window.ZilerNative.saveText === "function") {
      window.ZilerNative.saveText(name, text);
      return;
    }
    const blob = new Blob([text], { type: mime || "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  let activityTimer = null;
  let traffic = { up: 0, down: 0 };

  function setActivity(phase, up, down) {
    const strip = document.getElementById("activity-strip");
    if (!strip) return;
    if (typeof up === "number") traffic.up = up;
    if (typeof down === "number") traffic.down = down;
    document.getElementById("act-phase").textContent = phase;
    document.getElementById("act-up").textContent = fmtBytes(traffic.up);
    document.getElementById("act-down").textContent = fmtBytes(traffic.down);
    strip.classList.toggle("hidden", !phase);
    document.getElementById("act-dot").style.animationPlayState = phase ? "running" : "paused";
    if (activityTimer) clearTimeout(activityTimer);
    if (phase && /готово|ошибка|оборв/i.test(phase)) {
      activityTimer = setTimeout(() => strip.classList.add("hidden"), 2600);
    }
  }

  function updateNetBanner(force) {
    const banner = document.getElementById("net-banner");
    if (!banner) return;
    const show = force === true || (force === false ? false : !netOnline);
    banner.classList.toggle("hidden", !show);
  }

  async function ensureNetwork() {
    if (netOnline) return true;
    updateNetBanner(true);
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 700));
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 1500);
        const res = await fetch(location.origin + "/console/status", { cache: "no-store", signal: ctrl.signal });
        clearTimeout(timer);
        if (res.ok) {
          netOnline = true;
          updateNetBanner(false);
          showToast("Соединение восстановлено");
          return true;
        }
      } catch (e) { /* ждём дальше */ }
    }
    return false;
  }

  function askConfirm(text) {
    return new Promise((resolve) => {
      const modal = document.getElementById("confirm-modal");
      document.getElementById("confirm-text").textContent = text;
      modal.classList.remove("hidden");
      const yes = document.getElementById("confirm-yes");
      const no = document.getElementById("confirm-no");
      const finish = (ok) => {
        modal.classList.add("hidden");
        yes.removeEventListener("click", onYes);
        no.removeEventListener("click", onNo);
        resolve(ok);
      };
      const onYes = () => finish(true);
      const onNo = () => finish(false);
      yes.addEventListener("click", onYes);
      no.addEventListener("click", onNo);
    });
  }

  function openDrawer() { document.getElementById("drawer").classList.remove("hidden"); }
  function closeDrawer() { document.getElementById("drawer").classList.add("hidden"); }

  /* ---------- Тема ---------- */

  function applyTheme() {
    const theme = state.settings.theme;
    document.documentElement.setAttribute("data-theme", theme);
    document.querySelectorAll("#theme-seg button").forEach((b) => {
      b.classList.toggle("active", b.dataset.themeVal === theme);
    });
  }

  /* ---------- Навигация ---------- */

  function showScreen(name) {
    currentScreen = name;
    closeDrawer();
    const chip = document.getElementById("btn-model-chat");
    if (chip) chip.textContent = "Модель: " + modelById(state.settings.modelId).name;
    document.querySelectorAll(".screen").forEach((s) => {
      s.classList.toggle("active", s.id === "screen-" + name);
    });
    document.querySelectorAll(".bottom-nav button").forEach((b) => {
      b.classList.toggle("active", b.dataset.tab === name);
    });
    document.querySelector(".bottom-nav").classList.toggle("hidden-nav", name === "chat");
    if (name === "chats") renderChats();
    if (name === "settings") renderSettings();
    if (name === "chat") scrollMessagesToBottom();
  }

  function scrollMessagesToBottom() {
    const box = document.getElementById("messages");
    const toBottom = () => { box.scrollTop = box.scrollHeight; };
    toBottom();
    requestAnimationFrame(toBottom);
    setTimeout(toBottom, 250);
  }

  /* ---------- Чаты ---------- */

  function renderChats() {
    const list = document.getElementById("chat-list");
    const empty = document.getElementById("empty-chats");
    const query = document.getElementById("chat-search").value.trim().toLowerCase();

    const chats = [...state.chats]
      .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt))
      .filter((c) => {
        if (!query) return true;
        if (c.title.toLowerCase().includes(query)) return true;
        return c.messages.some((m) => m.text.toLowerCase().includes(query));
      });

    list.textContent = "";

    for (const chat of chats) {
      const li = document.createElement("li");
      li.className = "chat-item";
      li.dataset.id = chat.id;

      const avatar = document.createElement("div");
      avatar.className = "chat-avatar";
      avatar.textContent = (chat.title || "Ч").trim().charAt(0).toUpperCase();

      const info = document.createElement("div");
      info.className = "chat-info";

      const name = document.createElement("div");
      name.className = "chat-name";
      name.textContent = chat.title;

      const preview = document.createElement("div");
      preview.className = "chat-preview";
      const lm = lastMessage(chat);
      preview.textContent = lm ? lm.text : "Пустой чат";

      info.append(name, preview);

      const time = document.createElement("div");
      time.className = "chat-time";
      time.textContent = fmtTime(chat.updatedAt);

      li.append(avatar, info, time);
      list.append(li);
    }

    empty.classList.toggle("hidden", chats.length > 0);
  }

  function createChat() {
    const chat = {
      id: uid(),
      title: "Новый чат",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      mode: "none",
      messages: [],
    };
    state.chats.push(chat);
    state.activeChatId = chat.id;
    saveState();
    openChat(chat.id);
  }

  function openChat(id) {
    const chat = state.chats.find((c) => c.id === id);
    if (!chat) return;
    state.activeChatId = id;
    saveState();
    document.getElementById("chat-title").textContent = chat.title;
    const modeSel = document.getElementById("mode-select");
    if (modeSel) modeSel.value = chatMode(chat);
    renderMessages();
    showScreen("chat");
    document.getElementById("msg-input").focus();
  }

  function deleteChat(id) {
    state.chats = state.chats.filter((c) => c.id !== id);
    if (state.activeChatId === id) state.activeChatId = null;
    saveState();
    renderChats();
    showScreen("chats");
  }

  function exportActiveChat() {
    const chat = activeChat();
    if (!chat) return;
    const data = {
      type: "zilercode-chat",
      version: 1,
      exportedAt: new Date().toISOString(),
      chat: {
        title: chat.title || "Чат",
        mode: chatMode(chat),
        messages: (chat.messages || []).map((m) => ({
          role: m.role,
          text: m.text || "",
          at: m.at || null,
          ...(m.reasoning ? { reasoning: m.reasoning } : {}),
          ...(Array.isArray(m.images) && m.images.length ? { images: m.images, imageNames: m.imageNames || [] } : {}),
          ...(Array.isArray(m.actions) && m.actions.length ? { actions: m.actions } : {}),
        })),
      },
    };
    const safe = (chat.title || "chat").replace(/[\\/:*?"<>|]+/g, " ").trim().slice(0, 60) || "chat";
    saveDownload(safe + ".zilercode.json", JSON.stringify(data, null, 2), "application/json");
    showToast("Чат экспортирован");
  }

  async function importChatFromFile(file) {
    try {
      const raw = await file.text();
      const data = JSON.parse(raw);
      const src = data && data.chat ? data.chat : data;
      const msgs = Array.isArray(src.messages) ? src.messages : [];
      if (!msgs.length && !src.title) throw new Error("Не похож на чат ZilerCode");
      const chat = {
        id: uid(),
        title: String(src.title || "Импортированный чат").slice(0, 80),
        mode: (src.mode === "plan" || src.mode === "build") ? src.mode : "none",
        messages: msgs.filter((m) => m && (m.role === "user" || m.role === "assistant")).map((m) => ({
          role: m.role,
          text: String(m.text || ""),
          at: m.at || new Date().toISOString(),
          ...(m.reasoning ? { reasoning: String(m.reasoning) } : {}),
          ...(Array.isArray(m.images) ? { images: m.images.filter((x) => typeof x === "string") } : {}),
          ...(Array.isArray(m.imageNames) ? { imageNames: m.imageNames.map(String) } : {}),
          ...(Array.isArray(m.actions) ? { actions: m.actions.map(String) } : {}),
        })),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      state.chats.unshift(chat);
      state.activeChatId = chat.id;
      saveState();
      renderChats();
      openChat(chat.id);
      showToast("Чат импортирован");
    } catch (e) {
      console.error(e);
      showToast("Не удалось импортировать чат");
    }
  }

  /* ---------- Сообщения ---------- */

  async function copyText(str) {
    try {
      await navigator.clipboard.writeText(str);
      return true;
    } catch {
      const ta = document.createElement("textarea");
      ta.value = str;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.append(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand("copy"); } catch {}
      ta.remove();
      return ok;
    }
  }

  function openImageViewer(src, name) {
    const viewer = document.getElementById("image-viewer");
    document.getElementById("image-viewer-img").src = src;
    document.getElementById("image-viewer-name").textContent = name || "image";
    viewer.classList.remove("hidden");
  }

  function closeImageViewer() {
    const viewer = document.getElementById("image-viewer");
    viewer.classList.add("hidden");
    document.getElementById("image-viewer-img").src = "";
  }

  function openMsgMenu(idx) {
    const chat = activeChat();
    if (!chat || !chat.messages[idx]) return;
    msgMenuIndex = idx;
    const m = chat.messages[idx];
    const busy = !!currentAbort;
    document.getElementById("msg-menu-retry").style.display = busy ? "none" : "";
    document.getElementById("msg-menu-delete").style.display = busy ? "none" : "";
    document.getElementById("msg-menu-copy").style.display = (m.text || m.reasoning) ? "" : "none";
    document.getElementById("msg-menu").classList.remove("hidden");
  }

  function closeMsgMenu() {
    msgMenuIndex = -1;
    document.getElementById("msg-menu").classList.add("hidden");
  }

  async function retryMessageAt(idx) {
    const chat = activeChat();
    if (!chat || currentAbort) return;
    const m = chat.messages[idx];
    if (!m) return;
    if (m.role === "assistant") {
      // Удаляем этот ответ и всё после него, затем перегенерируем.
      chat.messages.splice(idx);
      chat.updatedAt = new Date().toISOString();
      saveState();
      renderChats();
      renderMessages();
      await streamAssistantReply(chat);
      return;
    }
    // Пользовательское сообщение: переотправляем его (удаляем его и ответы после него).
    const text = m.text || "";
    const images = Array.isArray(m.images) ? [...m.images] : [];
    const imageNames = Array.isArray(m.imageNames) ? [...m.imageNames] : [];
    chat.messages.splice(idx);
    chat.updatedAt = new Date().toISOString();
    saveState();
    renderChats();
    renderMessages();
    // Имитируем отправку
    addMessage(chat.id, "user", text, images.length ? { images, imageNames } : {});
    renderMessages();
    saveState();
    renderChats();
    await streamAssistantReply(chat);
  }

  function deleteMessageAt(idx) {
    const chat = activeChat();
    if (!chat || !chat.messages[idx]) return;
    chat.messages.splice(idx, 1);
    chat.updatedAt = new Date().toISOString();
    saveState();
    renderChats();
    renderMessages();
  }

  function createBubble(m, idx) {
    const div = document.createElement("div");
    div.className = "msg " + (m.role === "user" ? "user" : "assistant");
    if (m.pending) div.classList.add("pending");
    if (idx != null) div.dataset.msgIndex = String(idx);

    let reasoningBlock = null;
    let reasoningPre = null;
    if (m.reasoning) {
      reasoningBlock = document.createElement("details");
      reasoningBlock.className = "thinking-block";
      const summary = document.createElement("summary");
      summary.textContent = "Мышление модели";
      reasoningPre = document.createElement("pre");
      reasoningPre.textContent = m.reasoning;
      reasoningBlock.append(summary, reasoningPre);
      div.append(reasoningBlock);
    }

    if (Array.isArray(m.images)) {
      const files = document.createElement("div");
      files.className = "msg-files";
      m.images.forEach((src, i) => {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "file-chip";
        const label = Array.isArray(m.imageNames) ? (m.imageNames[i] || "image.jpg") : "image.jpg";
        chip.textContent = "📎 " + label;
        chip.addEventListener("click", () => openImageViewer(src, label));
        files.append(chip);
      });
      div.append(files);
    }

    const text = document.createElement("span");
    text.className = "msg-text";
    text.innerHTML = renderMarkdown(m.text || "");
    div.append(text);

    const meta = document.createElement("div");
    meta.className = "msg-meta";
    const time = document.createElement("span");
    time.className = "msg-time";
    if (m.pending) {
      time.classList.add("msg-pending-dots");
      time.innerHTML = '<span></span><span></span><span></span>';
    } else {
      time.textContent = fmtTime(m.at);
    }
    meta.append(time);

    let copyBtn = null;
    if (m.role === "assistant") {
      const actions = document.createElement("div");
      actions.className = "msg-actions";
      copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "msg-action";
      copyBtn.textContent = "Копировать";
      copyBtn.style.display = m.pending ? "none" : "";
      copyBtn.addEventListener("click", async () => {
        const ok = await copyText(m.text || "");
        copyBtn.textContent = ok ? "Скопировано" : "Не вышло";
        setTimeout(() => (copyBtn.textContent = "Копировать"), 1200);
      });
      actions.append(copyBtn);
      meta.append(actions);
    }

    div.append(meta);

    if (Array.isArray(m.actions) && m.actions.length) {
      const row = document.createElement("div");
      row.className = "tool-actions";
      m.actions.forEach((label) => {
        const chip = document.createElement("span");
        chip.className = "tool-action";
        chip.textContent = label;
        row.append(chip);
      });
      div.append(row);
    }

    return { div, text, time, copyBtn, meta, reasoningBlock, reasoningPre };
  }

  function renderMessages() {
    const chat = activeChat();
    const box = document.getElementById("messages");
    box.querySelectorAll(".msg").forEach((el) => el.remove());
    if (!chat) return;

    chat.messages.forEach((m, i) => {
      box.append(createBubble(m, i).div);
    });
    box.scrollTop = box.scrollHeight;
  }

  function isNearBottom(box) {
    return box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  }

  function addMessage(chatId, role, text, extra = {}) {
    const chat = state.chats.find((c) => c.id === chatId);
    if (!chat) return;
    const msg = { role, text, at: new Date().toISOString(), ...extra };
    chat.messages.push(msg);
    chat.updatedAt = new Date().toISOString();

    if (chat.title === "Новый чат" && role === "user") {
      const t = (text || "").trim().replace(/\s+/g, " ");
      chat.title = t.length > 28 ? t.slice(0, 28).trimEnd() + "…" : (t || "Изображение" || "Новый чат");
      document.getElementById("chat-title").textContent = chat.title;
    }
    saveState();
    return msg;
  }

  function providerReady() {
    const p = state.settings.provider;
    return Boolean(p.baseUrl && p.modelId);
  }

  function compressImage(file, maxDim = 1280, quality = 0.82) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        URL.revokeObjectURL(url);
        let { width, height } = img;
        const scale = Math.min(1, maxDim / Math.max(width, height));
        width = Math.round(width * scale);
        height = Math.round(height * scale);
        const canvas = document.createElement("canvas");
        canvas.width = width; canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Не удалось прочитать изображение")); };
      img.src = url;
    });
  }

  function setPendingImage(dataUrl, name) {
    pendingImage = dataUrl ? { dataUrl, name: name || "image" } : null;
    const box = document.getElementById("attach-preview");
    box.textContent = "";
    if (!pendingImage) { box.classList.add("hidden"); return; }
    const chip = document.createElement("span");
    chip.className = "attach-chip";
    chip.textContent = "📎 " + pendingImage.name;
    const rm = document.createElement("button");
    rm.type = "button";
    rm.className = "attach-remove";
    rm.textContent = "×";
    rm.addEventListener("click", () => setPendingImage(null));
    chip.append(rm);
    box.append(chip);
    box.classList.remove("hidden");
  }

  function setStreaming(on) {
    const btn = document.getElementById("send-btn");
    if (!btn) return;
    btn.dataset.streaming = on ? "1" : "";
    btn.classList.toggle("streaming", !!on);
    btn.title = on ? "Остановить" : "Отправить";
    btn.setAttribute("aria-label", on ? "Остановить" : "Отправить");
    btn.innerHTML = on
      ? '<svg viewBox="0 0 24 24"><rect x="7" y="7" width="10" height="10" rx="2"/></svg>'
      : '<svg viewBox="0 0 24 24"><path d="M4 12 20 4l-4 16-4-7-8-1Z"/></svg>';
  }

  function sendMessage(text) {
    const chat = activeChat();
    const trimmed = (text || "").trim();
    if (!chat || (!trimmed && !pendingImage)) return;

    const images = pendingImage ? [pendingImage.dataUrl] : [];
    const imageNames = pendingImage ? [pendingImage.name] : [];
    addMessage(chat.id, "user", trimmed || "[Изображение]", images.length ? { images, imageNames } : {});
    setPendingImage(null);
    renderMessages();

    if (providerReady()) {
      streamAssistantReply(chat).catch((e) => {
        addMessage(chat.id, "assistant", "Ошибка подключения: " + e.message);
        renderMessages();
      });
      return;
    }

    const model = modelById(state.settings.modelId);
    setTimeout(() => {
      const reply =
        `Это демо-ответ. Модель «${model.name}» пока не подключена. ` +
        `Откройте Настройки → «Провайдер и API-ключ», чтобы подключить настоящую модель.`;
      addMessage(chat.id, "assistant", reply);
      renderMessages();
    }, 500);
  }

  async function loadRules() {
    // Приоритет: отключено пользователем > override в приложении > AGENTS.md > rules.md
    if (state.settings.rulesDisabled) {
      rulesText = "";
      rulesSource = "";
      return;
    }
    const override = (state.settings.rulesOverride || "").trim();
    if (override) {
      rulesText = override;
      rulesSource = "override";
      return;
    }
    for (const name of ["./AGENTS.md", "./rules.md"]) {
      try {
        const res = await fetch(name, { cache: "no-store" });
        if (!res.ok) continue;
        rulesText = (await res.text()).trim();
        rulesSource = name.replace("./", "");
        return;
      } catch (e) {
        console.warn("Не удалось загрузить " + name + ":", e);
      }
    }
    rulesText = "";
    rulesSource = "";
  }

  function hasNative() {
    return typeof window.ZilerNative !== "undefined";
  }

  function toolRulesText() {
    return (folderUri && hasNative()) ? TOOL_RULES : "";
  }

  function initFolder() {
    try {
      if (hasNative() && typeof window.ZilerNative.getFolder === "function") {
        folderUri = window.ZilerNative.getFolder() || "";
      }
    } catch (e) {
      folderUri = "";
    }
    window.ZilerFolderChanged = (uri) => {
      folderUri = uri || "";
      if (currentScreen === "settings") renderSettings();
    };
  }

  function buildMessages(chat) {
    const messages = [];
    // Порядок: правила пользователя -> справка приложения (один раз) -> инструменты.
    if (rulesText) messages.push({ role: "system", content: rulesText });
    messages.push({ role: "system", content: BUILTIN_RULES });
    const tools = toolRulesText();
    if (tools) messages.push({ role: "system", content: tools });
    // Режим (план/билд) нужен только на текущий ход, поэтому дописываем его
    // лишь к последнему сообщению пользователя, а не к каждому в истории.
    const modeText = modeRulesText(chat);
    let lastUser = -1;
    chat.messages.forEach((m, i) => { if (m.role === "user") lastUser = i; });
    chat.messages.forEach((m, i) => {
      const tail = (modeText && i === lastUser) ? "\n\n" + modeText : "";
      if (m.role === "user") {
        if (Array.isArray(m.images) && m.images.length) {
          const content = [];
          const text = ((m.text && m.text !== "[Изображение]") ? m.text : "Что на изображении?") + tail;
          content.push({ type: "text", text });
          for (const src of m.images) content.push({ type: "image_url", image_url: { url: src } });
          messages.push({ role: "user", content });
        } else {
          messages.push({ role: "user", content: (m.text || "") + tail });
        }
      } else if (m.role === "assistant") {
        if (m.text) messages.push({ role: "assistant", content: m.text }); // пустые не отправляем
      }
    });
    return messages;
  }

  // Ищем сбалансированные JSON-объекты с полем "tool" — model может обернуть
  // их в ```json, а может вывести просто так. Всё остальное оставляем как текст.
  function extractToolCalls(text) {
    if (!toolRulesText()) return []; // папка не выбрана — это обычный текст, не вызовы
    const found = [];
    let i = 0;
    while (i < text.length) {
      if (text[i] !== "{") { i++; continue; }
      let depth = 0, inStr = false, esc = false, end = -1;
      for (let j = i; j < text.length; j++) {
        const ch = text[j];
        if (inStr) {
          if (esc) esc = false;
          else if (ch === "\\") esc = true;
          else if (ch === '"') inStr = false;
          continue;
        }
        if (ch === '"') { inStr = true; continue; }
        if (ch === "{") depth++;
        else if (ch === "}") {
          depth--;
          if (depth === 0) { end = j; break; }
        }
      }
      if (end < 0) break;
      const raw = text.slice(i, end + 1);
      try {
        const obj = JSON.parse(raw);
        if (obj && typeof obj === "object" && !Array.isArray(obj) && typeof obj.tool === "string") {
          found.push({ raw, obj });
          i = end + 1;
          continue;
        }
      } catch (e) { /* не tool-объект */ }
      i++;
    }
    return found;
  }

  function maskToolText(raw) {
    if (!toolRulesText()) return String(raw).trim();
    let s = raw;
    for (const call of extractToolCalls(s)) s = s.replace(call.raw, " ");
    // Прячем незакрытый блок, который только начал выводиться
    const markers = [s.lastIndexOf('{"tool"'), s.lastIndexOf("```json")];
    const start = Math.max.apply(null, markers);
    if (start >= 0 && s.slice(start).indexOf("}") < 0) s = s.slice(0, start);
    return s.replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
  }

  function toolLabel(call) {
    const raw = String(call.tool || "").toLowerCase().replace(/[-_\s]/g, "");
    if (raw === "write" || raw === "writefile" || raw === "savefile") return "Создала/изменила файл";
    if (raw === "mkdir" || raw === "createdir" || raw === "makedir") return "Создала папку";
    if (raw === "delete" || raw === "deletefile" || raw === "rm" || raw === "remove") return "Удалила файл";
    if (raw === "list" || raw === "listfiles" || raw === "listdir" || raw === "read" || raw === "readfile") return "Посмотрела файлы";
    if (raw === "phone") return "Управление телефоном";
    if (raw === "command" || raw === "cmd" || raw === "run") return "Выполнила команду";
    return "Выполнила действие: " + raw;
  }

  async function runTool(call) {
    const rawTool = String(call.tool || "").trim().toLowerCase().replace(/[-_\s]/g, "");
    const tool = TOOL_ALIASES[rawTool] || rawTool;
    const path = String(call.path == null ? "" : call.path);
    const base = location.origin.replace(/\/+$/, "");

    if (tool === "phone") {
      const action = String(call.action || "");
      const value = String(call.value == null ? "" : call.value);
      const allowed = ["open_url", "open_app", "dial", "sms"];
      if (!allowed.includes(action)) return "[phone] неизвестное действие. Разрешены: " + allowed.join(", ");
      const why = action === "sms" ? "Отправить SMS?" : action === "dial" ? "Открыть набор номера?" : "Открыть на телефоне?";
      const ok = await askConfirm(why + "\n\n" + value);
      if (!ok) return "[phone] пользователь отказал";
      if (!hasNative() || typeof window.ZilerNative.phoneAction !== "function") {
        return "[phone] недоступно вне APK ZilerCode";
      }
      try {
        return "[phone] " + window.ZilerNative.phoneAction(action, value);
      } catch (e) {
        return "[phone] ошибка: " + e.message;
      }
    }

    if ((tool === "write" || tool === "mkdir" || tool === "delete") && !path.replace(/[\\/]+/g, "").trim()) {
      return "[" + tool + "] ошибка: нужен непустой путь внутри папки.";
    }
    if (tool === "delete") {
      const okDel = await askConfirm("Удалить из выбранной папки?\n\n" + path);
      if (!okDel) return "[delete] пользователь отказал";
    }
    if (!(await ensureNetwork())) return "[" + tool + "] ошибка: нет соединения. Действие НЕ выполнено, результат не выдуман.";
    try {
      let url, options;
      if (tool === "list" || tool === "read") {
        url = base + "/fs/" + tool + "?path=" + encodeURIComponent(path);
        options = { method: "GET" };
      } else if (tool === "write" || tool === "mkdir" || tool === "delete") {
        url = base + "/fs/" + tool;
        const payload = { path };
        if (tool === "write") payload.content = String(call.content == null ? "" : call.content);
        options = {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        };
      } else {
        return "[" + rawTool + "] неизвестный инструмент. Доступны: list, read, write, mkdir, delete.";
      }
      const signal = currentAbort ? currentAbort.signal : undefined;
      const res = await fetch(url, { ...options, signal });
      const text = await res.text().catch(() => "");
      let data;
      try { data = JSON.parse(text); } catch (e) { data = { raw: text.slice(0, 500) }; }
      return "[" + tool + "] " + JSON.stringify({ ok: res.ok, ...(data && typeof data === "object" ? data : { result: data }) });
    } catch (e) {
      return "[" + tool + "] ошибка: " + (e && e.message ? e.message : String(e));
    }
  }

  function deltaCompact(chunk) {
    return chunk?.choices?.[0]?.delta?.content || "";
  }

  function updateCtxChip(usage) {
    const el = document.getElementById("ctx-chip");
    if (!el) return;
    if (!usage) { return; }
    const total = usage.total_tokens || ((usage.prompt_tokens || 0) + (usage.completion_tokens || 0));
    const prompt = usage.prompt_tokens;
    const m = modelById(state.settings.modelId);
    const fmt = (n) => n >= 1000000 ? (n / 1000000).toFixed(1).replace(/\.0$/, "") + "M" : n >= 1000 ? (n / 1000).toFixed(1).replace(/\.0$/, "") + "k" : String(n);
    if (total) {
      const limit = m && m.ctx && m.ctx !== "—" ? m.ctx : "";
      el.textContent = limit ? `контекст: ${fmt(prompt || total)}/${limit}` : `контекст: ${fmt(total)} токенов`;
    }
  }

  async function requestCompletion(messages, hooks) {
    if (!(await ensureNetwork())) throw new Error("Нет соединения с консолью");
    const prov = state.settings.provider;
    const base = prov.baseUrl.replace(/\/+$/, "");
    const external = prov.preset === "gemini" || prov.preset === "openrouter";
    const payload = {
      model: prov.modelId,
      messages,
      stream: !external,
    };
    if (!external) payload.stream_options = { include_usage: true };
    if (external) {
      payload.provider = prov.preset;
      payload.apiKey = prov.apiKey;
    } else {
      const effort = (state.settings.reasoningLevel || "").trim();
      if (effort) payload.reasoningEffort = effort;
    }
    const bodyText = JSON.stringify(payload);
    setActivity("Отправляется запрос...", bodyText.length, 0);
    const res = await fetch((external ? location.origin + "/ext" : base) + "/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(prov.apiKey && !external ? { Authorization: "Bearer " + prov.apiKey } : {}),
      },
      body: bodyText,
      signal: currentAbort.signal,
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      setActivity("Ошибка запроса", bodyText.length, body.length);
      throw new Error(`HTTP ${res.status}${body ? " — " + body.slice(0, 160) : ""}`);
    }

    if (hooks.onResponse) hooks.onResponse();

    const contentType = res.headers.get("content-type") || "";
    let text = "", reasoning = "", usage = null;
    const emit = (kind, delta) => {
      if (!delta) return;
      if (kind === "reasoning") {
        reasoning += delta;
        if (hooks.onReasoning) hooks.onReasoning(delta);
      } else {
        text += delta;
        if (hooks.onText) hooks.onText(delta);
      }
    };

    let complete = contentType.includes("application/json");
    if (!res.body || complete) {
      const data = await res.json();
      if (data.usage) usage = data.usage;
      const m = data.choices?.[0]?.message || {};
      emit("reasoning", m.reasoning_content || m.reasoning || m.thinking || "");
      emit("text", m.content || data.choices?.[0]?.text || "");
    } else {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength) {
          setActivity("Ответ приходит...", traffic.up, traffic.down + value.byteLength);
          if (hooks.onBytes) hooks.onBytes(value.byteLength);
        }
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop();
        for (const line of lines) {
          const t = line.trim();
          if (!t.startsWith("data:")) continue;
          const payload = t.slice(5).trim();
          if (payload === "[DONE]") { complete = true; continue; }
          if (!payload) continue;
          try {
            const chunk = JSON.parse(payload);
            if (chunk.usage) usage = chunk.usage;
            if (chunk.event === "compact") {
              showToast("Сжатие контекста выполнено");
              const ctx = document.getElementById("ctx-chip");
              if (ctx) ctx.textContent = "контекст: сжат";
              if (hooks.onEvent) hooks.onEvent("compact");
              continue;
            }
            const delta = chunk.choices?.[0]?.delta || {};
            const r = delta.reasoning_content || delta.reasoning || delta.thinking;
            const c = delta.content;
            if (r) emit("reasoning", r);
            if (c) emit("text", c);
            if (chunk.choices?.[0]?.finish_reason) complete = true;
            if ((r || c) && hooks.onProgress) hooks.onProgress();
          } catch (e) { /* неполный кусок */ }
        }
      }
    }
    // Обрыв соединения без финального chunk != готовый ответ.
    if (!complete && !(currentAbort && currentAbort.signal.aborted)) {
      setActivity("Ответ оборвался", traffic.up, traffic.down);
      throw new Error("Ответ оборвался — сервер не подтвердил конец. Повторите запрос.");
    }
    setActivity("Готово", traffic.up, traffic.down);
    updateCtxChip(usage);
    return { text, reasoning, usage };
  }

  async function runToolLoop(chat, messages) {
    const MAX_STEPS = 8;
    const box = document.getElementById("messages");

    for (let step = 0; step < MAX_STEPS; step++) {
      let msg = null, bubble = null;
      const reply = await requestCompletion(messages, {
        onResponse: () => {
          msg = { role: "assistant", text: "", reasoning: "", actions: [], pending: true, at: new Date().toISOString() };
          chat.messages.push(msg);
          bubble = createBubble(msg, chat.messages.length - 1);
          bubble.reasoningBlock = null;
          box.append(bubble.div);
          setActivity("Нейросеть в работе...", traffic.up, traffic.down);
          box.scrollTop = box.scrollHeight;
        },
        onReasoning: (delta) => {
          msg.reasoning += delta;
          const panel = document.getElementById("live-reasoning");
          const pre = document.getElementById("live-reasoning-text");
          panel.classList.remove("hidden");
          pre.textContent = msg.reasoning;
          pre.scrollTop = pre.scrollHeight;
        },
        onText: (delta) => {
          msg.text += delta;
          if (msg.pending) { msg.pending = false; setBubblePending(bubble, false, msg.at); }
          setBubbleText(bubble, maskToolText(msg.text));
        },
        onProgress: () => {
          if (isNearBottom(box)) box.scrollTop = box.scrollHeight;
        },
      });

      msg.reasoning = reply.reasoning;
      const calls = extractToolCalls(reply.text);
      const visible = maskToolText(reply.text);
      msg.pending = false;
      setBubblePending(bubble, false, msg.at);

      document.getElementById("live-reasoning").classList.add("hidden");
      if (msg.reasoning && !bubble.reasoningBlock) {
        const block = document.createElement("details");
        block.className = "thinking-block";
        const summary = document.createElement("summary");
        summary.textContent = "Мышление модели";
        const pre = document.createElement("pre");
        pre.textContent = msg.reasoning;
        block.append(summary, pre);
        bubble.div.insertBefore(block, bubble.div.firstChild);
      }

      if (!calls.length) {
        msg.text = visible || (msg.reasoning ? "Ответ пустой. Мышление выше — в нём иногда есть суть." : "(пустой ответ)");
        setBubbleText(bubble, msg.text);
        if (bubble.reasoningBlock) bubble.reasoningBlock.open = !visible && !!msg.reasoning ? true : false;
        chat.updatedAt = new Date().toISOString();
        saveState();
        renderChats();
        return;
      }

      msg.text = visible || "Выполняю действие с файлами…";
      setBubbleText(bubble, msg.text);
      msg.actions = calls.map((c) => toolLabel(c.obj));
      const chips = document.createElement("div");
      chips.className = "tool-actions";
      msg.actions.forEach((label) => {
        const chip = document.createElement("span");
        chip.className = "tool-action";
        chip.textContent = label;
        chips.append(chip);
      });
      bubble.div.append(chips);
      if (bubble.reasoningBlock) bubble.reasoningBlock.open = false;
      chat.updatedAt = new Date().toISOString();
      saveState();
      renderChats();

      const results = [];
      for (const call of calls) {
        if (currentAbort && currentAbort.signal.aborted) break;
        results.push(await runTool(call.obj));
      }
      messages.push({ role: "assistant", content: reply.text });
      messages.push({
        role: "user",
        content: "Результаты выполнения инструментов (пользователю не показывать дословно):\n" + results.join("\n"),
      });
    }

    addMessage(chat.id, "assistant", "Достигнут лимит шагов работы с файлами. Остановился, чтобы не зациклиться.");
    saveState();
    renderMessages();
  }

  async function streamAssistantReply(chat) {
    const messages = buildMessages(chat);
    currentAbort = new AbortController();
    setStreaming(true);
    try {
      await runToolLoop(chat, messages);
    } catch (e) {
      const lastA = chat.messages[chat.messages.length - 1];
      if (lastA && lastA.role === "assistant" && lastA.pending) lastA.pending = false;
      if (lastA && lastA.role === "assistant" && !lastA.text && !lastA.reasoning
          && !(lastA.actions && lastA.actions.length) && !(e && e.name === "AbortError")) {
        chat.messages.pop(); // пустой «призрак» не оставляем в истории
      }
      if (e && e.name === "AbortError") {
        const last = chat.messages[chat.messages.length - 1];
        if (last && last.role === "assistant") {
          if (!last.text) last.text = "(остановлено)";
          saveState();
          renderMessages();
        }
      } else {
        if (/соединен|оборв|network|failed|fetch/i.test(e.message || "")) {
          netOnline = false;
          updateNetBanner(true);
        }
        const last = chat.messages[chat.messages.length - 1];
        if (last && last.role === "assistant" && last.text) {
          last.text += "\n\n[Соединение прервано — ответ может быть неполным]";
          saveState();
          renderMessages();
        } else {
          addMessage(chat.id, "assistant", "Ошибка подключения: " + e.message);
          renderMessages();
        }
      }
    } finally {
      currentAbort = null;
      setStreaming(false);
    }
  }

  /* ---------- Настройки ---------- */

  function renderSettings() {
    document.getElementById("model-value").textContent =
      modelById(state.settings.modelId).name;

    const p = state.settings.provider;
    let provText = "Не подключено — демо-ответы";
    if (p.baseUrl && p.modelId) {
      let host = p.baseUrl;
      try { host = new URL(p.baseUrl).host; } catch { /* оставляем как есть */ }
      provText = `${host} · ${p.modelId}`;
    }
    document.getElementById("provider-value").textContent = provText;

    const rulesLabel = state.settings.rulesOverride.trim()
      ? `Свои правила · в приложении · ${rulesText.length} симв.`
      : (rulesSource ? `Из ${rulesSource} · ${rulesText.length} симв.` : "Нет пользовательских правил");
    document.getElementById("rules-value").textContent = rulesLabel;

    let folderLabel = "Не выбрана";
    if (folderUri) {
      try {
        const u = new URL(folderUri);
        const parts = u.pathname.split("/").filter(Boolean);
        folderLabel = parts.length ? decodeURIComponent(parts[parts.length - 1]) : "Корень хранилища";
      } catch (e) {
        folderLabel = "Выбрана";
      }
    }
    document.getElementById("folder-value").textContent = folderLabel;


    document.querySelectorAll("#theme-seg button").forEach((b) => {
      b.classList.toggle("active", b.dataset.themeVal === state.settings.theme);
    });
  }

  /* ---------- Правила ---------- */

  function rulesStatusText() {
    if (state.settings.rulesDisabled) return "Пользовательские правила отключены. Системные инструкции ZilerCode всё равно применяются скрыто.";
    if (state.settings.rulesOverride.trim()) return "Источник: сохранено в приложении. Системные инструкции ZilerCode добавляются отдельно и скрыто.";
    if (rulesSource) return `Источник: ${rulesSource}. Системные инструкции ZilerCode добавляются отдельно и скрыто.`;
    return "Пользовательских правил нет. Системные инструкции ZilerCode всё равно применяются скрыто.";
  }

  function openRulesModal() {
    document.getElementById("rules-text").value = state.settings.rulesDisabled
      ? ""
      : (state.settings.rulesOverride.trim() || rulesText || "");
    const status = document.getElementById("rules-status");
    status.textContent = rulesStatusText();
    status.className = "prov-status";
    document.getElementById("rules-modal").classList.remove("hidden");
  }

  function closeRulesModal() {
    document.getElementById("rules-modal").classList.add("hidden");
  }

  function openApiGuideModal() {
    document.getElementById("api-guide-modal").classList.remove("hidden");
  }

  function closeApiGuideModal() {
    document.getElementById("api-guide-modal").classList.add("hidden");
  }

  async function saveRules() {
    const text = document.getElementById("rules-text").value;
    state.settings.rulesOverride = text;
    state.settings.rulesDisabled = !text.trim();
    saveState();
    await loadRules();
    renderSettings();
    const status = document.getElementById("rules-status");
    status.textContent = text.trim()
      ? "Сохранено. Модель будет использовать эти правила."
      : "Пусто: пользовательские правила отключены. Системные инструкции ZilerCode остались.";
    status.className = "prov-status ok";
  }

  async function resetRules() {
    state.settings.rulesOverride = "";
    state.settings.rulesDisabled = false;
    saveState();
    await loadRules();
    renderSettings();
    document.getElementById("rules-text").value = rulesText || "";
    const status = document.getElementById("rules-status");
    status.textContent = rulesSource
      ? `Сброшено к файлу ${rulesSource}.`
      : "Override убран, файл правил не найден.";
    status.className = "prov-status" + (rulesSource ? " ok" : " err");
  }

  async function clearRules() {
    state.settings.rulesOverride = "";
    state.settings.rulesDisabled = true;
    saveState();
    await loadRules();
    renderSettings();
    document.getElementById("rules-text").value = "";
    const status = document.getElementById("rules-status");
    status.textContent = "Пользовательские правила очищены. Системные инструкции ZilerCode остались.";
    status.className = "prov-status ok";
  }

  /* ---------- Провайдер ---------- */

  function updateGeminiHelp() {
    const preset = document.getElementById("prov-preset").value;
    document.getElementById("gemini-help").classList.toggle("hidden", preset !== "gemini");
  }

  function clearProvModels() {
    const box = document.getElementById("prov-models");
    box.textContent = "";
    box.classList.add("hidden");
  }

  function openProviderModal() {
    const p = state.settings.provider;
    document.getElementById("prov-preset").value = p.preset || "openrouter";
    document.getElementById("prov-base").value = p.baseUrl || "";
    document.getElementById("prov-key").value = p.apiKey || "";
    document.getElementById("prov-model").value = p.modelId || "";
    const status = document.getElementById("prov-status");
    status.textContent = "";
    status.className = "prov-status";
    clearProvModels();
    updateGeminiHelp();
    document.getElementById("provider-modal").classList.remove("hidden");
  }

  function closeProviderModal() {
    document.getElementById("provider-modal").classList.add("hidden");
  }

  function applyPreset(name) {
    const preset = PRESETS[name] || PRESETS.custom;
    document.getElementById("prov-base").value = preset.baseUrl;
    document.getElementById("prov-model").value = preset.modelId;
    const status = document.getElementById("prov-status");
    status.textContent = "";
    status.className = "prov-status";
    clearProvModels();
    updateGeminiHelp();
  }

  function saveProvider() {
    state.settings.provider = {
      preset: document.getElementById("prov-preset").value,
      baseUrl: document.getElementById("prov-base").value.trim(),
      apiKey: document.getElementById("prov-key").value.trim(),
      modelId: document.getElementById("prov-model").value.trim(),
    };
    saveState();
    renderSettings();
    closeProviderModal();
  }

  function clearProvider() {
    state.settings.provider = {
      preset: "openrouter",
      baseUrl: "",
      apiKey: "",
      modelId: "",
    };
    saveState();
    renderSettings();
    closeProviderModal();
  }

  async function testProvider() {
    const status = document.getElementById("prov-status");
    const base = document.getElementById("prov-base").value.trim().replace(/\/+$/, "");
    const key = document.getElementById("prov-key").value.trim();

    status.textContent = "Проверяю…";
    status.className = "prov-status";

    try {
      const res = await fetch(base + "/models", {
        headers: key ? { Authorization: "Bearer " + key } : {},
      });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const ct = res.headers.get("content-type") || "";
      if (!ct.includes("json")) throw new Error("Сервер вернул " + (ct || "HTML") + " вместо JSON. Нужен Base URL с /v1.");
      const data = await res.json();
      const count = Array.isArray(data.data) ? data.data.length : 0;
      status.textContent = count
        ? `Успешно. Доступно моделей: ${count}`
        : "Сервер ответил, но список моделей пуст";
      status.classList.add("ok");
    } catch (e) {
      status.textContent = "Не удалось: " + e.message;
      status.classList.add("err");
    }
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  // Markdown: код, заголовки, списки, цитаты, таблицы, ссылки.
  function renderMarkdown(src) {
    const source = String(src || "").replace(/\r\n/g, "\n");
    const codeBlocks = [];
    let s = source.replace(/```([\w-]*)\n?([\s\S]*?)```/g, (_, lang, code) => {
      const token = "\u0000CODE" + codeBlocks.length + "\u0000";
      codeBlocks.push(
        '<div class="code-block"><div class="code-head"><span>' + escapeHtml(lang || "код") + "</span>" +
        '<button type="button" class="code-copy" data-code="' + encodeURIComponent(code) + '">Копировать</button></div>' +
        "<pre><code>" + escapeHtml(code.replace(/\n$/, "")) + "</code></pre></div>"
      );
      return token;
    });

    function inlineMd(line) {
      let t = escapeHtml(line);
      t = t.replace(/`([^`\n]+)`/g, "<code>$1</code>");
      t = t.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
      t = t.replace(/~~([^~\n]+)~~/g, "<del>$1</del>");
      t = t.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, "$1<em>$2</em>");
      t = t.replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,!?:;]|$)/g, "$1<em>$2</em>");
      t = t.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
      t = t.replace(/(^|[\s(])(https?:\/\/[^\s<]+)/g, '$1<a href="$2" target="_blank" rel="noopener noreferrer">$2</a>');
      return t.replace(/\n/g, "<br>");
    }

    const lines = s.split("\n");
    const out = [];
    const para = [];
    const flushPara = () => {
      if (!para.length) return;
      out.push("<p>" + inlineMd(para.join("\n")) + "</p>");
      para.length = 0;
    };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();
      if (/^\u0000CODE\d+\u0000$/.test(trimmed)) { flushPara(); out.push(trimmed); continue; }
      if (!trimmed) { flushPara(); continue; }

      const hm = trimmed.match(/^(#{1,6})\s+(.*)$/);
      if (hm) { flushPara(); const lvl = hm[1].length; out.push(`<h${lvl} class="md-h">${inlineMd(hm[2])}</h${lvl}>`); continue; }
      if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) { flushPara(); out.push('<hr class="md-hr">'); continue; }

      if (trimmed.startsWith(">")) {
        flushPara();
        const q = [];
        while (i < lines.length && lines[i].trim().startsWith(">")) { q.push(lines[i].trim().replace(/^>\s?/, "")); i++; }
        i--;
        out.push('<blockquote class="md-quote">' + inlineMd(q.join("\n")) + '</blockquote>');
        continue;
      }

      if (trimmed.startsWith("|") && i + 1 < lines.length && /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/.test(lines[i + 1].trim())) {
        flushPara();
        const splitRow = (r) => r.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
        const rows = [splitRow(trimmed)];
        i += 2;
        while (i < lines.length && lines[i].trim().startsWith("|")) { rows.push(splitRow(lines[i].trim())); i++; }
        i--;
        let html = '<div class="md-table-wrap"><table class="md-table"><thead><tr>';
        rows[0].forEach((c) => html += "<th>" + inlineMd(c) + "</th>");
        html += "</tr></thead><tbody>";
        for (let r = 1; r < rows.length; r++) {
          html += "<tr>";
          for (let c = 0; c < rows[0].length; c++) html += "<td>" + inlineMd(rows[r][c] || "") + "</td>";
          html += "</tr>";
        }
        html += "</tbody></table></div>";
        out.push(html);
        continue;
      }

      const ulm = line.match(/^(\s*)[-*+]\s+(.*)$/);
      const olm = line.match(/^(\s*)(\d+)[.)]\s+(.*)$/);
      if (ulm || olm) {
        flushPara();
        const ordered = !!olm;
        const startNum = ordered ? Number(olm[2]) : 1;
        const tag = ordered ? "ol" : "ul";
        const items = [];
        while (i < lines.length) {
          const m = ordered ? lines[i].match(/^(\s*)(\d+)[.)]\s+(.*)$/) : lines[i].match(/^(\s*)[-*+]\s+(.*)$/);
          if (!m) break;
          items.push(ordered ? m[3] : m[2]);
          i++;
        }
        i--;
        out.push(`<${tag} class="md-list"${ordered && startNum !== 1 ? ` start="${startNum}"` : ""}>${items.map((it) => "<li>" + inlineMd(it) + "</li>").join("")}</${tag}>`);
        continue;
      }

      para.push(line.trimEnd());
    }
    flushPara();
    return out.join("\n").replace(/\u0000CODE(\d+)\u0000/g, (_, i) => codeBlocks[Number(i)] || "");
  }

  function setBubbleText(bubble, value) {
    if (bubble && bubble.text) bubble.text.innerHTML = renderMarkdown(value);
  }

  function setBubblePending(bubble, pending, at) {
    if (!bubble || !bubble.div) return;
    bubble.div.classList.toggle("pending", !!pending);
    if (bubble.time) {
      if (pending) {
        bubble.time.classList.add("msg-pending-dots");
        bubble.time.innerHTML = '<span></span><span></span><span></span>';
      } else {
        bubble.time.classList.remove("msg-pending-dots");
        bubble.time.textContent = fmtTime(at || new Date().toISOString());
      }
    }
    if (bubble.copyBtn) bubble.copyBtn.style.display = pending ? "none" : "";
  }

  async function checkKeyModels() {
    const status = document.getElementById("prov-status");
    const base = document.getElementById("prov-base").value.trim().replace(/\/+$/, "");
    const key = document.getElementById("prov-key").value.trim();
    const box = document.getElementById("prov-models");
    const cancelBtn = document.getElementById("prov-cancel-check");
    const prog = document.getElementById("prov-progress");
    const bar = document.getElementById("prov-progress-bar");

    clearProvModels();
    if (!base) {
      status.textContent = "Сначала укажи Base URL.";
      status.className = "prov-status err";
      return;
    }

    if (modelCheckAbort) modelCheckAbort.abort();
    modelCheckAbort = new AbortController();
    const signal = modelCheckAbort.signal;
    cancelBtn.classList.remove("hidden");
    prog.classList.remove("hidden");
    bar.style.width = "0%";
    status.textContent = "Получаю список моделей…";
    status.className = "prov-status";

    const testPrompt = 'Test: если ты читаешь сообщение то просто скажи "Я ИИ"';

    async function testOne(id) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 15000);
      const onAbort = () => ctrl.abort();
      signal.addEventListener("abort", onAbort, { once: true });
      try {
        const res = await fetch(base + "/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(key ? { Authorization: "Bearer " + key } : {}),
          },
          body: JSON.stringify({
            model: id,
            messages: [{ role: "user", content: testPrompt }],
            stream: false,
            max_tokens: 50,
          }),
          signal: ctrl.signal,
        });
        if (!res.ok) return { id, ok: false };
        if (!(res.headers.get("content-type") || "").includes("json")) return { id, ok: false };
        const data = await res.json();
        const text = (data.choices?.[0]?.message?.content || data.choices?.[0]?.text || "").toLowerCase();
        return { id, ok: text.includes("я ии") };
      } catch {
        return { id, ok: false, aborted: signal.aborted };
      } finally {
        clearTimeout(timer);
        signal.removeEventListener("abort", onAbort);
      }
    }

    try {
      const res = await fetch(base + "/models", {
        headers: key ? { Authorization: "Bearer " + key } : {},
        signal,
      });
      if (!res.ok) {
        let detail = "HTTP " + res.status;
        try { const err = await res.json(); detail = err?.error?.message || err?.error?.status || detail; } catch {}
        throw new Error(detail);
      }
      const ct = res.headers.get("content-type") || "";
      if (!ct.includes("json")) throw new Error("Сервер вернул " + (ct || "HTML") + " вместо JSON. Нужен Base URL с /v1.");
      const data = await res.json();
      const models = Array.isArray(data.data) ? data.data : [];
      if (!models.length) {
        status.textContent = "Ключ работает, но список моделей пуст.";
        status.classList.add("ok");
        return;
      }

      const ids = models
        .map((m) => String(m.id || m.name || "").trim())
        .filter(Boolean)
        .slice(0, 30);

      const working = [];
      let done = 0;
      const queue = ids.slice();
      const concurrency = 3;

      async function worker() {
        while (queue.length && !signal.aborted) {
          const id = queue.shift();
          const r = await testOne(id);
          if (signal.aborted) break;
          done++;
          bar.style.width = Math.round((done / ids.length) * 100) + "%";
          status.textContent = `Проверяю модели: ${done}/${ids.length}… Рабочих: ${working.length}`;
          if (r.ok) working.push(r.id);
        }
      }
      await Promise.all(Array.from({ length: Math.min(concurrency, ids.length) }, worker));

      if (signal.aborted) {
        status.textContent = `Проверка отменена. Рабочих найдено: ${working.length} из ${done}.`;
        status.className = "prov-status";
      } else {
        const current = document.getElementById("prov-model").value.trim();
        working.sort((a,b)=>a.localeCompare(b)).forEach((id) => {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "prov-model-item";
          btn.innerHTML = `<span>${escapeHtml(id)}</span><span class="model-id">Ответила на тест</span>`;
          if (id === current) btn.style.borderColor = "var(--accent)";
          btn.addEventListener("click", () => {
            document.getElementById("prov-model").value = id;
            status.textContent = "Выбрана модель: " + id;
            status.className = "prov-status ok";
          });
          box.appendChild(btn);
        });

        if (working.length) {
          box.classList.remove("hidden");
          status.textContent = `Рабочих моделей: ${working.length} из ${ids.length}. Тапни, чтобы выбрать.`;
          status.classList.add("ok");
        } else {
          status.textContent = `Рабочих моделей не найдено (проверено ${ids.length}).`;
          status.classList.add("err");
        }
      }

      if (working.length && signal.aborted) {
        const current = document.getElementById("prov-model").value.trim();
        box.textContent = "";
        working.sort((a,b)=>a.localeCompare(b)).forEach((id) => {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "prov-model-item";
          btn.innerHTML = `<span>${escapeHtml(id)}</span><span class="model-id">Ответила на тест</span>`;
          if (id === current) btn.style.borderColor = "var(--accent)";
          btn.addEventListener("click", () => {
            document.getElementById("prov-model").value = id;
            status.textContent = "Выбрана модель: " + id;
            status.className = "prov-status ok";
          });
          box.appendChild(btn);
        });
        box.classList.remove("hidden");
      }
    } catch (e) {
      if (signal.aborted) {
        status.textContent = "Проверка отменена.";
        status.className = "prov-status";
      } else {
        status.textContent = "Не удалось проверить модели: " + e.message;
        status.classList.add("err");
      }
    } finally {
      cancelBtn.classList.add("hidden");
      prog.classList.add("hidden");
      bar.style.width = "0%";
      if (modelCheckAbort?.signal === signal) modelCheckAbort = null;
    }
  }

  function isExternalModel(id) {
    return (state.externalModels.gemini || []).includes(id) || (state.externalModels.openrouter || []).includes(id);
  }

  function providerForModel(id) {
    if ((state.externalModels.gemini || []).includes(id)) {
      const k = state.apiKeys.find((x) => (x.models || []).includes(id));
      if (k) return { preset: "gemini", apiKey: k.key };
    }
    if ((state.externalModels.openrouter || []).includes(id)) {
      const k = state.apiKeys.find((x) => (x.models || []).includes(id));
      if (k) return { preset: "openrouter", apiKey: k.key };
    }
    return null;
  }

  function renderModelList() {
    const list = document.getElementById("model-list");
    list.textContent = "";

    const addGroup = (title, items, external) => {
      if (!items.length) return;
      if (modelFilter === "console" && external) return;
      if (modelFilter === "gemini" && title !== "Google Gemini") return;
      const h = document.createElement("li");
      h.className = "model-group";
      h.textContent = title;
      list.append(h);
      for (const item of items) {
        const id = typeof item === "string" ? item : item.id;
        const name = typeof item === "string" ? id : (item.name || id);
        if (modelFilter === "console" && external) continue;
        if (modelFilter === "gemini" && !external) continue;
        const li = document.createElement("li");
        li.dataset.id = id;
        li.dataset.external = external ? "1" : "";
        li.classList.toggle("selected", id === state.settings.modelId);

        const left = document.createElement("span");
        left.textContent = name;
        const meta = document.createElement("span");
        meta.className = "model-meta";
        if (external) {
          meta.textContent = "внешний API · " + (providerForModel(id)?.preset || "ключ");
        } else {
          const m = MODELS.find((x) => x.id === id) || {};
          meta.textContent = `${m.ctx || "—"} контекст · ${m.vision ? "🖼" : "—"} ${m.thinking ? "🧠" : "—"}`;
        }
        left.append(meta);

        const check = document.createElement("span");
        check.className = "check";
        check.textContent = id === state.settings.modelId ? "✓" : "";

        li.append(left, check);
        list.append(li);
      }
    };

    addGroup("OpenCode Console", MODELS, false);
    addGroup("Google Gemini", state.externalModels.gemini || [], true);
    addGroup("OpenRouter", state.externalModels.openrouter || [], true);
  }

  function openModelModal() {
    renderModelList();
    document.getElementById("model-modal").classList.remove("hidden");
  }

  function closeModelModal() {
    document.getElementById("model-modal").classList.add("hidden");
    document.getElementById("caps-panel").classList.add("hidden");
  }

  function openKeysModal() {
    document.getElementById("key-value").value = "";
    document.getElementById("key-status").textContent = "";
    document.getElementById("key-status").className = "prov-status";
    document.getElementById("keys-modal").classList.remove("hidden");
  }

  function closeKeysModal() {
    document.getElementById("keys-modal").classList.add("hidden");
  }

  async function fetchProviderModels(provider, key) {
    const res = await fetch(location.origin + "/ext/models", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider, apiKey: key }),
    });
    const text = await res.text().catch(() => "");
    let data;
    try { data = JSON.parse(text); } catch { throw new Error("Сервер вернул не JSON: " + text.slice(0, 120)); }
    if (!res.ok) throw new Error(data?.error?.message || ("HTTP " + res.status));
    return (Array.isArray(data.data) ? data.data : [])
      .map((m) => String(m.id || m.name || "").trim())
      .filter(Boolean)
      .slice(0, 40);
  }

  async function addApiKey() {
    const status = document.getElementById("key-status");
    const provider = document.getElementById("key-provider").value;
    const key = document.getElementById("key-value").value.trim();
    status.className = "prov-status";
    if (!key) { status.textContent = "Вставьте API-ключ."; status.classList.add("err"); return; }
    const duplicate = state.apiKeys.find((k) => k.key === key);
    if (duplicate) {
      status.textContent = `Данный API-ключ уже есть в списке "${duplicate.provider === "gemini" ? "Google Gemini" : "OpenRouter"}" моделей`;
      status.classList.add("err");
      return;
    }
    status.textContent = "Проверяю ключ и получаю модели…";
    const prog = document.getElementById("key-progress");
    const bar = document.getElementById("key-progress-bar");
    prog.classList.remove("hidden");
    bar.style.width = "35%";
    try {
      const models = await fetchProviderModels(provider, key);
      bar.style.width = "100%";
      if (!models.length) throw new Error("Ключ работает, но список моделей пуст");
      state.apiKeys.push({ provider, key, models });
      state.externalModels[provider] = Array.from(new Set([...(state.externalModels[provider] || []), ...models]));
      saveState();
      status.textContent = `Добавлено моделей: ${models.length}. Они появились в списке моделей.`;
      status.classList.add("ok");
      renderModelList();
      setTimeout(closeKeysModal, 900);
    } catch (e) {
      status.textContent = "Не удалось добавить ключ: " + e.message;
      status.classList.add("err");
    } finally {
      prog.classList.add("hidden");
      bar.style.width = "0%";
    }
  }

  function checkAllModels() {
    modelFilter = "all";
    renderModelList();
    showToast("Показаны все модели. Проверка возможностей — в «Возможностях».");
  }

  function showCaps() {
    const panel = document.getElementById("caps-panel");
    const id = state.settings.modelId;
    const m = MODELS.find((x) => x.id === id);
    if (!m) {
      panel.textContent = "Для внешней модели («" + id + "») возможности зависят от провайдера. OpenCode Console не сообщает поддерживаемые функции для внешних ключей. Для Gemini мышление и контекст могут быть недоступны.";
    } else {
      panel.textContent = `${m.name}: изображения — ${m.vision ? "да" : "нет"}, мышление — ${m.thinking ? "да" : "нет"}, уровни мышления — ${m.levels.length ? m.levels.join(", ") : "не поддерживаются"}, контекст — ${m.ctx}.`;
    }
    panel.classList.remove("hidden");
  }

  function exportChats() {
    // Ключи в экспорт не попадают.
    const safeState = {
      ...state,
      apiKeys: (state.apiKeys || []).map((k) => ({ provider: k.provider, models: k.models })),
      settings: { ...state.settings, provider: { ...state.settings.provider, apiKey: "" } },
    };
    saveDownload(`zilercode-chats-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(safeState, null, 2), "application/json");
    showToast("Экспорт готов (без API-ключей)");
  }

  function clearChats() {
    if (!confirm("Удалить все чаты? Это нельзя отменить.")) return;
    state.chats = [];
    state.activeChatId = null;
    saveState();
    renderChats();
    alert("Все чаты удалены.");
  }

  /* ---------- События ---------- */

  function bindEvents() {
    // Нижняя навигация
    document.querySelectorAll(".bottom-nav button").forEach((b) => {
      b.addEventListener("click", () => showScreen(b.dataset.tab));
    });

    // Чаты
    document.getElementById("btn-new-chat").addEventListener("click", createChat);
    document.getElementById("chat-search").addEventListener("input", renderChats);

    document.getElementById("chat-list").addEventListener("click", (e) => {
      const item = e.target.closest(".chat-item");
      if (item) openChat(item.dataset.id);
    });

    // Чат
    document.getElementById("composer").addEventListener("submit", (e) => {
      e.preventDefault();
      if (currentAbort) {
        currentAbort.abort();
        return;
      }
      const input = document.getElementById("msg-input");
      const text = input.value;
      input.value = "";
      input.style.height = "auto";
      sendMessage(text);
    });

    const input = document.getElementById("msg-input");
    input.addEventListener("input", () => {
      input.style.height = "auto";
      input.style.height = Math.min(input.scrollHeight, 120) + "px";
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        // На телефоне Enter = новая строка, отправка кнопкой.
        if (window.matchMedia && window.matchMedia("(pointer: coarse)").matches) return;
        e.preventDefault();
        if (currentAbort) return; // Enter во время ответа больше не обрывает генерацию
        document.getElementById("composer").requestSubmit();
      }
    });

    // Кнопка «Копировать» внутри свернутого блока кода.
    document.getElementById("messages").addEventListener("click", async (e) => {
      const btn = e.target.closest(".code-copy");
      if (!btn) return;
      const ok = await copyText(decodeURIComponent(btn.dataset.code || ""));
      btn.textContent = ok ? "Скопировано" : "Не вышло";
      setTimeout(() => { btn.textContent = "Копировать"; }, 1200);
    });

    // Прикрепление изображения: label сам открывает системный picker (надёжнее на мобильных)
    document.getElementById("image-viewer-close").addEventListener("click", closeImageViewer);
    document.getElementById("image-viewer").addEventListener("click", (e) => {
      if (e.target.id === "image-viewer") closeImageViewer();
    });
    document.getElementById("img-input").addEventListener("change", async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = "";
      if (!file) return;
      try {
        const dataUrl = await compressImage(file);
        setPendingImage(dataUrl, file.name);
      } catch (err) {
        alert("Не удалось обработать изображение: " + err.message);
      }
    });

    // Файлы
    document.getElementById("btn-file-open").addEventListener("click", async () => {
      const inp = document.createElement("input");
      inp.type = "file";
      inp.accept = ".txt,.md,.json,.js,.ts,.py,.html,.css,.csv,.xml,.yml,.yaml,*/*";
      inp.onchange = () => {
        const f = inp.files && inp.files[0];
        if (!f) return;
        currentFileName = f.name;
        const r = new FileReader();
        r.onload = () => {
          document.getElementById("file-editor").value = String(r.result || "");
          document.getElementById("file-name").textContent = currentFileName;
        };
        r.readAsText(f);
      };
      inp.click();
    });
    document.getElementById("btn-file-save").addEventListener("click", () => {
      const name = currentFileName || "file.txt";
      saveDownload(name, document.getElementById("file-editor").value, "text/plain;charset=utf-8");
    });
    document.getElementById("btn-file-clear").addEventListener("click", () => {
      currentFileName = "";
      document.getElementById("file-editor").value = "";
      document.getElementById("file-name").textContent = "Файл не открыт";
    });

    // Меню чата
    document.getElementById("btn-chat-menu").addEventListener("click", () => {
      document.getElementById("chat-menu").classList.remove("hidden");
    });
    document.getElementById("menu-cancel").addEventListener("click", () => {
      document.getElementById("chat-menu").classList.add("hidden");
    });
    document.querySelector("#chat-menu .modal-backdrop").addEventListener("click", () => {
      document.getElementById("chat-menu").classList.add("hidden");
    });

    document.getElementById("menu-rename").addEventListener("click", () => {
      const chat = activeChat();
      if (!chat) return;
      const name = prompt("Название чата:", chat.title);
      if (name !== null && name.trim()) {
        chat.title = name.trim();
        saveState();
        document.getElementById("chat-title").textContent = chat.title;
        renderChats();
      }
      document.getElementById("chat-menu").classList.add("hidden");
    });

    document.getElementById("menu-export").addEventListener("click", () => {
      document.getElementById("chat-menu").classList.add("hidden");
      exportActiveChat();
    });

    document.getElementById("menu-import").addEventListener("click", () => {
      document.getElementById("chat-menu").classList.add("hidden");
      document.getElementById("import-chat-input").click();
    });

    document.getElementById("import-chat-input").addEventListener("change", async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = "";
      if (file) await importChatFromFile(file);
    });

    // Меню сообщения
    document.getElementById("msg-menu-cancel").addEventListener("click", closeMsgMenu);
    document.querySelector("#msg-menu .modal-backdrop").addEventListener("click", closeMsgMenu);
    document.getElementById("msg-menu-copy").addEventListener("click", async () => {
      const chat = activeChat();
      const m = chat && chat.messages[msgMenuIndex];
      closeMsgMenu();
      if (!m) return;
      const ok = await copyText(m.text || m.reasoning || "");
      showToast(ok ? "Скопировано" : "Не удалось скопировать");
    });
    document.getElementById("msg-menu-retry").addEventListener("click", async () => {
      const idx = msgMenuIndex;
      closeMsgMenu();
      if (idx >= 0) await retryMessageAt(idx);
    });
    document.getElementById("msg-menu-delete").addEventListener("click", () => {
      const idx = msgMenuIndex;
      closeMsgMenu();
      if (idx >= 0) deleteMessageAt(idx);
    });

    const msgBox = document.getElementById("messages");
    const clearMsgLongPress = () => { if (msgLongPressTimer) { clearTimeout(msgLongPressTimer); msgLongPressTimer = null; } };
    msgBox.addEventListener("touchstart", (e) => {
      const msgEl = e.target.closest(".msg");
      if (!msgEl || !msgBox.contains(msgEl)) return;
      if (e.target.closest("button,a,select,input,textarea,.code-copy")) return;
      clearMsgLongPress();
      const touch = e.touches[0];
      const startX = touch.clientX, startY = touch.clientY;
      msgLongPressTimer = setTimeout(() => {
        msgLongPressTimer = null;
        const idx = Number(msgEl.dataset.msgIndex);
        if (!Number.isNaN(idx)) openMsgMenu(idx);
      }, 450);
      const move = (ev) => {
        const t = ev.touches[0];
        if (!t) return;
        if (Math.abs(t.clientX - startX) > 10 || Math.abs(t.clientY - startY) > 10) clearMsgLongPress();
      };
      const end = () => { clearMsgLongPress(); msgBox.removeEventListener("touchmove", move); msgBox.removeEventListener("touchend", end); msgBox.removeEventListener("touchcancel", end); };
      msgBox.addEventListener("touchmove", move, { passive: true });
      msgBox.addEventListener("touchend", end);
      msgBox.addEventListener("touchcancel", end);
    }, { passive: true });
    msgBox.addEventListener("contextmenu", (e) => {
      const msgEl = e.target.closest(".msg");
      if (!msgEl) return;
      e.preventDefault();
      const idx = Number(msgEl.dataset.msgIndex);
      if (!Number.isNaN(idx)) openMsgMenu(idx);
    });

    document.getElementById("menu-delete").addEventListener("click", () => {
      const chat = activeChat();
      document.getElementById("chat-menu").classList.add("hidden");
      if (!chat) return;
      if (confirm(`Удалить чат «${chat.title}»?`)) deleteChat(chat.id);
    });

    // Тема
    document.getElementById("theme-seg").addEventListener("click", (e) => {
      const btn = e.target.closest("button");
      if (!btn) return;
      state.settings.theme = btn.dataset.themeVal;
      saveState();
      applyTheme();
    });

    // Модель
    document.getElementById("row-model").addEventListener("click", openModelModal);
    document.getElementById("model-close").addEventListener("click", closeModelModal);
    document.querySelector("#model-modal .modal-backdrop").addEventListener("click", closeModelModal);

    document.getElementById("model-list").addEventListener("click", (e) => {
      const li = e.target.closest("li[data-id]");
      if (!li) return;
      const id = li.dataset.id;
      state.settings.modelId = id;
      const ext = providerForModel(id);
      if (ext) {
        state.settings.provider = {
          preset: ext.preset,
          baseUrl: location.origin + "/ext",
          apiKey: ext.apiKey,
          modelId: id,
        };
      } else {
        state.settings.provider = {
          preset: "localconsole",
          baseUrl: location.origin + "/v1",
          apiKey: "",
          modelId: id,
        };
      }
      saveState();
      renderSettings();
      renderModelList();
      const chip = document.getElementById("btn-model-chat");
      if (chip) chip.textContent = "Модель: " + modelById(id).name;
      closeModelModal();
    });

    // 1.0: модели / ключи / предупреждение
    document.getElementById("btn-model-chat").addEventListener("click", openModelModal);
    document.getElementById("model-check-all").addEventListener("click", checkAllModels);
    document.getElementById("model-only-console").addEventListener("click", () => {
      modelFilter = "console"; renderModelList(); showToast("Только OpenCode Console");
    });
    document.getElementById("model-only-gemini").addEventListener("click", () => {
      modelFilter = "gemini"; renderModelList(); showToast("Только Google Gemini");
    });
    document.getElementById("model-caps").addEventListener("click", showCaps);
    document.getElementById("model-add-key").addEventListener("click", openKeysModal);
    document.getElementById("key-add").addEventListener("click", addApiKey);
    document.getElementById("key-close").addEventListener("click", closeKeysModal);
    document.querySelector("#keys-modal .modal-backdrop").addEventListener("click", closeKeysModal);

    document.getElementById("row-warning").addEventListener("click", () => {
      document.getElementById("warning-modal").classList.remove("hidden");
    });
    document.getElementById("drawer-warning").addEventListener("click", () => {
      closeDrawer();
      document.getElementById("warning-modal").classList.remove("hidden");
    });
    document.getElementById("warning-close").addEventListener("click", () => {
      document.getElementById("warning-modal").classList.add("hidden");
    });
    document.querySelector("#warning-modal .modal-backdrop").addEventListener("click", () => {
      document.getElementById("warning-modal").classList.add("hidden");
    });

    // Ящик (свайп вправо открыть, свайп влево закрыть)
    document.getElementById("btn-drawer").addEventListener("click", openDrawer);
    document.getElementById("drawer-chats").addEventListener("click", () => { closeDrawer(); showScreen("chats"); });
    document.getElementById("drawer-new-chat").addEventListener("click", () => { closeDrawer(); createChat(); });
    document.getElementById("drawer-settings").addEventListener("click", () => { closeDrawer(); showScreen("settings"); });
    document.getElementById("drawer-export").addEventListener("click", () => { closeDrawer(); exportChats(); });
    document.getElementById("drawer-clear").addEventListener("click", () => { closeDrawer(); clearChats(); });
    document.querySelector("#drawer .drawer-backdrop").addEventListener("click", closeDrawer);

    const chatArea = document.getElementById("screen-chat");
    chatArea.addEventListener("touchstart", (e) => {
      const t = e.changedTouches[0];
      touchStart = { x: t.clientX, y: t.clientY };
    }, { passive: true });
    chatArea.addEventListener("touchend", (e) => {
      if (!touchStart) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - touchStart.x;
      const dy = Math.abs(t.clientY - touchStart.y);
      if (dx > 80 && dy < 60 && touchStart.x < 110) openDrawer();
      touchStart = null;
    }, { passive: true });

    const drawer = document.getElementById("drawer");
    let drawerTouchStart = null;
    drawer.addEventListener("touchstart", (e) => {
      const t = e.changedTouches[0];
      drawerTouchStart = { x: t.clientX, y: t.clientY };
    }, { passive: true });
    drawer.addEventListener("touchend", (e) => {
      if (!drawerTouchStart) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - drawerTouchStart.x;
      const dy = Math.abs(t.clientY - drawerTouchStart.y);
      if (dx < -60 && dy < 60) closeDrawer();
      drawerTouchStart = null;
    }, { passive: true });

    // Уровень мышления
    document.getElementById("reasoning-select").addEventListener("change", (e) => {
      state.settings.reasoningLevel = e.target.value;
      saveState();
      showToast(e.target.value ? "Уровень мышления: " + e.target.value : "Уровень мышления: авто");
    });

    // Режим задачи: Обычный / План / Билд
    document.getElementById("mode-select").addEventListener("change", (e) => {
      const chat = activeChat();
      if (!chat) return;
      chat.mode = e.target.value || "none";
      chat.updatedAt = new Date().toISOString();
      saveState();
      const labels = { none: "Обычный", plan: "План: только задачи, без изменений", build: "Билд: выполняем план" };
      showToast("Режим: " + (labels[chat.mode] || chat.mode));
    });

    // Сеть
    window.addEventListener("online", () => { netOnline = true; updateNetBanner(false); });
    window.addEventListener("offline", () => { netOnline = false; updateNetBanner(true); });

    // Папка для файлов
    document.getElementById("row-folder").addEventListener("click", () => {
      if (hasNative() && typeof window.ZilerNative.pickFolder === "function") {
        window.ZilerNative.pickFolder();
      } else {
        alert("Выбор папки доступен только внутри APK ZilerCode.");
      }
    });

    // Правила
    document.getElementById("row-rules").addEventListener("click", openRulesModal);
    document.getElementById("rules-save").addEventListener("click", saveRules);
    document.getElementById("rules-reset").addEventListener("click", resetRules);
    document.getElementById("rules-clear").addEventListener("click", clearRules);
    document.getElementById("rules-close").addEventListener("click", closeRulesModal);
    document.querySelector("#rules-modal .modal-backdrop").addEventListener("click", closeRulesModal);
    document.getElementById("row-api-guide").addEventListener("click", openApiGuideModal);
    document.getElementById("api-guide-close").addEventListener("click", closeApiGuideModal);
    document.querySelector("#api-guide-modal .modal-backdrop").addEventListener("click", closeApiGuideModal);

    // Провайдер
    document.getElementById("row-provider").addEventListener("click", openProviderModal);
    document.getElementById("prov-preset").addEventListener("change", (e) => applyPreset(e.target.value));
    document.getElementById("prov-check-models").addEventListener("click", checkKeyModels);
    document.getElementById("prov-cancel-check").addEventListener("click", () => {
      if (modelCheckAbort) modelCheckAbort.abort();
    });
    document.getElementById("prov-save").addEventListener("click", saveProvider);
    document.getElementById("prov-test").addEventListener("click", testProvider);
    document.getElementById("prov-clear").addEventListener("click", clearProvider);
    document.querySelector("#provider-modal .modal-backdrop").addEventListener("click", closeProviderModal);

    // Данные
    document.getElementById("row-export").addEventListener("click", exportChats);
    document.getElementById("row-clear").addEventListener("click", clearChats);
  }

  /* ---------- Старт ---------- */

  // Нативная кнопка «Назад»: сначала закрываем верхний слой, потом уходим на список чатов.
  // true = обработали сами, false = можно закрывать приложение.
  window.ZilerBack = () => {
    const confirmModal = document.getElementById("confirm-modal");
    if (confirmModal && !confirmModal.classList.contains("hidden")) {
      document.getElementById("confirm-no").click();
      return true;
    }
    const viewer = document.getElementById("image-viewer");
    if (viewer && !viewer.classList.contains("hidden")) { closeImageViewer(); return true; }
    const modal = document.querySelector(".modal:not(.hidden)");
    if (modal) { modal.classList.add("hidden"); return true; }
    const drawer = document.getElementById("drawer");
    if (drawer && !drawer.classList.contains("hidden")) { closeDrawer(); return true; }
    if (currentScreen !== "chats") { showScreen("chats"); return true; }
    return false;
  };

  const onViewportChange = () => {
    if (currentScreen === "chat") scrollMessagesToBottom();
  };
  window.addEventListener("resize", onViewportChange);
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", onViewportChange);
  }

  function appendStartupLog(text) {
    const pre = document.getElementById("startup-log");
    pre.textContent = (pre.textContent + "\n" + text).trim().slice(-3000);
  }

  async function waitForConsole() {
    const status = document.getElementById("startup-status");
    const started = Date.now();
    for (let i = 0; i < 40; i++) {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 2000);
        const res = await fetch(location.origin + "/console/status", { cache: "no-store", signal: ctrl.signal });
        clearTimeout(timer);
        const data = await res.json();
        status.textContent = data.ready ? "OpenCode Console готова" : "Запуск OpenCode Console... " + (data.opencode || "");
        const logs = await fetch(location.origin + "/console/log", { cache: "no-store" }).then((r) => r.json()).catch(() => ({ lines: [] }));
        if (Array.isArray(logs.lines)) appendStartupLog(logs.lines.slice(-6).join("\n"));
        if (data.ready) return true;
      } catch (e) {
        status.textContent = "Запуск OpenCode Console... (" + Math.round((Date.now() - started) / 1000) + " с)";
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    return false;
  }

  async function startApp() {
    applyTheme();
    initFolder();
    bindEvents();
    document.getElementById("reasoning-select").value = state.settings.reasoningLevel || "";
    const ready = await waitForConsole();
    if (!ready) {
      appendStartupLog("Консоль не ответила за 20 с — продолжаю с диагностикой. Проверьте /console/status.");
      updateNetBanner(true);
      netOnline = false;
    } else {
      netOnline = true;
    }
    document.getElementById("startup").classList.add("hidden");
    showScreen("chats");
    loadRules().then(() => {
      if (currentScreen === "settings") renderSettings();
    });
    setInterval(async () => {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 1500);
        const res = await fetch(location.origin + "/console/status", { cache: "no-store", signal: ctrl.signal });
        clearTimeout(timer);
        if (!res.ok) throw new Error("HTTP " + res.status);
        if (!netOnline) showToast("Соединение восстановлено");
        netOnline = true;
        updateNetBanner(false);
      } catch (e) {
        if (netOnline) showToast("Соединение прервано, подключается снова...");
        netOnline = false;
        updateNetBanner(true);
      }
    }, 4000);
  }

  document.getElementById("startup-logs-toggle").addEventListener("click", () => {
    const pre = document.getElementById("startup-log");
    pre.classList.toggle("hidden");
  });

  startApp();
})();
