import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const html = readFileSync(new URL("../site/public/marketing/telegram/materials/index.html", import.meta.url), "utf8");
const script = html.slice(html.indexOf("function isPostDraft("), html.indexOf("// Поиск без учёта регистра"));
const readyDraft = {
  key: "guide", title: "Материал", delivery_mode: "post", active: 0,
  post_delivery: { post: "https://t.me/potok_gitelman/3578", qualify: true },
};

function formFixture() {
  const elements = new Map();
  const writes = [];
  const messages = [];
  const fields = ["delivery_mode", "active", "key", "title", "note", "text", "condition", "qual", "poll_key",
    "ask_text", "list_key", "default_buttons", "sub_channel", "sub_link", "sub_text"];
  const element = id => {
    if (!elements.has(id)) elements.set(id, { value: "", classList: { toggle() {} }, querySelector: () => ({ firstChild: {} }) });
    return elements.get(id);
  };
  const form = Object.fromEntries(fields.map(field => [field, element(field)]));
  form.text.oninput = () => {};
  form.reset = () => {
    for (const field of fields) Object.assign(form[field], { value: "", checked: false });
    form.active.checked = true;
    form.default_buttons.checked = true;
  };
  let config;
  const context = {
    document: { getElementById: element }, mf: form,
    QUAL: "qual", esc: String, link: key => "https://t.me/PotokGitelmanabot?start=" + key,
    syncCond() {}, subSum() {}, fuSum() {}, readButtons: () => [], readFollowups: () => [],
    say: (ok, text) => messages.push({ ok, text }),
    async post(path, body) { writes.push({ path, body }); return { ok: true }; },
    loadMaterials() {},
  };
  element("file").files = [];
  runInNewContext(script, context);
  context.postEditor = {
    load(settings) { config = settings; },
    async settings(active) {
      if (active && !config?.post) throw new Error("Укажите ссылку на пост с файлом");
      return config;
    },
  };
  return {
    writes, messages, form, label: () => element("material-save").textContent,
    edit: context.editMaterial, submit: () => form.onsubmit({ preventDefault() {} }),
  };
}

test("ordinary save activates a ready post draft and retains qualification", async () => {
  const f = formFixture();
  f.edit(readyDraft);
  assert.equal(f.writes.length, 0);
  assert.equal(f.label(), "Сохранить и активировать");
  await f.submit();
  assert.equal(f.writes[0].body.active, true);
  assert.equal(f.writes[0].body.post_delivery.qualify, true);
  assert.match(f.messages[0].text, /Материал активен/);
});

test("a post still needs its link to activate and can explicitly be saved as a draft", async () => {
  const f = formFixture();
  f.edit({ ...readyDraft, post_delivery: { post: "" } });
  await f.submit();
  assert.equal(f.writes.length, 0);
  assert.match(f.messages[0].text, /Укажите ссылку/);
  f.form.active.checked = false;
  f.form.active.onchange();
  assert.equal(f.label(), "Сохранить черновик");
  await f.submit();
  assert.equal(f.writes[0].body.active, false);
});

test("an inactive file keeps its status and a new post is active on save", async () => {
  const f = formFixture();
  f.edit({ key: "legacy", title: "Файл", active: 0, delivery_mode: "file" });
  assert.equal(f.label(), "Сохранить");
  await f.submit();
  assert.equal(f.writes[0].body.active, false);
  f.edit(null);
  f.form.delivery_mode.value = "post";
  f.form.delivery_mode.onchange();
  assert.equal(f.form.active.checked, true);
  assert.equal(f.label(), "Сохранить и активировать");
});
