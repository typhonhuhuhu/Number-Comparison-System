import {connect, validateSite, chars, el} from "./firebase-client.js";

const form = document.querySelector("[data-questionnaire]");
const button = form.querySelector("[data-submit]");
const panel = document.querySelector(".form-panel");
const notice = el("div", "alert", "正在连接问卷，请稍候……");
notice.setAttribute("role", "status");
form.before(notice);
let client, site, ready = false;

function counts() {
  const answers = [...form.querySelectorAll("[data-answer]")];
  let filled = 0;
  for (const answer of answers) {
    form.querySelector(`[data-count-for="${answer.id}"]`).textContent = `${chars(answer.value)} / 2000`;
    if (answer.value.trim()) filled++;
  }
  form.querySelector("[data-progress]").textContent = filled ? `已写下 ${filled} 个回答` : "按自己的节奏填写就好";
}

function showSite(config) {
  const oldValues = Object.fromEntries([...form.querySelectorAll("[data-answer]")].map(node => [node.name, node.value]));
  form.querySelectorAll(".question").forEach(node => node.remove());
  const contact = form.querySelector(".contact-section");
  for (const question of config.questions) {
    const row = el("div", "question");
    const id = "answer_" + question.id;
    const label = el("label", "", question.title + " "); label.htmlFor = id;
    label.append(el("span", "optional", "选填")); row.append(label);
    if (question.hint) { const hint = el("p", "field-hint", question.hint); hint.id = "hint_" + question.id; row.append(hint); }
    const area = el("textarea");
    area.id = area.name = id; area.rows = 3; area.maxLength = 2000;
    area.placeholder = "想到什么，就写些什么……"; area.dataset.answer = "";
    area.value = oldValues[id] || "";
    if (question.hint) area.setAttribute("aria-describedby", "hint_" + question.id);
    row.append(area);
    const meta = el("div", "field-meta");
    const counter = el("span", "", "0 / 2000"); counter.dataset.countFor = id;
    meta.append(el("span", "", "可以留空"), counter); row.append(meta);
    form.insertBefore(row, contact);
  }
  document.querySelector(".intro").textContent = config.intro;
  document.querySelector(".brand span").textContent = config.site_name;
  document.title = config.site_name;
  counts();
}

async function load() {
  ready = false; button.disabled = true; button.textContent = "正在连接……";
  try {
    client = await connect();
    const [{data}, protectedData] = await Promise.all([client.getConfig(), client.privacyProtected()]);
    if (!data || data.enabled !== true || !protectedData) throw new Error("问卷还在准备中，暂未开放提交。请稍后再来。");
    site = validateSite(data); showSite(site);
    ready = true; button.disabled = false; button.textContent = "把这份回答交给你";
    notice.hidden = true;
  } catch (error) {
    notice.hidden = false; notice.className = "alert error";
    notice.replaceChildren(el("p", "", error.status === 401 || error.status === 403 ? "问卷还在准备中，暂未开放提交。请稍后再来。" : error.message));
    const retry = el("button", "text-button", "重试连接"); retry.type = "button";
    retry.addEventListener("click", load); notice.append(retry);
    button.textContent = "暂未开放提交";
  }
}

form.addEventListener("input", counts);
form.addEventListener("submit", async event => {
  event.preventDefault();
  if (!ready || button.disabled || !form.reportValidity()) return;
  button.disabled = true; button.textContent = "正在送达……";
  try {
    const values = Object.fromEntries(site.questions.map(q => [q.id, form.elements.namedItem("answer_" + q.id).value]));
    await client.submit(site, values, form.elements.nickname.value, form.elements.consent.checked);
    const thanks = el("div", "thank-you"); thanks.id = "received"; thanks.tabIndex = -1;
    thanks.setAttribute("role", "status");
    thanks.append(el("span", "success-symbol", "✓"), el("span", "eyebrow", "已好好收到"), el("h2", "", "谢谢你，留下了一点关于你。"), el("p", "", "回答已保存，仅由网站管理者查看。"), el("p", "", "如果留下了小红书昵称，管理者可以据此尝试联系你。"));
    const back = el("a", "button secondary", "回到问卷"); back.href = "./"; thanks.append(back);
    panel.setAttribute("aria-label", "提交成功"); panel.removeAttribute("aria-labelledby");
    panel.replaceChildren(thanks); thanks.focus(); thanks.scrollIntoView({block:"start"});
  } catch (error) {
    notice.hidden = false; notice.className = "alert error"; notice.textContent = error.message;
    notice.setAttribute("role", "alert"); notice.tabIndex = -1; notice.focus();
    button.disabled = false; button.textContent = "把这份回答交给你";
  }
});
counts(); load();
