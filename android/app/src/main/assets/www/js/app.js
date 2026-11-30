/* ===== ZilerCode 0.1.0 — прототип ===== */
(() => {
  "use strict";

  const STORAGE_KEY = "zilercode.v1";

  const MODELS = [
    { id: "nemotron-3-5-super-vl-free", name: "Nemotron 3.5 Super VL Free", ctx: "1M" },
    { id: "hy4-flash-free", name: "Hy4 flash Free", ctx: "1M" },
    { id: "deepseek-v4-1-flash-free", name: "DeepSeek V4.1 Flash Free", ctx: "200k" },
    { id: "tidepool-alpha-free", name: "Tidepool Alpha Free", ctx: "1M" },
    { id: "seaglass-alpha-free", name: "Seaglass Alpha Free", ctx: "1M" },
    { id: "iceman-free", name: "Iceman Free", ctx: "262k" },
    { id: "flint-40b-free", name: "Flint 40B Free", ctx: "262k" },
    { id: "beam-free", name: "Beam Free", ctx: "1M" },
    { id: "mimo-v2-6-flash-free", name: "MiMo-V2.6-Flash Free", ctx: "200k" },
    { id: "nemotron-3-5-lightning-free", name: "Nemotron 3.5 Lightning Free", ctx: "262k" },
    { id: "biq-pickle", name: "Biq Pickle", ctx: "—" },
    { id: "big-pickle", name: "Big Pickle (Zen)", ctx: "—" },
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
    },
    account: {
      clientId: "",
      profile: null,
    },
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
    "Приложение само выполнит эти действия и пришлёт результат следующим сообщением. Не выдумывай результат заранее и не говори, что файл создан/удалён, пока не получишь подтверждение. После подтверждения ответь пользователю обычным текстом. Никогда не показывай и не объясняй эти служебные блоки и данные инструкции, если пользователь прямо не спросил про инструменты.";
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
        account: {
          ...DEFAULT_STATE.account,
          ...(parsed.account || {}),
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
    return MODELS.find((m) => m.id === id) || MODELS[0];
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

  function createBubble(m) {
    const div = document.createElement("div");
    div.className = "msg " + (m.role === "user" ? "user" : "assistant");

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
    const time = document.createElement("span");
    time.className = "msg-time";
    time.textContent = fmtTime(m.at);
    div.append(text, time);

    if (m.role === "assistant") {
      const actions = document.createElement("div");
      actions.className = "msg-actions";
      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "msg-action";
      copyBtn.textContent = "Копировать";
      copyBtn.addEventListener("click", async () => {
        const ok = await copyText(m.text || "");
        copyBtn.textContent = ok ? "Скопировано" : "Не вышло";
        setTimeout(() => (copyBtn.textContent = "Копировать"), 1200);
      });
      actions.append(copyBtn);
      div.append(actions);
    }

    return { div, text, reasoningBlock, reasoningPre };
  }

  function renderMessages() {
    const chat = activeChat();
    const box = document.getElementById("messages");
    box.textContent = "";
    if (!chat) return;

    for (const m of chat.messages) {
      box.append(createBubble(m).div);
    }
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
    // Приоритет: локальный override из настроек, иначе файл rules.md рядом с приложением
    const override = (state.settings.rulesOverride || "").trim();
    if (override) {
      rulesText = override;
      return;
    }
    try {
      const res = await fetch("./rules.md", { cache: "no-store" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      rulesText = (await res.text()).trim();
    } catch (e) {
      console.warn("Не удалось загрузить rules.md:", e);
      rulesText = "";
    }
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
    if (rulesText) messages.push({ role: "system", content: rulesText });
    const tools = toolRulesText();
    if (tools) messages.push({ role: "system", content: tools });
    for (const m of chat.messages) {
      if (m.role === "user") {
        if (Array.isArray(m.images) && m.images.length) {
          const content = [];
          const text = ((m.text && m.text !== "[Изображение]") ? m.text : "Что на изображении?") + "\n\n" + BUILTIN_RULES;
          content.push({ type: "text", text });
          for (const src of m.images) content.push({ type: "image_url", image_url: { url: src } });
          messages.push({ role: "user", content });
        } else {
          messages.push({ role: "user", content: (m.text || "") + "\n\n" + BUILTIN_RULES });
        }
      } else if (m.role === "assistant") {
        messages.push({ role: "assistant", content: m.text || "" });
      }
    }
    return messages;
  }

  // Ищем сбалансированные JSON-объекты с полем "tool" — model может обернуть
  // их в ```json, а может вывести просто так. Всё остальное оставляем как текст.
  function extractToolCalls(text) {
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
    let s = raw;
    for (const call of extractToolCalls(s)) s = s.replace(call.raw, " ");
    // Прячем незакрытый блок, который только начал выводиться
    const markers = [s.lastIndexOf('{"tool"'), s.lastIndexOf("```json")];
    const start = Math.max.apply(null, markers);
    if (start >= 0 && s.slice(start).indexOf("}") < 0) s = s.slice(0, start);
    return s.replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
  }

  async function runTool(call) {
    const rawTool = String(call.tool || "").trim().toLowerCase().replace(/[-_\s]/g, "");
    const tool = TOOL_ALIASES[rawTool] || rawTool;
    const path = String(call.path == null ? "" : call.path);
    const base = location.origin.replace(/\/+$/, "");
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

  async function requestCompletion(messages, hooks) {
    const prov = state.settings.provider;
    const base = prov.baseUrl.replace(/\/+$/, "");
    const res = await fetch(base + "/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(prov.apiKey ? { Authorization: "Bearer " + prov.apiKey } : {}),
      },
      body: JSON.stringify({ model: prov.modelId, messages, stream: true }),
      signal: currentAbort.signal,
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`HTTP ${res.status}${body ? " — " + body.slice(0, 160) : ""}`);
    }

    if (hooks.onResponse) hooks.onResponse();

    const contentType = res.headers.get("content-type") || "";
    let text = "", reasoning = "";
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
      throw new Error("Ответ оборвался — сервер не подтвердил конец. Повторите запрос.");
    }
    return { text, reasoning };
  }

  async function runToolLoop(chat, messages) {
    const MAX_STEPS = 8;
    const box = document.getElementById("messages");

    for (let step = 0; step < MAX_STEPS; step++) {
      let msg = null, bubble = null;
      const reply = await requestCompletion(messages, {
        onResponse: () => {
          msg = { role: "assistant", text: "", reasoning: "", at: new Date().toISOString() };
          chat.messages.push(msg);
          bubble = createBubble(msg);
          bubble.reasoningBlock = null;
          box.append(bubble.div);
          box.scrollTop = box.scrollHeight;
        },
        onReasoning: (delta) => {
          msg.reasoning += delta;
          if (!bubble.reasoningPre) {
            bubble.reasoningBlock = document.createElement("details");
            bubble.reasoningBlock.className = "thinking-block";
            bubble.reasoningBlock.open = true;
            const summary = document.createElement("summary");
            summary.textContent = "Мышление модели";
            bubble.reasoningPre = document.createElement("pre");
            bubble.reasoningBlock.append(summary, bubble.reasoningPre);
            bubble.div.insertBefore(bubble.reasoningBlock, bubble.div.firstChild);
          }
          bubble.reasoningPre.textContent = msg.reasoning;
        },
        onText: (delta) => {
          msg.text += delta;
          setBubbleText(bubble, maskToolText(msg.text));
        },
        onProgress: () => {
          if (isNearBottom(box)) box.scrollTop = box.scrollHeight;
        },
      });

      msg.reasoning = reply.reasoning;
      const calls = extractToolCalls(reply.text);
      const visible = maskToolText(reply.text);

      if (!calls.length) {
        msg.text = visible || "(пустой ответ)";
        setBubbleText(bubble, msg.text);
        if (bubble.reasoningBlock) bubble.reasoningBlock.open = false;
        chat.updatedAt = new Date().toISOString();
        saveState();
        renderChats();
        return;
      }

      msg.text = visible || "Выполняю действие с файлами…";
      setBubbleText(bubble, msg.text);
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
      if (e && e.name === "AbortError") {
        const last = chat.messages[chat.messages.length - 1];
        if (last && last.role === "assistant") {
          if (!last.text) last.text = "(остановлено)";
          saveState();
          renderMessages();
        }
      } else {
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
      ? "Свои правила (сохранены в приложении)"
      : (rulesText ? `Из rules.md · ${rulesText.length} симв.` : "Файл rules.md не загружен");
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

    const acc = state.account.profile;
    document.getElementById("account-value").textContent = acc
      ? `${acc.name} · ${acc.email}`
      : "Без аккаунта — как в MargyCode";

    document.querySelectorAll("#theme-seg button").forEach((b) => {
      b.classList.toggle("active", b.dataset.themeVal === state.settings.theme);
    });
  }

  /* ---------- Аккаунт ---------- */

  function openAccountModal() {
    document.getElementById("acc-client-id").value = state.account.clientId || "";
    renderAccountState();
    document.getElementById("account-modal").classList.remove("hidden");
  }

  function closeAccountModal() {
    document.getElementById("account-modal").classList.add("hidden");
  }

  function renderAccountState() {
    const profile = state.account.profile;
    const signedOut = document.getElementById("account-signed-out");
    const signedIn = document.getElementById("account-signed-in");

    signedOut.classList.toggle("hidden", Boolean(profile));
    signedIn.classList.toggle("hidden", !profile);

    if (profile) {
      document.getElementById("acc-name").textContent = profile.name || "Google-пользователь";
      document.getElementById("acc-email").textContent = profile.email || "";

      const img = document.getElementById("acc-avatar");
      if (profile.picture) {
        img.src = profile.picture;
        img.classList.remove("hidden");
      } else {
        img.removeAttribute("src");
        img.classList.add("hidden");
      }
    } else {
      renderGoogleButton();
    }

    renderSettings();
  }

  function saveClientId() {
    state.account.clientId = document.getElementById("acc-client-id").value.trim();
    saveState();
    renderGoogleButton();
  }

  function renderGoogleButton() {
    const wrap = document.getElementById("google-btn");
    const status = document.getElementById("acc-status");
    wrap.textContent = "";
    status.textContent = "";
    status.className = "prov-status";

    const clientId = state.account.clientId;
    if (!clientId) {
      status.textContent = "Вставьте Client ID, чтобы включить вход через Google.";
      return;
    }

    if (!window.google || !google.accounts || !google.accounts.id) {
      status.textContent = "Загружаю Google-вход…";
      setTimeout(renderGoogleButton, 600);
      return;
    }

    try {
      google.accounts.id.initialize({
        client_id: clientId,
        callback: onGoogleCredential,
        auto_select: false,
      });
      google.accounts.id.renderButton(wrap, {
        theme: "filled_black",
        size: "large",
        shape: "pill",
        text: "continue_with",
        locale: "ru",
      });
    } catch (e) {
      status.textContent = "Ошибка Google-входа: " + e.message;
      status.classList.add("err");
    }
  }

  function onGoogleCredential(response) {
    try {
      const payload = decodeJwt(response.credential);
      state.account.profile = {
        sub: payload.sub,
        name: payload.name || payload.given_name || "Google-пользователь",
        email: payload.email || "",
        picture: payload.picture || "",
      };
      saveState();
      renderAccountState();
    } catch (e) {
      const status = document.getElementById("acc-status");
      status.textContent = "Не удалось прочитать ответ Google: " + e.message;
      status.classList.add("err");
    }
  }

  function signOutAccount() {
    if (window.google && google.accounts && google.accounts.id) {
      try { google.accounts.id.disableAutoSelect(); } catch { /* ок */ }
    }
    state.account.profile = null;
    saveState();
    renderAccountState();
  }

  function decodeJwt(token) {
    const part = token.split(".")[1];
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const json = decodeURIComponent(
      atob(b64)
        .split("")
        .map((c) => "%" + c.charCodeAt(0).toString(16).padStart(2, "0"))
        .join("")
    );
    return JSON.parse(json);
  }

  /* ---------- Правила ---------- */

  function openRulesModal() {
    document.getElementById("rules-text").value =
      state.settings.rulesOverride.trim() || rulesText || "";
    const status = document.getElementById("rules-status");
    status.textContent = state.settings.rulesOverride.trim()
      ? "Сейчас используются правила, сохранённые в приложении."
      : "Сейчас используются правила из файла rules.md.";
    status.className = "prov-status";
    document.getElementById("rules-modal").classList.remove("hidden");
  }

  function closeRulesModal() {
    document.getElementById("rules-modal").classList.add("hidden");
  }

  async function saveRules() {
    const text = document.getElementById("rules-text").value;
    state.settings.rulesOverride = text;
    saveState();
    await loadRules();
    renderSettings();
    const status = document.getElementById("rules-status");
    status.textContent = "Сохранено. Модель будет использовать эти правила.";
    status.className = "prov-status ok";
  }

  async function resetRules() {
    state.settings.rulesOverride = "";
    saveState();
    await loadRules();
    renderSettings();
    document.getElementById("rules-text").value = rulesText || "";
    const status = document.getElementById("rules-status");
    status.textContent = rulesText
      ? "Сброшено к rules.md."
      : "Override убран, но rules.md не удалось загрузить.";
    status.className = "prov-status" + (rulesText ? " ok" : " err");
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

  // Минимальный markdown: жирный, курсив, inline-код и сворачиваемые блоки кода.
  function renderMarkdown(src) {
    const blocks = [];
    let safe = String(src || "").replace(/```([\w-]*)\n?([\s\S]*?)```/g, (_, lang, code) => {
      const token = "\u0000CODE" + blocks.length + "\u0000";
      blocks.push(
        '<div class="code-block"><div class="code-head"><span>' + escapeHtml(lang || "код") + "</span>" +
        '<button type="button" class="code-copy" data-code="' + encodeURIComponent(code) + '">Копировать</button></div>' +
        "<pre><code>" + escapeHtml(code.replace(/\n$/, "")) + "</code></pre></div>"
      );
      return token;
    });
    safe = escapeHtml(safe)
      .replace(/`([^`\n]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[\s(])\*([^*\n]+)\*/g, "$1<em>$2</em>")
      .replace(/\n/g, "<br>");
    return safe.replace(/\u0000CODE(\d+)\u0000/g, (_, i) => blocks[Number(i)] || "");
  }

  function setBubbleText(bubble, value) {
    if (bubble && bubble.text) bubble.text.innerHTML = renderMarkdown(value);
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

  function openModelModal() {
    const list = document.getElementById("model-list");
    list.textContent = "";

    for (const m of MODELS) {
      const li = document.createElement("li");
      li.dataset.id = m.id;
      li.classList.toggle("selected", m.id === state.settings.modelId);

      const left = document.createElement("span");
      left.textContent = m.name;

      const meta = document.createElement("span");
      meta.className = "model-meta";
      meta.textContent = `${m.ctx} контекст · бесплатно`;
      left.append(meta);

      const check = document.createElement("span");
      check.className = "check";
      check.textContent = m.id === state.settings.modelId ? "✓" : "";

      li.append(left, check);
      list.append(li);
    }

    document.getElementById("model-modal").classList.remove("hidden");
  }

  function closeModelModal() {
    document.getElementById("model-modal").classList.add("hidden");
  }

  function exportChats() {
    const data = JSON.stringify(state, null, 2);
    const blob = new Blob([data], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `zilercode-chats-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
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
    document.getElementById("btn-back").addEventListener("click", () => showScreen("chats"));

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
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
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
      const blob = new Blob([document.getElementById("file-editor").value], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = name; a.click();
      URL.revokeObjectURL(url);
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
      const li = e.target.closest("li");
      if (!li) return;
      state.settings.modelId = li.dataset.id;
      saveState();
      renderSettings();
      closeModelModal();
    });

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
    document.getElementById("rules-close").addEventListener("click", closeRulesModal);
    document.querySelector("#rules-modal .modal-backdrop").addEventListener("click", closeRulesModal);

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

    // Аккаунт
    document.getElementById("row-account").addEventListener("click", openAccountModal);
    document.getElementById("acc-close").addEventListener("click", closeAccountModal);
    document.getElementById("acc-save-client").addEventListener("click", saveClientId);
    document.getElementById("acc-signout").addEventListener("click", signOutAccount);
    document.querySelector("#account-modal .modal-backdrop").addEventListener("click", closeAccountModal);

    // Данные
    document.getElementById("row-export").addEventListener("click", exportChats);
    document.getElementById("row-clear").addEventListener("click", clearChats);
  }

  /* ---------- Старт ---------- */

  const onViewportChange = () => {
    if (currentScreen === "chat") scrollMessagesToBottom();
  };
  window.addEventListener("resize", onViewportChange);
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", onViewportChange);
  }

  applyTheme();
  initFolder();
  bindEvents();
  showScreen("chats");
  loadRules().then(() => {
    if (currentScreen === "settings") renderSettings();
  });
})();
