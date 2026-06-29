(function () {
  try {
    if (window.tgSpeakerStop) window.tgSpeakerStop();
  } catch (error) {
    console.warn("[TGQ] old timer stop failed", error);
  }

  const config = {
    minDelaySeconds: 200,
    maxDelaySeconds: 200,
    aiBaseUrl: "http://localhost:11434/v1",
    aiApiKey: "ollama",
    aiModel: "qwen2.5:1.5b",
    recentMessageCount: 10,
    maxCharsPerMessage: 160,
    maxReplyChars: 24,
    maxAnswerChars: 36,
    questionLookbackCount: 6,
    answerQuestionsFirst: true,
    speakChance: 1,
    skipChanceWhenNoQuestion: 0,
    questionChanceWhenNoQuestion: 0.12,
    aiTimeoutMs: 20000,
    minContextChars: 8,
    skipWhenContextUnchanged: false,
    autoStart: true,
    dryRun: false
  };

  const state = {
    stopped: false,
    timer: null,
    recentReplies: [],
    recentQuestionCount: 0,
    lastContextSignature: ""
  };

  const log = (...args) => console.log("[TGQ]", ...args);
  const warn = (...args) => console.warn("[TGQ]", ...args);
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

  function randomDelayMs() {
    const min = Math.max(1, config.minDelaySeconds) * 1000;
    const max = Math.max(config.minDelaySeconds, config.maxDelaySeconds) * 1000;
    return Math.floor(min + Math.random() * (max - min + 1));
  }

  function cleanText(text) {
    return stripMemberNames(String(text || "")
      .replace(/\s+/g, " ")
      .replace(/TGQ.*$/i, "")
      .replace(/^\d{1,2}:\d{2}\s*/, "")
      .trim())
      .slice(0, config.maxCharsPerMessage);
  }

  function stripMemberNames(text) {
    return String(text || "")
      .replace(/^@?[\w\u4e00-\u9fa5][\w\u4e00-\u9fa5 ._\-]{0,24}\s*[:：]\s*/, "") // 去掉“昵称：内容”
      .replace(/^回复\s+@?[\w\u4e00-\u9fa5][\w\u4e00-\u9fa5 ._\-]{0,24}\s*[:：,，]?\s*/, "") // 去掉“回复 某某”
      .replace(/@[\w\u4e00-\u9fa5][\w\u4e00-\u9fa5._\-]{0,24}/g, "") // 去掉 @昵称
      .replace(/\s+/g, " ")
      .trim();
  }

  function contextSignature(messages) {
    return messages.join("|").slice(-700);
  }

  function isQuestion(text) {
    return /[?？]/.test(text) || /(吗|呢|啥|什么|怎么|如何|为啥|为什么|哪|多少|能不能|可不可以|有没有|是不是|要不要)/.test(text);
  }

  function findLatestQuestion(messages) {
    const recent = messages.slice(-config.questionLookbackCount);
    for (let i = recent.length - 1; i >= 0; i -= 1) {
      const text = recent[i];
      if (isQuestion(text)) return text;
    }
    return "";
  }

  function uniq(items) {
    const seen = new Set();
    return items.filter(item => {
      if (!item || seen.has(item)) return false;
      seen.add(item);
      return true;
    });
  }

  function hasChinese(text) {
    return /[\u4e00-\u9fff]/.test(String(text || ""));
  }

  function getRecentChatMessages() {
    const selectors = [
      ".message-content .text-content",
      ".Message .text-content",
      ".message .text",
      "[data-message-id] .text-content",
      "[data-mid] .text-content",
      ".bubble-content .text-content",
      ".text-content",
      "[class*='message'] [class*='text']"
    ];

    const nodes = selectors.flatMap(selector => {
      try {
        return [...document.querySelectorAll(selector)];
      } catch {
        return [];
      }
    });

    const visibleNodes = nodes.filter(node => node && node.offsetParent !== null);
    const messages = uniq(visibleNodes.map(node => cleanText(node.innerText || node.textContent)));
    return messages.slice(-config.recentMessageCount);
  }

  function buildAiMessages(recentMessages) {
    const hour = new Date().getHours();
    const timeHint =
      hour < 6 ? "凌晨" :
      hour < 11 ? "上午" :
      hour < 14 ? "中午" :
      hour < 18 ? "下午" :
      hour < 23 ? "晚上" : "深夜";

    const context = recentMessages.length
      ? recentMessages.map((text, index) => `${index + 1}. ${text}`).join("\n")
      : "当前页面没有读到明确的群聊消息。";
    const latestQuestion = config.answerQuestionsFirst ? findLatestQuestion(recentMessages) : "";
    const modeHint = latestQuestion
      ? [
          "当前模式：问答。",
          `需要优先回答的问题：${latestQuestion}`,
          `回答最多 ${config.maxAnswerChars} 个中文字符。`,
          "知道就直接答，不确定就含糊一点，不要编具体事实。",
          "像群友顺手回一句，别讲道理。"
        ].join("\n")
      : [
          "当前模式：普通接话。",
          `回复最多 ${config.maxReplyChars} 个中文字符。`,
          "优先接上一句，不要主动开大话题。",
          "大多数时候不要用问句。"
        ].join("\n");

    return [
      {
        role: "system",
        content: [
          "你是群里一个普通中文用户，不是助手，不是客服，不是机器人。",
          "你的发言像真人随手插一句，不要像在完成写作任务。",
          "能短就短，可以不完整，可以有点口语、省略、轻微犹豫。",
          "允许轻微附和、吐槽、反驳、补一句感受，但不要端水总结。",
          "只有完全没有读到群聊内容时，才输出 SKIP。",
          "只输出一句话或 SKIP，不要解释，不要总结，不要加引号。",
          "不要客服腔，不要 AI 腔，不要文艺腔，不要鸡汤，不要完整小作文。",
          "不要频繁问“大家怎么样”“有人吗”“你们觉得呢”。",
          "不要输出太正确、太礼貌、太全面的句子。",
          "不要使用这些词：确实如此、总结、建议、根据、上下文、讨论氛围、参与方式、值得关注。",
          "不要给自己编具体经历，不要说“我最近也在”。",
          "不要提到任何群成员名字，不要 @ 任何人。",
          "不要说“根据上下文”“这个问题”。",
          "更像这些风格：嗯这个有点意思 / 我感觉不一定 / 哈哈也行 / 先看情况吧 / 这说法有点绝对了"
        ].join("\n")
      },
      {
        role: "user",
        content: `当前时间段：${timeHint}\n${modeHint}\n\n最近群聊上下文：\n${context}\n\n请只输出最终要发到群里的一句话。`
      }
    ];
  }

  function normalizeAiReply(text, options = {}) {
    const maxChars = options.maxChars || config.maxReplyChars;
    let reply = String(text || "")
      .replace(/^[\s"'“”‘’`]+|[\s"'“”‘’`]+$/g, "")
      .replace(/^(reply|message|answer|output|回复|消息|发言|一句话)\s*[:：-]?\s*/i, "")
      .replace(/\s+/g, " ")
      .trim();

    reply = (reply.split(/\n+/).map(line => line.trim()).find(Boolean) || "")
      .replace(/[。！!；;]+$/g, "")
      .slice(0, maxChars);
    reply = stripMemberNames(reply);

    if (/^skip$/i.test(reply)) return "";

    const banned = [
      "AI",
      "as an ai",
      "I cannot",
      "sorry",
      "summary",
      "context",
      "assistant",
      "作为AI",
      "我是AI",
      "总结",
      "分析",
      "根据上下文",
      "最近群聊",
      "上下文",
      "这个问题",
      "讨论氛围",
      "参与方式",
      "值得关注",
      "总结来说",
      "总的来说",
      "确实如此",
      "顺带",
      "量身定制",
      "我最近也",
      "无法",
      "抱歉",
      "机器人",
      "客服"
    ];

    if (!reply) return "";
    if (/@/.test(reply)) return "";
    if (/^[\w\u4e00-\u9fa5][\w\u4e00-\u9fa5 ._\-]{0,24}\s*[:：]/.test(reply)) return "";
    if (!hasChinese(reply)) return "";
    if (banned.some(word => reply.toLowerCase().includes(word.toLowerCase()))) return "";
    if (reply.length < 2) return "";
    if (/[，,、]/g.test(reply) && reply.length > 18) return "";
    if (/[?？]/.test(reply) && state.recentQuestionCount >= 2) return "";
    if (state.recentReplies.includes(reply)) return "";
    return humanizeReply(reply);
  }

  function fallbackReply(recentMessages, latestQuestion) {
    const last = stripMemberNames(recentMessages[recentMessages.length - 1] || "");
    const text = latestQuestion || last;

    const questionFallbacks = [
      "这个我也不太确定",
      "感觉要看具体情况",
      "我觉得不一定",
      "这得分情况吧",
      "可以先试一下"
    ];

    const normalFallbacks = [
      "嗯，这个有点意思",
      "我感觉不一定",
      "这说法有点绝对了",
      "也不是没道理",
      "先看情况吧",
      "哈哈也行",
      "这个确实挺常见",
      "感觉还得再看看",
      "我觉得还好",
      "有点东西"
    ];

    const pool = isQuestion(text) ? questionFallbacks : normalFallbacks;
    for (let i = 0; i < pool.length; i += 1) {
      const item = pool[Math.floor(Math.random() * pool.length)];
      if (!state.recentReplies.includes(item)) return item;
    }
    return pool[Math.floor(Math.random() * pool.length)];
  }

  function humanizeReply(text) {
    let reply = String(text || "").trim();

    const replacements = [
      [/我认为/g, "我感觉"],
      [/非常/g, "挺"],
      [/比较/g, "还挺"],
      [/建议/g, "可以"],
      [/需要/g, "得"],
      [/但是/g, "但"],
      [/因为/g, "主要是"]
    ];

    for (const [from, to] of replacements) {
      if (Math.random() < 0.45) reply = reply.replace(from, to);
    }

    if (reply.length > 8 && Math.random() < 0.35) {
      reply = reply.replace(/[，,。.!！]+$/g, "");
    }

    if (!/[?？]$/.test(reply) && reply.length <= 16 && Math.random() < 0.22) {
      const tails = ["吧", "啊", "了", "也正常", "先看看"];
      const tail = tails[Math.floor(Math.random() * tails.length)];
      if (!reply.endsWith(tail) && reply.length + tail.length <= config.maxReplyChars + 4) {
        reply += tail;
      }
    }

    return reply.trim();
  }

  async function generateAiMessage(options = {}) {
    const commit = options.commit !== false;
    const recentMessages = getRecentChatMessages();
    log("step context", recentMessages);

    const signature = contextSignature(recentMessages);
    const totalContextChars = recentMessages.join("").length;
    const latestQuestion = config.answerQuestionsFirst ? findLatestQuestion(recentMessages) : "";
    const maxReplyChars = latestQuestion ? config.maxAnswerChars : config.maxReplyChars;

    if (commit && Math.random() > config.speakChance) {
      throw new Error("random silence, skip this round");
    }
    if (commit && !latestQuestion && Math.random() < config.skipChanceWhenNoQuestion) {
      throw new Error("no question and no good timing, skip this round");
    }

    if (totalContextChars < config.minContextChars) {
      const fallback = fallbackReply(recentMessages, latestQuestion);
      log("step fallback short context", fallback);
      return fallback;
    }
    if (commit && config.skipWhenContextUnchanged && signature === state.lastContextSignature) {
      throw new Error("context unchanged, skip this round");
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), config.aiTimeoutMs);

    const response = await fetch(`${config.aiBaseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${config.aiApiKey}`
      },
      body: JSON.stringify({
        model: config.aiModel,
        messages: buildAiMessages(recentMessages),
        temperature: latestQuestion ? 0.75 : 1.08,
        top_p: 0.82,
        frequency_penalty: 0.35,
        presence_penalty: 0.25,
        max_tokens: latestQuestion ? 70 : 34
      })
    }).finally(() => clearTimeout(timeout));

    log("step ai status", response.status);

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error(`local model failed: ${response.status} ${detail}`);
    }

    const data = await response.json();
    const raw = data?.choices?.[0]?.message?.content || "";
    let reply = normalizeAiReply(raw, { maxChars: maxReplyChars });
    log("step ai raw", raw);
    log("step ai reply", reply);

    if (!reply) {
      reply = fallbackReply(recentMessages, latestQuestion);
      log("step fallback filtered", reply);
    }

    if (commit) {
      state.recentReplies.push(reply);
      if (state.recentReplies.length > 20) state.recentReplies.shift();
      state.recentQuestionCount = /[?？]/.test(reply) ? state.recentQuestionCount + 1 : Math.max(0, state.recentQuestionCount - 1);
      state.lastContextSignature = signature;
    }
    return reply;
  }

  function findComposer() {
    const selectors = [
      "#editable-message-text",
      "div[contenteditable='true'][role='textbox']",
      "div[contenteditable='true'][data-placeholder]",
      ".input-message-container div[contenteditable='true']",
      ".composer div[contenteditable='true']",
      "footer div[contenteditable='true']",
      "div[contenteditable='true'].input-message-input",
      "div[contenteditable='true']"
    ];

    for (const selector of selectors) {
      const nodes = [...document.querySelectorAll(selector)];
      const node = nodes.reverse().find(el => el.offsetParent !== null);
      if (node) {
        log("step composer found", selector, node);
        return node;
      }
    }

    log("step composer missing");
    return null;
  }

  function findSendButton() {
    const selectors = [
      "button[aria-label*='Send']",
      "button[title*='Send']",
      "button[aria-label*='发送']",
      "button[title*='发送']",
      "[data-testid*='send']",
      ".Button.send",
      ".btn-send",
      "button[class*='send']",
      "button.btn-icon"
    ];

    for (const selector of selectors) {
      const nodes = [...document.querySelectorAll(selector)];
      const node = nodes.reverse().find(el => el.offsetParent !== null && !el.disabled);
      if (node) {
        log("step send button found", selector, node);
        return node;
      }
    }

    log("step send button missing");
    return null;
  }

  function fireInput(composer, text) {
    composer.dispatchEvent(new InputEvent("beforeinput", {
      bubbles: true,
      cancelable: true,
      inputType: "insertText",
      data: text
    }));
    composer.dispatchEvent(new InputEvent("input", {
      bubbles: true,
      inputType: "insertText",
      data: text
    }));
    composer.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function setComposerText(composer, text) {
    composer.focus();

    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(composer);
    selection.removeAllRanges();
    selection.addRange(range);

    document.execCommand("delete", false, null);
    document.execCommand("insertText", false, text);
    fireInput(composer, text);

    if (!cleanText(composer.innerText || composer.textContent).includes(text.slice(0, 4))) {
      composer.textContent = text;
      fireInput(composer, text);
    }

    log("step composer text", cleanText(composer.innerText || composer.textContent));
  }

  function pressEnterToSend(composer) {
    const options = {
      key: "Enter",
      code: "Enter",
      keyCode: 13,
      which: 13,
      bubbles: true,
      cancelable: true
    };

    composer.dispatchEvent(new KeyboardEvent("keydown", options));
    composer.dispatchEvent(new KeyboardEvent("keypress", options));
    composer.dispatchEvent(new KeyboardEvent("keyup", options));
  }

  async function clickSendButton() {
    const button = findSendButton();
    if (!button) return false;

    button.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true }));
    button.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    button.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, cancelable: true }));
    button.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true }));
    button.click();
    return true;
  }

  async function sendMessage(text) {
    const composer = findComposer();
    if (!composer) throw new Error("composer not found");

    setComposerText(composer, text);
    await sleep(700);

    log("step send enter");
    pressEnterToSend(composer);
    await sleep(900);

    const stillHasText = cleanText(composer.innerText || composer.textContent).includes(text.slice(0, 4));
    if (stillHasText) {
      log("step send click fallback");
      const clicked = await clickSendButton();
      if (!clicked) throw new Error("send button not found");
      await sleep(700);
    }

    log("step send done");
  }

  async function tick() {
    if (state.stopped) return;

    try {
      const text = await generateAiMessage({ commit: true });
      const now = new Date().toLocaleTimeString();

      if (config.dryRun) {
        log(`[${now}] dry-run`, text);
      } else {
        await sendMessage(text);
        log(`[${now}] sent`, text);
      }
    } catch (error) {
      warn("round failed", error);
    }

    const delay = randomDelayMs();
    log("next round seconds", Math.round(delay / 1000));
    state.timer = setTimeout(() => tick().catch(console.error), delay);
  }

  window.tgSpeakerContext = function () {
    const context = getRecentChatMessages();
    const latestQuestion = findLatestQuestion(context);
    const result = {
      contextCount: context.length,
      latestQuestion,
      context
    };
    log("context", result);
    return result;
  };

  window.tgSpeakerGenerate = async function () {
    return await generateAiMessage({ commit: false });
  };

  window.tgSpeakerPreviewOnce = async function () {
    const text = await generateAiMessage({ commit: false });
    log("preview", text);
    return text;
  };

  window.tgSpeakerSend = async function (text) {
    return await sendMessage(text || await generateAiMessage({ commit: true }));
  };

  window.tgSpeakerTest = async function () {
    const context = getRecentChatMessages();
    const composer = !!findComposer();
    let ai = "";
    let aiError = "";

    try {
      ai = await generateAiMessage({ commit: false });
    } catch (error) {
      aiError = String(error && (error.stack || error.message || error));
    }

    const result = {
      contextCount: context.length,
      context,
      hasComposer: composer,
      ai,
      aiError,
      dryRun: config.dryRun,
      autoStart: config.autoStart
    };

    console.table(result);
    log("test result", result);
    return result;
  };

  window.tgSpeakerStop = function () {
    state.stopped = true;
    if (state.timer) clearTimeout(state.timer);
    state.timer = null;
    log("stopped");
  };

  window.tgSpeakerStart = function () {
    if (!state.stopped && state.timer) return log("already running");
    state.stopped = false;
    tick().catch(console.error);
    log("started");
  };

  log("loaded. Commands: tgSpeakerTest(), tgSpeakerPreviewOnce(), tgSpeakerGenerate(), tgSpeakerSend(), tgSpeakerStop(), tgSpeakerStart()");

  if (config.autoStart) {
    tick().catch(console.error);
  }
})();
