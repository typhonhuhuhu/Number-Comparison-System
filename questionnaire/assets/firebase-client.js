// Firebase web configuration is public metadata. Passwords and tokens are never
// shipped in this file; the database Security Rules enforce every permission.
export const NAMESPACE = "jianzi_questionnaire_v1";
export const ADMIN_ROLES = "jianzi_questionnaire_admins";
export const chars = value => [...String(value)].length;

export function validateSite(site) {
  if (!site || typeof site.site_name !== "string" || !site.site_name.trim() || chars(site.site_name) > 40) throw new Error("请填写网站名称，最多 40 字。");
  if (typeof site.intro !== "string" || chars(site.intro) > 1000) throw new Error("开场介绍最多 1,000 字。");
  const questions = Array.isArray(site.questions) ? site.questions : Object.values(site.questions || {});
  if (!questions.length || questions.length > 20 || questions.some(q => !q)) throw new Error("请保留 1–20 道问题。");
  const seen = new Set();
  for (const q of questions) {
    if (!/^[a-z][a-z0-9_]{0,49}$/.test(q.id) || seen.has(q.id)) throw new Error("问题标识无效或重复。");
    if (typeof q.title !== "string" || !q.title.trim() || chars(q.title) > 200) throw new Error("每个问题都需要标题，最多 200 字。");
    if (typeof (q.hint ?? "") !== "string" || chars(q.hint || "") > 500) throw new Error("填写提示最多 500 字。");
    seen.add(q.id);
  }
  return {...site, questions};
}

export function makeSubmission(site, values, nickname, consent) {
  const answers = site.questions.map(q => ({id:q.id, question:q.title, answer:String(values[q.id] || "").trim()}));
  nickname = String(nickname).trim();
  if (chars(nickname) > 80 || answers.some(a => chars(a.answer) > 2000)) throw new Error("昵称最多 80 字，每道回答最多 2,000 字。");
  if (!nickname && !answers.some(a => a.answer)) throw new Error("请至少留下一条回答或昵称。");
  if (!consent) throw new Error("请先确认你已了解回答的查看范围。");
  return {nickname, answers, consent:true, created_at:{".sv":"timestamp"}, is_read:false};
}

export class FirebaseClient {
  constructor(config, fetcher = globalThis.fetch.bind(globalThis)) {
    const base = new URL(config.databaseURL);
    if (base.protocol !== "https:" || !/\.(firebasedatabase\.app|firebaseio\.com)$/.test(base.hostname) || base.pathname !== "/" || base.search || base.username || base.password) throw new Error("Firebase 数据库地址无效。");
    if (!config.apiKey) throw new Error("Firebase 配置尚未完成。");
    this.base = base.origin;
    this.key = config.apiKey;
    this.fetcher = fetcher;
  }

  async request(url, options = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 18000);
    try {
      const response = await this.fetcher(url, {...options, signal:controller.signal, credentials:"omit", cache:"no-store", referrerPolicy:"no-referrer"});
      const data = await response.json();
      if (!response.ok) {
        const error = new Error(response.status === 412 ? "问卷已在其他页面修改，请刷新后重新编辑。" : response.status === 401 || response.status === 403 ? "暂无访问权限，请确认管理员登录和数据库权限设置。" : "服务暂时无法连接，请稍后重试。");
        error.status = response.status;
        error.code = typeof data.error === "object" ? data.error?.message : data.error;
        throw error;
      }
      return {data, etag:response.headers.get("etag")};
    } catch (error) {
      if (error.name === "AbortError" || error instanceof TypeError) throw new Error("连接超时或网络不可用。请保留填写内容，稍后重试。");
      throw error;
    } finally { clearTimeout(timer); }
  }

  database(path, {method = "GET", body, token, etag, readEtag = false} = {}) {
    const url = new URL(this.base + "/" + path.split("/").map(encodeURIComponent).join("/") + ".json");
    if (token) url.searchParams.set("auth", token);
    const headers = {};
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (readEtag) headers["X-Firebase-ETag"] = "true";
    if (etag) headers["if-match"] = etag;
    return this.request(url.toString(), {method, headers, body:body === undefined ? undefined : JSON.stringify(body)});
  }

  async privacyProtected() {
    // This key cannot be a valid submission UUID, so no visitor answers are read.
    try { await this.database(NAMESPACE + "/submissions/_privacy_probe_"); return false; }
    catch (error) { if (error.status === 401 || error.status === 403) return true; throw error; }
  }

  getConfig() { return this.database(NAMESPACE + "/config", {readEtag:true}); }
  async saveConfig(site, token, etag) {
    validateSite(site);
    if (!etag) throw new Error("未能读取问卷版本，请刷新页面后重试。");
    return this.database(NAMESPACE + "/config", {method:"PUT", token, etag, body:{...site, enabled:true, updated_at:{".sv":"timestamp"}}});
  }
  async submit(site, values, nickname, consent, id = crypto.randomUUID()) {
    const payload = makeSubmission(site, values, nickname, consent);
    if (!await this.privacyProtected()) throw new Error("问卷暂时无法接收回答，请稍后再试。");
    await this.database(NAMESPACE + "/submissions/" + id, {method:"PUT", body:payload});
    return id;
  }
  async login(email, password) {
    try {
      const {data} = await this.request("https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=" + encodeURIComponent(this.key), {
        method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({email, password, returnSecureToken:true}),
      });
      const session = {idToken:data.idToken, uid:data.localId, expiresAt:Date.now() + Number(data.expiresIn)*1000};
      const role = await this.database(ADMIN_ROLES + "/" + session.uid, {token:session.idToken});
      if (role.data !== true) throw new Error("此账号没有问卷管理权限。");
      return session;
    } catch (error) {
      if (["INVALID_LOGIN_CREDENTIALS","INVALID_PASSWORD","EMAIL_NOT_FOUND","INVALID_EMAIL"].includes(error.code)) throw new Error("邮箱或密码不正确。");
      if (["OPERATION_NOT_ALLOWED","CONFIGURATION_NOT_FOUND"].includes(error.code)) throw new Error("管理员登录尚未配置，请先完成 Firebase Authentication 设置。");
      throw error;
    }
  }
  list(token) { return this.database(NAMESPACE + "/submissions", {token}); }
  detail(id, token) { return this.database(NAMESPACE + "/submissions/" + id, {token}); }
  mark(id, isRead, token) { return this.database(NAMESPACE + "/submissions/" + id, {method:"PATCH", token, body:{is_read:isRead}}); }
  remove(id, token) { return this.database(NAMESPACE + "/submissions/" + id, {method:"DELETE", token}); }
}

export async function connect() {
  const response = await fetch("./firebase-config.json", {cache:"no-store"});
  if (!response.ok) throw new Error("网站配置暂时无法加载，请稍后重试。");
  return new FirebaseClient(await response.json());
}

export function el(tag, className = "", text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function displayTime(value) {
  return new Intl.DateTimeFormat("sv-SE", {timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hour12:false}).format(new Date(value));
}
