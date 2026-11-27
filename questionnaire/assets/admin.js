import {connect, validateSite, el, displayTime} from "./firebase-client.js";

const main = document.querySelector("#main");
let client, session = null;
// Keep the privileged token in memory; other Pages projects share this origin.

function message(text, error = false, parent = main) {
  const box = el("div", "alert " + (error ? "error" : "success"), text);
  box.setAttribute("role", error ? "alert" : "status"); parent.prepend(box); return box;
}
function link(text, hash, className = "text-link") { const node = el("a", className, text); node.href = hash; return node; }
function inputField(labelText, name, value = "", type = "text", max = 200) {
  const label = el("label", "", labelText);
  const input = el(type === "textarea" ? "textarea" : "input");
  input.name = name; input.value = value; input.maxLength = max;
  if (type === "textarea") input.rows = 3; else input.type = type;
  label.append(input); return {label, input};
}
function privateNavigation() {
  document.querySelectorAll("[data-private], [data-logout]").forEach(node => { node.hidden = !session; });
}
function logout() {
  session = null; privateNavigation(); location.hash = "inbox"; loginScreen();
}
document.querySelector("[data-logout]").addEventListener("click", logout);

function loginScreen(error) {
  main.className = "wrap narrow-page";
  const card = el("section", "login-panel");
  card.append(el("span", "eyebrow", "仅供网站管理者"), el("h1", "", "打开你的信箱"), el("p", "muted", "使用管理员邮箱和密码登录。"));
  card.append(el("p", "muted small", "刷新或关闭管理页面后，需要重新登录。"));
  const form = el("form");
  const email = inputField("管理员邮箱", "email", "", "email", 254);
  const password = inputField("后台密码", "password", "", "password", 256);
  email.input.required = password.input.required = true;
  email.input.autocomplete = "username"; password.input.autocomplete = "current-password";
  const button = el("button", "button full-width", "登录后台"); button.type = "submit";
  form.append(email.label, password.label, button); card.append(form);
  main.replaceChildren(card); if (error) message(error, true, card);
  form.addEventListener("submit", async event => {
    event.preventDefault(); button.disabled = true; button.textContent = "正在登录……";
    card.querySelectorAll(".alert").forEach(node => node.remove());
    try {
      session = await client.login(email.input.value.trim(), password.input.value);
      password.input.value = "";
      privateNavigation(); await route();
    } catch (error) { message(error.message, true, card); button.disabled = false; button.textContent = "登录后台"; }
  });
}

async function inbox() {
  const {data} = await client.list(session.idToken);
  const records = Object.entries(data || {}).map(([id, record]) => ({...record,id})).sort((a,b) => b.created_at-a.created_at);
  const heading = el("div", "admin-heading"); const title = el("div");
  title.append(el("span", "eyebrow", "那些关于相识的来信"), el("h1", "", "私人信箱"), el("p", "muted", "每一份回答，都只在这里被看见。"));
  const summary = el("div", "inbox-summary"); summary.append(el("strong", "", String(records.length)), el("span", "", `份回答 · ${records.filter(r => !r.is_read).length} 份未读`));
  heading.append(title, summary); main.replaceChildren(heading);
  if (!records.length) {
    const empty = el("div", "empty-state"); empty.append(el("h2", "", "静候第一份回答"), el("p", "muted", "把问卷链接分享出去，让相识从这里开始。")); main.append(empty); return;
  }
  const list = el("div", "record-list");
  for (const record of records) {
    const row = link("", "#answer/" + record.id, "record-row"); const person = el("div", "record-person");
    const nickname = record.nickname || "未留昵称的朋友";
    const info = el("div"); info.append(el("h2", "", nickname), el("time", "", displayTime(record.created_at) + " 北京时间"));
    person.append(el("span", "avatar", [...nickname][0]), info);
    row.append(person, el("span", "status " + (record.is_read ? "read" : "unread"), record.is_read ? "已读" : "未读"), el("span", "view-label", "查看回答")); list.append(row);
  }
  main.append(list);
}

async function detail(id) {
  const {data:record} = await client.detail(id, session.idToken);
  if (!record) throw new Error("这份回答不存在或已被删除。");
  const article = el("article", "detail-panel"); const heading = el("div", "detail-heading");
  heading.append(el("span", "eyebrow", "一份关于相识的回答"), el("h1", "", record.nickname || "未留昵称的朋友"), el("p", "muted small", displayTime(record.created_at) + " · 北京时间"), el("p", "muted small", "小红书昵称：" + (record.nickname || "未填写")), el("span", "status " + (record.is_read ? "read" : "unread"), record.is_read ? "已读" : "未读"));
  article.append(heading);
  for (const answer of Object.values(record.answers || {}).filter(Boolean)) {
    const section = el("section", "answer-block"); section.append(el("h2", "", answer.question), el("p", answer.answer ? "answer-text" : "skipped", answer.answer || "这道题，暂时留白。")); article.append(section);
  }
  const actions = el("div", "detail-actions");
  const mark = el("button", "button secondary", record.is_read ? "标为未读" : "标为已读"); mark.type = "button";
  mark.addEventListener("click", async () => { mark.disabled = true; try { await client.mark(id, !record.is_read, session.idToken); await detail(id); } catch (error) { mark.disabled = false; message(error.message, true); } });
  const remove = el("button", "text-button danger", "删除这份回答"); remove.type = "button";
  remove.addEventListener("click", async () => {
    if (!confirm("确定删除这份回答吗？删除后无法在后台恢复。")) return;
    remove.disabled = true;
    try { await client.remove(id, session.idToken); location.hash = "inbox"; }
    catch (error) { remove.disabled = false; message(error.message, true); }
  });
  actions.append(mark, remove); article.append(actions);
  main.replaceChildren(link("回到所有回答", "#inbox", "text-link back-link"), article);
}

async function editQuestions() {
  const current = await client.getConfig();
  const fallback = current.data || await (await fetch("./questions.json", {cache:"no-store"})).json();
  const site = validateSite(fallback);
  const heading = el("div", "editor-heading"); heading.append(el("h1", "", "编辑问卷"), el("p", "muted", "保存后刷新公开问卷即可生效，已经收到的回答会保留原来的问题。"));
  const form = el("form", "editor-form"); const opening = el("section", "editor-card");
  const name = inputField("网站名称", "site_name", site.site_name, "text", 40); name.input.required = true;
  const intro = inputField("开场介绍（选填）", "intro", site.intro, "textarea", 1000);
  opening.append(name.label, intro.label); form.append(opening);
  const list = el("div"); const count = el("p", "muted small"); const add = el("button", "button secondary", "添加一个问题"); add.type = "button";
  function update() { const rows = [...list.children]; count.textContent = `${rows.length} / 20 个问题`; add.disabled = rows.length >= 20; rows.forEach(row => { row.querySelector("button").disabled = rows.length <= 1; }); }
  function addRow(question) {
    const row = el("section", "editor-card"); row.dataset.id = question.id;
    const bar = el("div", "editor-row-heading"); const remove = el("button", "text-button danger", "移除此问题"); remove.type = "button";
    remove.addEventListener("click", () => { if (list.children.length > 1) { row.remove(); update(); } });
    bar.append(el("h3", "", "问题内容"), remove);
    const title = inputField("问题标题", "question_title", question.title, "text", 200); title.input.required = true;
    const hint = inputField("填写提示（选填）", "question_hint", question.hint || "", "textarea", 500);
    row.append(bar, title.label, hint.label); list.append(row); update(); return row;
  }
  for (const q of site.questions) addRow(q);
  add.addEventListener("click", () => { if (list.children.length < 20) addRow({id:"question_" + crypto.randomUUID().replaceAll("-", "").slice(0,12), title:"", hint:""}).querySelector("input").focus(); });
  const actions = el("div", "editor-actions"); const save = el("button", "button", "保存问卷"); save.type = "submit";
  actions.append(el("p", "muted small", "所有问题仍然允许访客跳过。"), save);
  form.append(count, list, add, actions); main.replaceChildren(heading, form);
  form.addEventListener("submit", async event => {
    event.preventDefault(); save.disabled = true;
    try {
      const next = {...site, site_name:name.input.value.trim(), intro:intro.input.value.trim(), questions:[...list.children].map(row => ({id:row.dataset.id,title:row.querySelector("input").value.trim(),hint:row.querySelector("textarea").value.trim()}))};
      await client.saveConfig(next, session.idToken, current.etag);
      await editQuestions(); message("问卷已保存，公开页面刷新后即可看到。");
    } catch (error) { save.disabled = false; message(error.message, true); }
  });
}

async function route() {
  if (!client) return;
  if (!session || session.expiresAt <= Date.now()) { session = null; privateNavigation(); loginScreen(); return; }
  main.className = "wrap admin-page";
  try {
    if (location.hash === "#questions") await editQuestions();
    else { const match = location.hash.match(/^#answer\/([a-f0-9-]{36})$/); if (match) await detail(match[1]); else await inbox(); }
  } catch (error) {
    if (error.status === 401 || error.status === 403) { logout(); message("登录已过期或账号暂无权限，请重新登录。", true); }
    else message(error.message, true);
  }
}
window.addEventListener("hashchange", route);
privateNavigation();
try { client = await connect(); await route(); }
catch (error) { main.replaceChildren(el("div", "alert error", error.message)); }
