// 光速🌀采集 · iDuanJu idj1 video plugin (MacCMS JSON API)
// Converted from a TVBox type-1 site: https://api.guangsuapi.com/api.php/provide/vod/from/gsm3u8
// Only the site's public JSON catalogue API is used (ac=list / videolist / detail).
// No login, VIP, paywall bypass, DRM circumvention or third-party extraction.
const BASE = "https://api.guangsuapi.com/api.php/provide/vod/from/gsm3u8"; // no trailing slash
const API_ORIGIN = "https://api.guangsuapi.com"; // scheme://host, used as Referer
const UA = "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36";

function str(v) { return v == null ? "" : String(v).trim(); }
function fail(code, message) { throw host.error(code, message); }
function stripTags(s) {
  return str(s).replace(/<[^>]*>/g, " ").replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, function (_, n) { return String.fromCharCode(Number(n)); })
    .replace(/\s+/g, " ").trim();
}
function absUrl(v) {
  let u = str(v).replace(/&amp;/g, "&");
  if (!u || /^(?:data:|blob:|javascript:)/i.test(u)) return "";
  if (u.startsWith("//")) return "https:" + u;
  if (u.startsWith("/")) return API_ORIGIN + u;
  return /^https?:\/\//i.test(u) ? u : "";
}
function httpsUrl(u) {
  const s = str(u);
  if (s.startsWith("http://")) return "https://" + s.slice(7);
  return s;
}
function parseFirstJson(body) {
  body = body.replace(/^\uFEFF/, "");
  try { return JSON.parse(body); } catch (e) { /* fall through to first-object scan */ }
  // Some MacCMS servers append a <script> tag after the JSON (e.g. /template/default/assets/js/user.js).
  // Scan for the end of the first top-level object and parse only that.
  let depth = 0, inStr = false, esc = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (inStr) { if (esc) esc = false; else if (ch === "\\") esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') { inStr = true; continue; }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) {
        try { return JSON.parse(body.slice(0, i + 1)); } catch (e2) { return null; }
      }
    }
  }
  return null;
}
async function getJson(url) {
  let r;
  try {
    r = await host.http.request({
      url: url,
      headers: { Accept: "application/json, text/plain, */*", "Accept-Language": "zh-CN,zh;q=0.9", "User-Agent": UA, Referer: API_ORIGIN + "/" },
      timeout: 20000
    });
  } catch (e) { fail("E_NETWORK", "请求失败：" + str(e && e.message || e)); }
  if (!r || r.status < 200 || r.status >= 300) fail(r && r.status === 404 ? "E_NOT_FOUND" : "E_HTTP", "请求失败（HTTP " + (r ? r.status : 0) + "）");
  const j = parseFirstJson(str(r.body));
  if (!j) fail("E_PARSE", "接口返回的不是 JSON，源可能已变更");
  return j;
}
async function cms(params) {
  const qs = Object.keys(params).map(function (k) { return encodeURIComponent(k) + "=" + encodeURIComponent(params[k]); }).join("&");
  const j = await getJson(BASE + "?" + qs);
  if (j && (j.code === 0 || j.code === "0")) fail("E_PARSE", "接口返回错误：" + str(j.msg || j.message || ""));
  return j;
}
function toItem(v) {
  const id = str(v.vod_id);
  const title = stripTags(v.vod_name);
  if (!id || !title) return null;
  const item = { id: id, title: title };
  const cover = absUrl(v.vod_pic);
  if (cover) item.cover = cover;
  const remarks = str(v.vod_remarks);
  if (remarks) item.remarks = remarks;
  const actors = str(v.vod_actor).split(/[,、\/;；]+/).map(function (s) { return s.trim(); }).filter(Boolean);
  if (actors.length) item.actors = actors;
  const tags = [];
  if (str(v.type_name)) tags.push(str(v.type_name));
  if (str(v.vod_class)) tags.push(str(v.vod_class));
  if (str(v.vod_year) && v.vod_year !== "0") tags.push(str(v.vod_year));
  if (tags.length) item.tags = tags;
  return item;
}
function parsePlayLines(vodPlayFrom, vodPlayUrl) {
  const froms = str(vodPlayFrom).split("$$$");
  const urls = str(vodPlayUrl).split("$$$");
  const lines = [];
  for (let li = 0; li < urls.length; li++) {
    const raw = str(urls[li]);
    if (!raw) continue;
    const name = str(froms[li]) || ("线路 " + (li + 1));
    const eps = [];
    const segs = raw.split("#");
    for (let ei = 0; ei < segs.length; ei++) {
      const seg = str(segs[ei]);
      if (!seg) continue;
      let epName = "", epUrl = "";
      const d = seg.indexOf("$");
      if (d >= 0) { epName = str(seg.slice(0, d)); epUrl = str(seg.slice(d + 1)); }
      else { epUrl = seg; }
      if (!epUrl) continue;
      if (!epName) epName = "第" + (ei + 1) + "集";
      eps.push({ id: "L" + li + "E" + ei, name: epName, url: epUrl });
    }
    if (eps.length) lines.push({ name: name, episodes: eps });
  }
  return lines;
}
function pickStreamUrl(u) {
  if (/\.(m3u8|mp4)(\?|#|$)/i.test(u)) return httpsUrl(u);
  return "";
}
let classCache = null;
async function getClasses() {
  if (classCache) return classCache;
  const j = await cms({ ac: "list" });
  const arr = Array.isArray(j.class) ? j.class : [];
  let cats = arr.map(function (c) {
    return { id: str(c.type_id), name: str(c.type_name), pid: str(c.type_pid) };
  }).filter(function (c) { return c.id && c.name; });
  // Parent categories (type_pid = 0, referenced by children) hold 0-1 items;
  // the real content lives in the child classes. Expose only leaf categories.
  const parentIds = {};
  cats.forEach(function (c) { if (c.pid && c.pid !== "0") parentIds[c.pid] = true; });
  const leaves = cats.filter(function (c) { return !parentIds[c.id]; });
  if (leaves.length) cats = leaves;
  cats = cats.map(function (c) { return { id: c.id, name: c.name }; });
  if (!cats.length) cats = [{ id: "0", name: "全部" }];
  classCache = cats;
  return cats;
}
export default {
  async home() {
    const cats = await getClasses();
    return { categories: cats, items: [] };
  },
  async category({ id = "0", page = 1 } = {}) {
    const p = Math.max(1, Math.floor(Number(page) || 1));
    const params = { ac: "videolist", pg: p };
    if (id && id !== "0") params.t = id;
    const j = await cms(params);
    const items = (Array.isArray(j.list) ? j.list : []).map(toItem).filter(Boolean);
    const pagecount = Number(j.pagecount || p);
    return { items: items, page: p, hasMore: items.length > 0 && p < pagecount, nextOffset: p + 1 };
  },
  async search({ keyword = "", page = 1 } = {}) {
    const q = str(keyword);
    if (!q) return { items: [], page: 1, hasMore: false };
    const p = Math.max(1, Math.floor(Number(page) || 1));
    const j = await cms({ ac: "videolist", wd: q, pg: p });
    const items = (Array.isArray(j.list) ? j.list : []).map(toItem).filter(Boolean);
    const pagecount = Number(j.pagecount || p);
    return { items: items, page: p, hasMore: items.length > 0 && p < pagecount, nextOffset: p + 1 };
  },
  async detail({ id } = {}) {
    const vid = str(id);
    if (!vid) fail("E_PARSE", "缺少影片 ID");
    const j = await cms({ ac: "detail", ids: vid });
    const v = (Array.isArray(j.list) ? j.list : [])[0];
    if (!v) fail("E_NOT_FOUND", "未找到该影片");
    const lines = parsePlayLines(v.vod_play_from, v.vod_play_url);
    if (!lines.length) fail("E_PARSE", "该影片暂无可播放的线路");
    const out = {
      id: String(v.vod_id),
      title: stripTags(v.vod_name),
      lines: lines.map(function (l) { return { name: l.name, episodes: l.episodes.map(function (e) { return { id: e.id, name: e.name }; }) }; })
    };
    const cover = absUrl(v.vod_pic);
    if (cover) out.cover = cover;
    const desc = stripTags(v.vod_content || v.vod_blurb);
    if (desc) out.desc = desc;
    const actors = str(v.vod_actor).split(/[,、\/;；]+/).map(function (s) { return s.trim(); }).filter(Boolean);
    if (actors.length) out.actors = actors;
    if (str(v.vod_director)) out.director = str(v.vod_director);
    const tags = [];
    if (str(v.type_name)) tags.push(str(v.type_name));
    if (str(v.vod_area)) tags.push(str(v.vod_area));
    if (str(v.vod_year) && v.vod_year !== "0") tags.push(str(v.vod_year));
    if (tags.length) out.tags = tags;
    return out;
  },
  async play({ id, episodeId, line } = {}) {
    const vid = str(id);
    const j = await cms({ ac: "detail", ids: vid });
    const v = (Array.isArray(j.list) ? j.list : [])[0];
    if (!v) fail("E_NOT_FOUND", "未找到该影片");
    const lines = parsePlayLines(v.vod_play_from, v.vod_play_url);
    if (!lines.length) fail("E_PARSE", "该影片暂无可播放的线路");
    let li = 0, ei = 0;
    const m = /^L(\d+)E(\d+)$/.exec(str(episodeId));
    if (m) { li = Number(m[1]); ei = Number(m[2]); }
    if (line) {
      const found = lines.findIndex(function (l) { return l.name === str(line); });
      if (found >= 0) li = found;
    }
    const ep = (lines[li] && lines[li].episodes[ei]) || (lines[0] && lines[0].episodes[0]);
    if (!ep) fail("E_PARSE", "未找到该集播放地址");
    let url = str(ep.url);
    let direct = pickStreamUrl(url);
    if (!direct) {
      // Share short-link (/play/xxx, /share/xxx): follow it once; take the final .m3u8/.mp4.
      let r = null;
      try {
        r = await host.http.request({ url: httpsUrl(url), headers: { "User-Agent": UA, Referer: API_ORIGIN + "/" }, timeout: 20000 });
      } catch (e) { r = null; }
      const finalUrl = (r && str(r.url)) || "";
      const body = (r && str(r.body)) || "";
      direct = pickStreamUrl(finalUrl);
      if (!direct) {
        const mm = body.match(/https?:\/\/[^\s"'\\]+\.m3u8(?:\?[^\s"'\\]*)?/i);
        if (mm) direct = httpsUrl(mm[0]);
      }
      if (!direct) fail("E_PARSE", "该线路为分享短链，本机未能解析出直链（可能需在手机上重试）");
    }
    const format = /\.m3u8(\?|#|$)/i.test(direct) ? "hls" : "mp4";
    return { streams: [{ url: direct, format: format, name: (lines[li] && lines[li].name) || "默认线路", headers: { Referer: API_ORIGIN + "/" } }] };
  }
};
