import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const html = readFileSync(new URL("../site/public/marketing/telegram/materials/index.html", import.meta.url), "utf8");
const subscriptionScript = html.slice(html.indexOf("function syncSubscription("), html.indexOf('var QUAL ='));
const followupScript = html.slice(html.indexOf("function fillFollowupPoll("), html.indexOf("function fuSum("));
const script = followupScript + subscriptionScript + html.slice(html.indexOf("function isPostDraft("), html.indexOf("// Поиск без учёта регистра"));
const readyDraft = {
  key: "guide", title: "Материал", delivery_mode: "post", active: 0,
  post_delivery: { post: "https://t.me/potok_gitelman/3578", qualify: true },
};

function formFixture() {
  const elements = new Map();
  const writes = [];
  const messages = [];
  const rows = [];
  const polls = [{ key: "read_check", title: "Прочитали?" }, { key: "other", title: "Другой" }];
  const fields = ["delivery_mode", "active", "key", "title", "note", "text", "condition", "qual", "poll_key",
    "ask_text", "list_key", "default_buttons", "sub_enabled", "sub_channel", "sub_link", "sub_text"];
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
    document: { getElementById: element, querySelectorAll: selector => selector === "#fus .furow" ? rows : [] },
    mf: form, polls, Option: class { constructor(text, value) { Object.assign(this, { text, value }); } },
    QUAL: "qual", esc: String, link: key => "https://t.me/PotokGitelmanabot?start=" + key,
    syncCond() {}, fuSum() {}, readButtons: () => [],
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
    writes, messages, form, polls, rows, element, fillPoll: context.fillFollowupPoll,
    label: () => element("material-save").textContent,
    edit: context.editMaterial, submit: () => form.onsubmit({ preventDefault() {} }),
  };
}

function followup(kind, value = "", text = "") {
  const warning = { hidden: true };
  const poll = {
    value, closest: () => row, focus() { this.focused = true; }, setAttribute(k, v) { this[k] = v; },
    replaceChildren(option) { this.options = [option]; }, add(option) { this.options.push(option); },
  };
  const fields = { select: { value: kind }, "input[type=number]": { value: "30" }, textarea: { value: text },
    ".top input[type=text]": { value: kind === "material" ? value : "" }, ".fu-poll": poll, ".fu-warning": warning };
  const row = { poll, warning, _f: {}, querySelector: selector => fields[selector] };
  return row;
}

test("missing poll prevents file and post saves, focuses the row and keeps the draft", async () => {
  for (const material of [null, readyDraft]) {
    const f = formFixture();
    f.edit(material);
    const row = followup("poll", "", "Вступление");
    f.rows.push(followup("material", "previous"), row);
    await f.submit();
    assert.equal(f.writes.length, 0);
    assert.equal(f.element("fuwrap").open, true);
    assert.equal(row.poll.focused, true);
    assert.equal(row.warning.hidden, false);
    assert.match(row.warning.textContent, /Выберите опрос/);
    row.poll.value = "read_check";
    await f.submit();
    assert.deepEqual(JSON.parse(JSON.stringify(f.writes[0].body.followups)), [
      { after_min: 30, material: "previous" }, { after_min: 30, poll: "read_check", text: "Вступление" },
    ]);
  }
});

test("poll options keep the stored key and never silently substitute a different poll", async () => {
  const f = formFixture();
  f.edit(null);
  const row = followup("poll");
  f.rows.push(row);
  f.fillPoll(row.poll, "");
  assert.deepEqual(row.poll.options.map(o => o.value), ["", "read_check", "other"]);
  assert.equal(row.poll.value, "");
  f.fillPoll(row.poll, "other");
  assert.equal(row.poll.value, "other");
  f.polls.pop();
  f.fillPoll(row.poll, row.poll.value);
  assert.equal(row.poll.options.at(-1).value, "other");
  await f.submit();
  assert.match(row.warning.textContent, /недоступен/);
  f.polls.length = 0;
  await f.submit();
  assert.match(row.warning.textContent, /создайте опрос/);
  assert.equal(f.writes.length, 0);
});

test("file subscription defaults only fill on enable and existing settings survive editing", async () => {
  const f = formFixture();
  f.edit(null);
  assert.equal(f.form.sub_enabled.checked, false);
  assert.equal(f.form.sub_channel.value, "");
  await f.submit();
  assert.equal(f.writes.at(-1).body.sub_channel, null);

  f.form.sub_enabled.checked = true;
  f.form.sub_enabled.onchange();
  assert.equal(f.form.sub_channel.value, "@potok_gitelman");
  assert.equal(f.form.sub_link.value, "https://t.me/potok_gitelman");
  await f.submit();
  assert.equal(f.writes.at(-1).body.sub_channel, "@potok_gitelman");

  f.edit({ key: "existing", title: "Файл", delivery_mode: "file", sub_channel: "@existing", sub_link: "https://t.me/existing" });
  assert.equal(f.form.sub_enabled.checked, true);
  await f.submit();
  assert.equal(f.writes.at(-1).body.sub_channel, "@existing");
  assert.equal(f.writes.at(-1).body.sub_link, "https://t.me/existing");

  f.form.sub_enabled.checked = false;
  f.form.sub_enabled.onchange();
  await f.submit();
  assert.equal(f.writes.at(-1).body.sub_channel, null);
  assert.equal(f.writes.at(-1).body.sub_link, null);
});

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
