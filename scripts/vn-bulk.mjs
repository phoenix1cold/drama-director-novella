/** Bulk roster import: review candidates before one atomic commit. */
export const MAX_CHARACTERS = 500;
const IMAGE = /\.(?:png|jpe?g|webp|gif|avif|svg|webm|mp4)(?:[?#].*)?$/i;
const copy = value => JSON.parse(JSON.stringify(value));
export function assetPath(value) {
  const src = String(value || '').trim();
  if (src.length > 4096 || /[\u0000-\u001f\u007f\\]/.test(String(value || '')) || /^\/\//.test(src) || (/^[a-z][a-z0-9+.-]*:/i.test(src) && !/^https?:\/\//i.test(src))) throw new Error('Укажите путь внутри Foundry или HTTP(S)-адрес.');
  return src;
}
export function imageCandidates(files) {
  return [...new Set(files)].filter(src => IMAGE.test(src)).slice(0, MAX_CHARACTERS).map(src => {
    assetPath(src); let name = src.split(/[?#]/)[0].split('/').at(-1) || 'Персонаж';
    try { name = decodeURIComponent(name); } catch {}
    return { id: src, name: name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '), img: src, source: 'image' };
  });
}
export function actorCandidates(actors, users = []) {
  return [...actors].filter(a => a && a.id).map(a => {
    const owners = users.filter(u => !u.isGM && (u.character?.id === a.id || Number(a.ownership?.[u.id]) >= 3));
    return { id: a.id, actorId: a.id, name: String(a.name || 'Персонаж'), img: assetPath(a.img || a.prototypeToken?.texture?.src || ''), folder: a.folder?.name || '', playerId: owners.length === 1 ? owners[0].id : null, source: 'actor' };
  }).sort((a,b) => a.name.localeCompare(b.name));
}
export function parseCharacterImport(input) {
  if (typeof input === 'string' && input.length > 5_000_000) throw new Error('Максимальный размер файла — 5 МБ.');
  const raw = typeof input === 'string' ? JSON.parse(input) : input;
  const rows = Array.isArray(raw) ? raw : raw?.characters || raw?.chars || raw?.data;
  if (!Array.isArray(rows) || rows.length > MAX_CHARACTERS) throw new Error('Ожидается массив characters/chars, не более 500 персонажей.');
  return rows.map((row, index) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('Неверный формат персонажа ' + (index + 1));
    for (const key of ['x','y','scale','baseScale','zIndex']) if (key in row && ((typeof row[key] !== 'number' && typeof row[key] !== 'string') || row[key] === '' || !Number.isFinite(Number(row[key])))) throw new Error('Неверное поле ' + key);
    const data = copy(row);
    for (const key of ['img','activeImg','hoverSrc','_baseImg']) if (key in data) data[key] = assetPath(data[key]);
    if (data.emotions && (!Array.isArray(data.emotions) || data.emotions.length > 100)) throw new Error('Неверный список эмоций.');
    for (const emotion of data.emotions || []) {
      if (!emotion || typeof emotion !== 'object' || Array.isArray(emotion)) throw new Error('Неверная эмоция.');
      for (const key of ['img','activeImg']) if (key in emotion) emotion[key] = assetPath(emotion[key]);
    }
    for (const key of ['x','y','scale','baseScale','zIndex']) if (key in data) data[key] = Number(data[key]);
    for (const key of ['scale','baseScale']) if (key in data && (data[key] <= 0 || data[key] > 100)) throw new Error('Масштаб должен быть больше 0 и не больше 100.');
    data.name = String(data.name || 'Персонаж ' + (index + 1)).slice(0, 200);
    return { id: String(data.id || index), name: data.name, img: data.img || '', actorId: data.actorId || null, source: 'json', data };
  });
}
export function buildRoster(candidates, existing, makeChar, { skipDuplicates = true, visible = false, side = 'center' } = {}) {
  const result = copy(existing), added = [], skipped = [];
  const actorIds = new Set(existing.map(c => c.actorId).filter(Boolean));
  const images = new Set(existing.map(c => c.img).filter(Boolean));
  const sourceIds = new Set(existing.map(c => c.importSourceId).filter(Boolean));
  for (const candidate of candidates) {
    const sourceId = candidate.source + ':' + candidate.id;
    if (skipDuplicates && (sourceIds.has(sourceId) || (candidate.actorId && actorIds.has(candidate.actorId)) || (candidate.source === 'image' && images.has(candidate.img)))) { skipped.push(candidate); continue; }
    if (result.length >= MAX_CHARACTERS) throw new Error('В составе может быть не более 500 персонажей.');
    const base = makeChar(side, result.filter(c => c.side === side).length);
    const char = { ...base, ...copy(candidate.data || {}), id: base.id, name: candidate.name, img: candidate.img || '', actorId: candidate.actorId || candidate.data?.actorId || null, playerId: candidate.playerId || candidate.data?.playerId || null, visible, active: false, importSourceId: sourceId };
    char.side = ['left','center','right'].includes(char.side) ? char.side : side;
    char.slot = result.filter(c => c.side === char.side).length;
    result.push(char); added.push(char); sourceIds.add(sourceId);
    if (char.actorId) actorIds.add(char.actorId); if (char.img) images.add(char.img);
  }
  return { chars: result, added, skipped };
}

export function openBulkImport({ actors = [], users = [], chars = [], makeChar, onImport, browseFolder }) {
  document.getElementById('vn-bulk-import')?.close();
  const dialog = document.createElement('dialog'); dialog.id = 'vn-bulk-import'; dialog.className = 'vn-director-dialog';
  dialog.setAttribute('aria-labelledby','vn-bulk-title');
  dialog.innerHTML = '<form method="dialog" class="vn-import-shell"><header><h2 id="vn-bulk-title">Массовый импорт персонажей</h2><button value="cancel" aria-label="Закрыть">×</button></header><nav aria-label="Источник импорта"><button type="button" data-source="actor" aria-pressed="true">Актёры Foundry</button><button type="button" data-source="image" aria-pressed="false">Папка изображений</button><button type="button" data-source="json" aria-pressed="false">JSON</button></nav><section data-import-source="image" hidden><p>Каждое изображение из папки Foundry станет отдельным персонажем.</p><button type="button" data-browse>Выбрать папку</button></section><section data-import-source="json" hidden><label>Файл персонажей<input type="file" accept=".json,application/json" data-json-file></label><label>Или вставьте JSON<textarea data-json rows="4"></textarea></label><button type="button" data-parse>Проверить JSON</button></section><div class="vn-import-tools"><input type="search" data-search aria-label="Поиск персонажей" placeholder="Найти по имени или папке…"><button type="button" data-select="all">Выбрать найденных</button><button type="button" data-select="none">Снять выбор</button></div><div data-candidates class="vn-import-candidates"></div><div class="vn-import-options"><label><input type="checkbox" data-skip checked> Пропускать уже добавленных</label><label><input type="checkbox" data-visible> Показывать после импорта</label><label>Сторона <select data-side><option value="left">Слева</option><option value="center" selected>По центру</option><option value="right">Справа</option></select></label></div><p data-status role="status"></p><footer><button value="cancel">Отмена</button><button type="button" data-import class="vn-btn-primary">Импортировать выбранных</button></footer></form>';
  let candidates = actorCandidates(actors, users), selected = new Set(), search = '';
  const list = dialog.querySelector('[data-candidates]'), status = dialog.querySelector('[data-status]');
  const filtered = () => candidates.filter(c => (c.name + ' ' + (c.folder || '')).toLocaleLowerCase().includes(search));
  const updateCount = () => { status.textContent = 'Выбрано: ' + selected.size + '. Найдено: ' + filtered().length + '. Всего: ' + candidates.length + '.'; dialog.querySelector('[data-import]').disabled = !selected.size; };
  const render = () => {
    list.replaceChildren();
    for (const c of filtered()) {
      const row = document.createElement('label'); row.className = 'vn-import-candidate';
      const check = document.createElement('input'); check.type = 'checkbox'; check.checked = selected.has(c.id);
      check.onchange = () => { check.checked ? selected.add(c.id) : selected.delete(c.id); updateCount(); }; row.append(check);
      if (c.img) { const img = document.createElement('img'); img.src = c.img; img.alt = ''; img.loading = 'lazy'; row.append(img); }
      const name = document.createElement('span'); name.textContent = c.name; row.append(name);
      if (chars.some(x => c.actorId ? x.actorId === c.actorId : x.img === c.img && c.img)) { const tag = document.createElement('small'); tag.textContent = 'уже в составе'; row.append(tag); }
      list.append(row);
    }
    if (!list.childElementCount) { const empty = document.createElement('p'); empty.textContent = 'Персонажи не найдены. Выберите источник или измените поиск.'; list.append(empty); }
    updateCount();
  };
  dialog.querySelectorAll('[data-source]').forEach(button => button.onclick = () => {
    const source = button.dataset.source; selected = new Set(); candidates = source === 'actor' ? actorCandidates(actors,users) : [];
    dialog.querySelectorAll('[data-source]').forEach(b => b.setAttribute('aria-pressed', String(b === button)));
    dialog.querySelectorAll('[data-import-source]').forEach(s => s.hidden = s.dataset.importSource !== source); render();
  });
  dialog.querySelector('[data-search]').oninput = event => { search = event.target.value.trim().toLocaleLowerCase(); render(); };
  dialog.querySelectorAll('[data-select]').forEach(b => b.onclick = () => { for (const c of filtered()) b.dataset.select === 'all' ? selected.add(c.id) : selected.delete(c.id); render(); });
  dialog.querySelector('[data-browse]').onclick = async () => { try { const files = await browseFolder(dialog); if (!files) return; candidates = imageCandidates(files); selected = new Set(candidates.map(c => c.id)); render(); } catch(e) { status.textContent = e.message; } };
  const parse = input => { try { candidates = parseCharacterImport(input); selected = new Set(candidates.map(c=>c.id)); render(); } catch(e) { status.textContent = e.message; } };
  dialog.querySelector('[data-parse]').onclick = () => parse(dialog.querySelector('[data-json]').value);
  dialog.querySelector('[data-json-file]').onchange = async event => { const file = event.target.files[0]; if (!file) return; if (file.size > 5_000_000) { status.textContent = 'Максимальный размер файла — 5 МБ.'; return; } parse(await file.text()); };
  dialog.querySelector('[data-import]').onclick = async () => {
    const button = dialog.querySelector('[data-import]'); button.disabled = true;
    try { const result = buildRoster(candidates.filter(c=>selected.has(c.id)), chars, makeChar, {skipDuplicates:dialog.querySelector('[data-skip]').checked,visible:dialog.querySelector('[data-visible]').checked,side:dialog.querySelector('[data-side]').value}); await onImport(result); dialog.close(); } catch(e) { status.textContent = e.message; button.disabled = false; }
  };
  dialog.addEventListener('close',()=>{if(!dialog.dataset.suspend)dialog.remove();}); document.body.append(dialog); render(); dialog.showModal();
  return dialog;
}
