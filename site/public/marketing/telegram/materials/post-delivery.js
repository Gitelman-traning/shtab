/* Редактор сценария и локальный предпросмотр в общей форме материалов. */
function createPostEditor(schema, api, say) {
  const get = id => document.getElementById(id);
  const form = get("post-fields");
  const preview = get("post-preview");
  form.innerHTML = `
    <section class="post-step">
      <h3>Квалификация</h3>
      <label><input type="checkbox" id="pd-qualify"> Задать вопросы перед первым сообщением</label>
      <div id="pd-qualification">
        <label for="pd-intro">Вступление к первому вопросу</label><textarea id="pd-intro"></textarea>
        <details><summary>Вопросы и переходы</summary><div id="pd-questions"></div></details>
        <p class="hint bad" id="pd-draft"></p>
      </div>
    </section>
    <section class="post-step">
      <h3>Сообщение с материалом</h3>
      <p class="hint">Для тех, кто ещё не подписан</p>
      <label for="pd-file">Обложка</label>
      <div class="post-drop" id="pd-drop">
        <img id="pd-cover" alt="Обложка" hidden>
        <input type="file" id="pd-file" accept="image/jpeg,image/png,image/webp">
        <p class="hint">Перетащите картинку сюда или выберите файл. JPG, PNG или WebP до 10 МБ.</p>
        <button class="btn ghost" type="button" id="pd-remove" hidden>Удалить обложку</button>
      </div>
      <label for="pd-first">Текст сообщения</label><textarea id="pd-first"></textarea>
      <p class="hint" id="pd-text-limit"></p>
      <label><input type="checkbox" id="pd-separate"> Отправлять картинку отдельно от текста</label>
      <label for="pd-subscribe">Текст кнопки подписки</label><input type="text" id="pd-subscribe">
    </section>
    <section class="post-step">
      <h3>Подписка на канал</h3>
      <label for="pd-channel">Канал для проверки подписки</label><input type="text" id="pd-channel">
      <label for="pd-invite">Ссылка кнопки подписки</label><input type="text" id="pd-invite">
      <details>
        <summary>Тексты ожидания и повторной проверки</summary>
        <label for="pd-waiting">Ожидание подписки</label><textarea id="pd-waiting"></textarea>
        <label for="pd-retry">Надпись на кнопке повторной проверки</label><input type="text" id="pd-retry">
        <label for="pd-missing">Подписка не найдена</label><textarea id="pd-missing"></textarea>
        <label for="pd-checkError">Ошибка проверки</label><textarea id="pd-checkError"></textarea>
      </details>
    </section>
    <section class="post-step">
      <h3>Сообщение после подписки</h3>
      <label for="pd-post">Ссылка на пост с файлом</label><input type="text" id="pd-post" placeholder="https://t.me/potok_gitelman/1234">
      <label for="pd-final">Текст сообщения</label><textarea id="pd-final"></textarea>
      <p class="hint">Ссылка на пост добавится к сообщению автоматически.</p>
      <label><input type="checkbox" id="pd-showOpen"> Показать под сообщением кнопку «Открыть материал»</label>
      <div id="pd-open-field"><label for="pd-open">Надпись на кнопке</label><input type="text" id="pd-open"></div>
    </section>`;
  preview.innerHTML = `
    <h3>Как увидит человек</h3>
    <label><input type="checkbox" id="pd-already"> Человек уже подписан</label>
    <div class="post-tabs" role="group" aria-label="Этап предпросмотра">
      <button type="button" class="btn ghost" data-post-tab="questions">Вопросы</button>
      <button type="button" class="btn ghost" data-post-tab="subscription">Подписка</button>
      <button type="button" class="btn ghost" data-post-tab="delivery">Выдача</button>
    </div>
    <div id="pd-preview-content"></div>`;

  const questions = new Map(schema.questions.map(q => [q.id, q]));
  const unresolved = schema.questions.some(q => q.answers.some(a => a.next === "unconfirmed"));
  const tabs = [...preview.querySelectorAll("[data-post-tab]")];
  const fieldKeys = Object.keys(schema.defaults).filter(key => key !== "cover");
  const history = [];
  let tab = "questions", questionId = "owner", coverKey = null, coverFile = null, localUrl = null;

  function node(tag, text, className) {
    const el = document.createElement(tag);
    if (text != null) el.textContent = text;
    if (className) el.className = className;
    return el;
  }
  function button(text, click) {
    const el = node("button", text, "btn ghost");
    el.type = "button";
    el.onclick = click;
    return el;
  }
  function editorField(parent, id, text, multiline) {
    const label = node("label", text);
    label.htmlFor = id;
    const input = node(multiline ? "textarea" : "input");
    input.id = id;
    if (!multiline) input.type = "text";
    parent.append(label, input);
  }
  for (const q of schema.questions) {
    const section = node("div", null, "post-question");
    section.append(node("h4", q.title));
    editorField(section, `pd-q-${q.id}`, "Текст вопроса", true);
    for (const answer of q.answers) {
      const option = node("div", null, "post-option");
      editorField(option, `pd-a-${answer.id}`, answer.label, false);
      option.append(node("div", answer.next === "unconfirmed" ? "Переход пока не задан" :
        questions.get(answer.next)?.title || "Квалификация завершена", "hint"));
      section.append(option);
    }
    get("pd-questions").append(section);
  }
  const value = key => get("pd-" + key).value;
  const checked = key => get("pd-" + key).checked;
  const imageUrl = () => localUrl || (coverKey ? api + "post-cover?key=" + encodeURIComponent(coverKey) : "");

  function read() {
    const fields = Object.fromEntries(fieldKeys.map(key => [key, typeof schema.defaults[key] === "boolean" ? checked(key) : value(key).trim()]));
    fields.cover = coverKey;
    fields.questions = Object.fromEntries(schema.questions.map(q => [q.id, {
      text: value("q-" + q.id).trim(),
      answers: Object.fromEntries(q.answers.map(a => [a.id, value("a-" + a.id).trim()])),
    }]));
    return fields;
  }
  function clearLocal() {
    if (localUrl) URL.revokeObjectURL(localUrl);
    localUrl = null;
    coverFile = null;
    get("pd-file").value = "";
  }
  function load(saved) {
    const config = { ...schema.defaults, ...JSON.parse(saved || "null") };
    clearLocal();
    coverKey = config.cover;
    get("pd-already").checked = false;
    for (const key of fieldKeys) {
      if (typeof schema.defaults[key] === "boolean") get("pd-" + key).checked = config[key];
      else get("pd-" + key).value = config[key];
    }
    for (const q of schema.questions) {
      const savedQuestion = config.questions?.[q.id];
      get("pd-q-" + q.id).value = savedQuestion?.text ?? q.text;
      for (const answer of q.answers) get("pd-a-" + answer.id).value = savedQuestion?.answers?.[answer.id] ?? answer.label;
    }
    history.length = 0;
    questionId = "owner";
    tab = config.qualify ? "questions" : "subscription";
    update();
  }
  function bubble(text, image) {
    const div = node("div", null, "prev");
    if (image) {
      const img = node("img");
      img.src = image;
      img.alt = "Обложка материала";
      div.append(img);
    }
    if (text) div.append(node("div", text));
    return div;
  }
  function previewButtons(container, labels) {
    const row = node("div", null, "post-preview-actions");
    for (const label of labels) if (label) row.append(node("span", label, "btn ghost"));
    if (row.childElementCount) container.append(row);
  }
  function stepPreview() {
    const section = node("div");
    const q = questions.get(questionId);
    if (q) {
      const text = (q.id === "owner" && value("intro").trim() ? value("intro").trim() + "\n\n" : "") + value("q-" + q.id);
      section.append(bubble(text));
      const buttons = node("div", null, "post-preview-actions");
      for (const answer of q.answers) buttons.append(button(value("a-" + answer.id), () => {
        history.push(questionId);
        questionId = answer.next;
        if (questionId === "done") tab = checked("already") ? "delivery" : "subscription";
        render();
      }));
      section.append(buttons);
    } else if (questionId === "unconfirmed") {
      section.append(node("p", "Для этого ответа продолжение пока не задано.", "hint bad"));
    } else {
      section.append(node("p", "Квалификация завершена.", "hint"));
    }
    const nav = node("div", null, "post-preview-actions");
    if (history.length) nav.append(button("Назад", () => { questionId = history.pop(); render(); }));
    nav.append(button("Начать сначала", () => { questionId = "owner"; history.length = 0; render(); }));
    section.append(nav);
    return section;
  }
  function render() {
    if (tab === "questions" && !checked("qualify")) tab = "subscription";
    if (tab === "subscription" && checked("already")) tab = "delivery";
    for (const item of tabs) {
      item.hidden = item.dataset.postTab === "questions" && !checked("qualify");
      item.setAttribute("aria-pressed", String(item.dataset.postTab === tab));
      item.classList.toggle("ghost", item.dataset.postTab !== tab);
    }
    const content = get("pd-preview-content");
    if (tab === "questions") {
      content.replaceChildren(stepPreview());
      return;
    }
    if (tab === "subscription") {
      const image = imageUrl();
      const separate = image && checked("separate");
      const message = bubble(value("first"), separate ? "" : image);
      previewButtons(message, [value("subscribe"), value("retry")]);
      content.replaceChildren(...(separate ? [bubble("", image), message] : [message]));
      return;
    }
    const url = value("post").trim(), text = value("final").trim();
    const urls = text.match(/https:\/\/[^\s<>"«»]+/g) || [];
    const alreadyAdded = urls.some(part => part.replace(/[),.!;]+$/, "") === url);
    const message = bubble(text + (url && !alreadyAdded ? "\n\n" + url : ""));
    previewButtons(message, checked("showOpen") && url ? [value("open")] : []);
    content.replaceChildren(message);
  }
  function update() {
    get("pd-qualification").hidden = !checked("qualify");
    get("pd-open-field").hidden = !checked("showOpen");
    const image = get("pd-cover"), url = imageUrl();
    image.hidden = !url;
    if (url) image.src = url;
    else image.removeAttribute("src");
    get("pd-remove").hidden = !url;
    const limit = url && !checked("separate") ? 1024 : 4096;
    const warning = get("pd-text-limit");
    warning.textContent = value("first").length > limit && limit === 1024
      ? "Сократите подпись до 1024 знаков или отправьте обложку отдельно."
      : `${value("first").length} / ${limit} знаков`;
    warning.classList.toggle("bad", value("first").length > limit);
    const draft = get("pd-draft");
    draft.hidden = !unresolved;
    draft.textContent = unresolved ? "Для эксперта и коуча пока не заданы переходы. С квалификацией этот сценарий можно сохранить как черновик." : "";
    render();
  }
  function selectFile(file) {
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size < 1 || file.size > 10 * 1024 * 1024) {
      get("pd-file").value = "";
      return say(false, "Выберите обложку JPG, PNG или WebP до 10 МБ");
    }
    clearLocal();
    coverFile = file;
    coverKey = null;
    localUrl = URL.createObjectURL(file);
    get("pd-already").checked = false;
    tab = "subscription";
    update();
    preview.scrollIntoView({ block: "nearest" });
  }
  get("pd-file").onchange = event => selectFile(event.target.files[0]);
  get("pd-remove").onclick = () => { clearLocal(); coverKey = null; tab = "subscription"; get("pd-already").checked = false; update(); };
  const drop = get("pd-drop");
  drop.ondragover = event => { event.preventDefault(); drop.dataset.drag = ""; };
  drop.ondragleave = () => { delete drop.dataset.drag; };
  drop.ondrop = event => { event.preventDefault(); delete drop.dataset.drag; selectFile(event.dataTransfer.files[0]); };
  form.addEventListener("input", update);
  get("pd-already").onchange = () => {
    if (tab !== "questions") tab = checked("already") ? "delivery" : "subscription";
    render();
  };
  for (const item of tabs) item.onclick = () => {
    if (item.dataset.postTab === "subscription") get("pd-already").checked = false;
    tab = item.dataset.postTab;
    render();
  };
  async function settings(active) {
    const config = read();
    if (active && config.qualify && unresolved) throw new Error("Чтобы сохранить черновик, снимите отметку «активен». Для запуска с квалификацией нужны два перехода.");
    if (active && !config.post) throw new Error("Укажите ссылку на пост с файлом");
    if ((coverFile || coverKey) && !config.separate && config.first.length > 1024) throw new Error("Сократите подпись до 1024 знаков или отправьте обложку отдельно");
    if (coverFile) {
      const file = coverFile;
      const response = await fetch(api + "post-cover", {
        method: "POST", credentials: "same-origin", headers: { "Content-Type": file.type }, body: file,
      });
      const saved = await response.json();
      if (!response.ok || !saved.ok) throw new Error(saved.error || "Обложка не загрузилась");
      config.cover = saved.cover;
      if (coverFile === file) { coverKey = saved.cover; coverFile = null; }
    }
    return config;
  }
  return { load, settings };
}
