(() => {
  const byId = id => document.getElementById("sl-" + id);
  const form = byId("form"), status = byId("status"), result = byId("result");
  const list = byId("list"), search = byId("search"), retry = byId("retry");
  const api = "/api/site-links";
  const notice = (text, error = false) => {
    status.classList.toggle("sl-error", error);
    status.textContent = text;
  };

  async function request(url, options) {
    const res = await fetch(url, { ...options, signal: AbortSignal.timeout(15000) });
    if (res.status === 403 && !options) {
      document.getElementById("site-links").hidden = true;
      return null;
    }
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) throw Error(data?.error || "Штаб не ответил. Повторите попытку.");
    return data;
  }

  function linkRow(item) {
    const row = document.createElement("div"), text = document.createElement("div");
    row.className = "sl-row";
    text.className = "sl-text";
    const link = document.createElement("a");
    link.href = item.short;
    link.textContent = item.short;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    const long = document.createElement("span");
    long.className = "sl-target";
    long.textContent = long.title = item.url;
    const copy = document.createElement("button");
    copy.type = "button";
    copy.textContent = "Копировать";
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(item.short);
        copy.textContent = "Скопировано";
        setTimeout(() => { copy.textContent = "Копировать"; }, 2000);
      } catch {
        const range = document.createRange();
        range.selectNodeContents(link);
        const selection = getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        notice("Ссылка выделена. Скопируйте её вручную.");
      }
    };
    text.append(link, long);
    row.append(text, copy);
    return row;
  }

  let version = 0, timer;
  async function load(initial = false) {
    const id = ++version;
    retry.hidden = true;
    try {
      const data = await request(api + (search.value.trim() ? "?q=" + encodeURIComponent(search.value.trim()) : ""));
      if (id !== version || !data) return;
      form.hidden = !data.can_create;
      byId("history").hidden = false;
      if (initial) notice("");
      list.replaceChildren(...data.items.map(linkRow));
      if (!data.items.length || data.more) {
        const note = document.createElement("small");
        note.textContent = data.more ? "Показаны последние 10. Уточните поиск, чтобы найти другие." : "Ссылок не найдено.";
        list.append(note);
      }
    } catch {
      if (id !== version) return;
      if (initial) notice("Не удалось загрузить ссылки.", true);
      else list.textContent = "История не загрузилась.";
      retry.hidden = false;
    }
  }
  retry.onclick = () => load(byId("history").hidden);
  search.oninput = () => {
    clearTimeout(timer);
    version++;
    timer = setTimeout(() => load(), 300);
  };
  const input = byId("url");
  input.oninput = () => { result.hidden = true; notice(""); };
  form.onsubmit = async event => {
    event.preventDefault();
    const submit = form.querySelector("button");
    if (submit.disabled) return;
    submit.disabled = input.readOnly = true;
    result.hidden = true;
    notice("Проверяю ссылку…");
    try {
      const data = await request(api, {method:"POST", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({url:input.value.trim()})});
      notice(data.created ? "Короткая ссылка готова" : "Для этого адреса уже есть короткая ссылка");
      result.replaceChildren(linkRow(data.item));
      result.hidden = false;
      search.value = "";
      clearTimeout(timer);
      load();
    } catch (err) {
      notice(err.name === "Error" ? err.message : "Не удалось получить ссылку. Повторите попытку.", true);
    } finally {
      submit.disabled = input.readOnly = false;
    }
  };
  load(true);
})();
