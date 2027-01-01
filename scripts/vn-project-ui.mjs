import { cloneProjectJSON, createSnapshot, createSceneRecord, duplicateSceneRecord, updateSceneRecord, validateLibrary, exportLibrary, importLibrary, normalizeCue, validateCues, publicCue, nextCue, exportCues, importCues, projectId, PROJECT_LIMITS } from './vn-projects.mjs';

/** Mount isolated project tools. Runtime and persistence are supplied by the host. */
export function mountProjectUI({ libraryHost, presetsHost, cuesHost } = {}, options = {}) {
  const hosts = [libraryHost, presetsHost, cuesHost].filter(Boolean);
  if (!hosts.length) return { refresh() {}, destroy() {} };
  const doc = hosts[0].ownerDocument;
  const t = (key, fallback) => options.t?.(key, fallback) || fallback;
  let dead = false, timer = null, playing = false, search = '', folder = '', sceneId = null, cueId = null, presetType = '', generation = 0, playEpoch = 0;
  const roots = new Map(hosts.map(host => { const root = doc.createElement('div'); root.className = 'vn-project-tools'; host.append(root); return [host, root]; }));
  const state = () => ({ library: [], presets: [], cues: [], activeCueId: null, ...options.getState?.() });
  const report = (message, type = 'info') => options.notify?.(message, type);
  const run = action => async event => { event?.preventDefault(); if (dead) return; try { await action(event); } catch (error) { if (!dead) report(error?.message || String(error), 'error'); } };
  const el = (tag, text, props = {}) => { const item = doc.createElement(tag); if (text != null) item.textContent = String(text); Object.assign(item, props); return item; };
  const button = (label, action, props = {}) => { const item = el('button', label, { type: 'button', ...props }); item.addEventListener('click', run(action)); return item; };
  const row = (...items) => { const item = el('div', null, { className: 'vn-project-row' }); item.append(...items.filter(Boolean)); return item; };
  const category = (title, open, ...items) => { const item = el('details', null, { open }); item.append(el('summary', title), ...items); return item; };
  const field = (label, value = '', type = 'text', maxLength = 160) => {
    const input = el(type === 'textarea' ? 'textarea' : 'input', null, { value: String(value ?? ''), maxLength });
    if (type === 'textarea') input.rows = 3; else input.type = type;
    input.setAttribute('aria-label', label); const box = el('label', label); box.append(input); return { input, box };
  };
  const select = (label, items, value = '') => {
    const input = el('select'); input.setAttribute('aria-label', label);
    for (const item of items) input.append(el('option', item.label ?? item.value, { value: item.value }));
    input.value = value; const box = el('label', label); box.append(input); return { input, box };
  };
  const empty = (root, text) => root.append(el('p', text, { className: 'vn-project-empty' }));
  const start = (host, title) => { const root = roots.get(host); if (root) { root.replaceChildren(el('h3', title)); } return root; };
  const save = async (patch, label) => {
    if (!options.saveState) throw new Error(t('project.persistenceMissing', 'Сохранение проекта недоступно.'));
    await options.saveState({ ...state(), ...patch }, { label, checkpoint: true }); if (!dead) refresh();
  };
  const download = (name, data) => {
    const json = typeof data === 'string' ? data : JSON.stringify(cloneProjectJSON(data), null, 2);
    const view = doc.defaultView, url = view.URL.createObjectURL(new view.Blob([json], { type: 'application/json' }));
    const link = el('a', null, { href: url, download: name.replace(/[^a-z0-9а-яё._-]/gi, '_') });
    doc.body.append(link); link.click(); link.remove(); view.setTimeout(() => view.URL.revokeObjectURL(url), 1000);
  };
  const importButton = (label, handler) => button(label, () => {
    const input = el('input', null, { type: 'file', accept: '.json,application/json' });
    input.addEventListener('change', run(async () => { const file = input.files?.[0]; if (!file) return; if (file.size > PROJECT_LIMITS.bytes) throw new Error(t('project.fileTooLarge', 'Файл превышает 8 МБ.')); const text = await file.text(); if (!dead) await handler(text); }), { once: true }); input.click();
  });
  const confirmDelete = (container, action) => {
    const box = row(el('span', t('project.confirmDelete', 'Удалить без возможности восстановления?'))); box.setAttribute('role', 'alert');
    box.append(button(t('project.deleteYes', 'Да, удалить'), action), button(t('project.cancel', 'Отмена'), () => refresh())); container.replaceChildren(box);
  };
  const capture = async kind => { if (!options.captureScene) throw new Error(t('project.captureMissing', 'Захват сцены недоступен.')); const data = await options.captureScene({ kind }); return data?.schema ? data : createSnapshot(data, { kind }); };
  const apply = async record => { if (!options.applyScene) throw new Error(t('project.applyMissing', 'Загрузка сцены недоступна.')); await options.applyScene(record.snapshot, { kind: record.snapshot.kind }); report(t('project.loaded', 'Сцена загружена.')); };

  function renderLibrary() {
    const root = start(libraryHost, t('project.library', 'Библиотека сцен')); if (!root) return;
    const library = validateLibrary(state().library), filter = field(t('project.search', 'Поиск'), search);
    const folders = [...new Set(library.map(item => item.folder).filter(Boolean))].sort();
    if (folder && !folders.includes(folder)) folder = '';
    const folderFilter = select(t('project.folder', 'Папка'), [{ value: '', label: t('project.allFolders', 'Все папки') }, ...folders.map(value => ({ value }))], folder);
    const list = el('div', null, { className: 'vn-project-cards' });
    const cards = () => {
      list.replaceChildren(); const query = search.trim().toLocaleLowerCase();
      const matches = library.filter(item => (!folder || item.folder === folder) && `${item.name} ${item.folder} ${item.tags.join(' ')}`.toLocaleLowerCase().includes(query));
      for (const record of matches) {
        const card = el('article', null, { className: 'vn-project-card' });
        const background = record.snapshot.state?.background;
        if (typeof background === 'string' && /\.(?:avif|gif|jpe?g|png|svg|webp)(?:[?#].*)?$/i.test(background)) {
          const thumbnail = el('img', null, { src: background, alt: '', loading: 'lazy', className: 'vn-project-thumbnail' });
          Object.assign(thumbnail.style, { width: '100%', maxHeight: '112px', objectFit: 'cover', borderRadius: '8px' });
          thumbnail.addEventListener('error', () => thumbnail.remove(), { once: true }); card.append(thumbnail);
        }
        card.append(el('strong', record.name), el('small', [record.folder, record.tags.join(', '), record.snapshot.kind === 'layout' ? t('project.layout', 'Расстановка') : t('project.full', 'Полная сцена')].filter(Boolean).join(' · ')));
        const actions = row(button(t('project.load', 'Загрузить'), () => apply(record)), button(t('project.edit', 'Изменить'), () => { sceneId = record.id; renderLibrary(); }),
          button(t('project.duplicate', 'Копия'), () => save({ library: validateLibrary([...state().library, duplicateSceneRecord(record, { name: `${record.name} (${t('project.copy', 'копия')})` })]) }, t('project.duplicateScene', 'Дублировать сцену'))),
          button(t('project.export', 'Экспорт'), () => download(`${record.name}.json`, exportLibrary([record]))));
        actions.append(button(t('project.delete', 'Удалить'), () => confirmDelete(actions, () => { if (sceneId === record.id) sceneId = null; return save({ library: state().library.filter(item => item.id !== record.id) }, t('project.deleteScene', 'Удалить сцену')); })));
        card.append(actions); list.append(card);
      }
      if (!matches.length) empty(list, t('project.noScenes', 'Сцен пока нет. Сохраните текущую сцену или импортируйте JSON.'));
    };
    filter.input.addEventListener('input', () => { search = filter.input.value; cards(); }); folderFilter.input.addEventListener('change', () => { folder = folderFilter.input.value; cards(); });
    root.append(row(filter.box, folderFilter.box), row(importButton(t('project.import', 'Импорт JSON'), text => save({ library: importLibrary(text, { existing: state().library }) }, t('project.importScenes', 'Импорт сцен'))), button(t('project.exportAll', 'Экспорт библиотеки'), () => download('drama-director-scenes.json', exportLibrary(state().library)))));
    const editing = library.find(item => item.id === sceneId);
    const name = field(t('project.name', 'Название'), editing?.name), folderName = field(t('project.folder', 'Папка'), editing?.folder), tags = field(t('project.tags', 'Теги через запятую'), editing?.tags.join(', '), 'text', 2500);
    const kind = select(t('project.kind', 'Содержимое'), [{ value: 'full', label: t('project.full', 'Полная сцена') }, { value: 'layout', label: t('project.layout', 'Расстановка') }], editing?.snapshot.kind ?? 'full');
    const metadata = () => ({ name: name.input.value, folder: folderName.input.value, tags: tags.input.value });
    const form = el('form'); form.addEventListener('submit', event => event.preventDefault()); form.append(row(name.box, folderName.box), tags.box, kind.box);
    if (editing) form.append(row(
      button(t('project.saveDetails', 'Сохранить название и теги'), () => save({ library: state().library.map(item => item.id === editing.id ? updateSceneRecord(item, metadata()) : item) }, t('project.editScene', 'Изменить описание сцены'))),
      button(t('project.updateSnapshot', 'Перезаписать текущей сценой'), async () => { const snapshot = await capture(kind.input.value); await save({ library: state().library.map(item => item.id === editing.id ? updateSceneRecord(item, { ...metadata(), snapshot }) : item) }, t('project.updateScene', 'Обновить сцену')); }),
      button(t('project.newScene', 'Новая запись'), () => { sceneId = null; renderLibrary(); })));
    else form.append(button(t('project.saveScene', 'Сохранить текущую сцену'), async () => { const record = createSceneRecord(await capture(kind.input.value), metadata()); await save({ library: validateLibrary([...state().library, record]) }, t('project.saveScene', 'Сохранить текущую сцену')); }));
    root.append(category(editing ? t('project.editScene', 'Изменить описание сцены') : t('project.saveScene', 'Сохранить текущую сцену'), Boolean(editing), form), list); cards();
  }

  async function renderPresets(token) {
    const root = start(presetsHost, t('project.presets', 'Пресеты')); if (!root) return;
    const typeDefs = (options.presetTypes ?? ['chars', 'layers', 'iimgs', 'scene']).map(value => typeof value === 'string' ? {id:value} : value); const types = typeDefs.map(value => value.id);
    const names = { chars: t('project.characters', 'Персонажи'), layers: t('project.layers', 'Слои'), iimgs: t('project.images', 'Интерактивные изображения'), scene: t('project.scene', 'Сцена'), layout: t('project.layout', 'Расстановка') };
    if (!types.includes(presetType)) presetType = types[0] ?? '';
    const type = select(t('project.presetType', 'Тип'), typeDefs.map(value => ({ value: value.id, label: value.label ?? names[value.id] ?? value.id })), presetType), name = field(t('project.name', 'Название'));
    const list = el('div', null, { className: 'vn-project-cards' });
    type.input.addEventListener('change', () => { presetType = type.input.value; cards(); });
    root.append(row(type.box, name.box, button(t('project.savePreset', 'Сохранить пресет'), async () => {
      const title = name.input.value.trim(); if (!title) throw new Error(t('project.nameRequired', 'Введите название.'));
      if (options.savePreset) await options.savePreset(type.input.value, title);
      else { const record = { ...createSceneRecord(await capture(type.input.value === 'layout' ? 'layout' : 'full'), { name: title }), type: type.input.value }; await save({ presets: [...state().presets, record] }, t('project.savePreset', 'Сохранить пресет')); } refresh();
    })), row(importButton(t('project.importPreset', 'Импорт пресета'), async text => {
      if (options.importPreset) await options.importPreset(cloneProjectJSON(JSON.parse(text)));
      else await save({ presets: [...state().presets, ...importLibrary(text).map(record => ({ ...record, type: record.snapshot.kind === 'layout' ? 'layout' : 'scene' }))] }, t('project.importPreset', 'Импорт пресета')); refresh();
    })));
    let records = [];
    const cards = () => {
    list.replaceChildren();
    const matches = records.filter(record => record.type === presetType);
    if (!matches.length) empty(list, t('project.noPresets', 'Сохранённых пресетов этого типа пока нет.'));
    for (const record of matches) {
      const card = el('article', null, { className: 'vn-project-card' }); card.append(el('strong', record.name), el('small', `${names[record.type] ?? record.type ?? ''}${record.count != null ? ` · ${record.count}` : ''}`));
      const actions = row();
      for (const mode of ['replace', 'merge']) { if (!options.loadPreset && mode === 'merge') continue; actions.append(button(mode === 'replace' ? t('project.replace', 'Заменить') : t('project.merge', 'Добавить'), async () => { if (options.loadPreset) await options.loadPreset(record.type, record.name, { mode }); else await apply(record); refresh(); })); }
      actions.append(button(t('project.rename', 'Переименовать'), () => {
        const rename = field(t('project.newName', 'Новое название'), record.name);
        actions.replaceChildren(rename.box, button(t('project.save', 'Сохранить'), async () => { const title = rename.input.value.trim(); if (!title) throw new Error(t('project.nameRequired', 'Введите название.')); if (options.renamePreset) await options.renamePreset(record.type, record.name, title); else await save({ presets: state().presets.map(item => item.id === record.id ? { ...updateSceneRecord(item, { name: title }), type: item.type } : item) }, t('project.renamePreset', 'Переименовать пресет')); refresh(); }), button(t('project.cancel', 'Отмена'), () => refresh()));
      }), button(t('project.export', 'Экспорт'), async () => { const data = options.exportPreset ? await options.exportPreset(record.type, record.name) : exportLibrary([record]); if (data != null) download(`${record.name}.json`, data); }),
      button(t('project.delete', 'Удалить'), () => confirmDelete(actions, async () => { if (options.deletePreset) await options.deletePreset(record.type, record.name); else await save({ presets: state().presets.filter(item => item.id !== record.id) }, t('project.deletePreset', 'Удалить пресет')); refresh(); })));
      card.append(actions); list.append(card);
    }
    };
    root.append(list);
    records = (options.listPresets ? await options.listPresets() : state().presets) ?? []; if (dead || token !== generation) return;
    cards();
  }

  function pause() { playing = false; ++playEpoch; if (timer != null) clearTimeout(timer); timer = null; }
  async function play(cue) {
    if (!cue) { pause(); renderCues(); return; }
    if (!options.playCue) throw new Error(t('project.playMissing', 'Показ реплики недоступен.'));
    if (timer != null) clearTimeout(timer); timer = null; const epoch = ++playEpoch;
    await options.playCue(publicCue(cue)); if (dead || epoch !== playEpoch) return; cueId = cue.id;
    await save({ activeCueId: cue.id }, t('project.showCue', 'Показать реплику')); if (dead || epoch !== playEpoch) return;
    if (playing && !cue.choices.length && cue.delayMs > 0) timer = setTimeout(() => run(async () => { timer = null; await play(nextCue(state().cues, cue.id)); })(), cue.delayMs);
  }
  function renderCues() {
    const root = start(cuesHost, t('project.cues', 'Реплики и переходы')); if (!root) return;
    const current = state(), cues = validateCues(current.cues), cue = cues.find(item => item.id === cueId) ?? cues.find(item => item.id === current.activeCueId) ?? cues[0]; cueId = cue?.id ?? null;
    const activeIndex = cues.findIndex(item => item.id === current.activeCueId);
    root.append(row(button(t('project.previous', 'Предыдущая'), () => { pause(); return play(cues[Math.max(0, activeIndex - 1)]); }, { disabled: !cues.length || activeIndex === 0 }),
      button(t('project.play', 'Показать / продолжить'), () => { playing = true; return play(cue); }, { disabled: !cue }), button(t('project.pause', 'Пауза'), () => { pause(); renderCues(); }),
      button(t('project.next', 'Следующая'), () => { pause(); return play(nextCue(state().cues, state().activeCueId)); }, { disabled: !cues.length }), el('span', playing ? t('project.playing', 'Воспроизведение') : t('project.paused', 'Пауза'), { role: 'status' })));
    root.append(row(button(t('project.addCue', 'Добавить реплику'), async () => { const item = normalizeCue({ title: t('project.newCue', 'Новая реплика') }); cueId = item.id; await save({ cues: [...state().cues, item] }, t('project.addCue', 'Добавить реплику')); }),
      importButton(t('project.importCues', 'Импорт реплик'), async text => { const imported = importCues(text); pause(); cueId = null; await save({ cues: imported, activeCueId: null }, t('project.importCues', 'Импорт реплик')); }),
      button(t('project.exportCues', 'Экспорт реплик'), () => download('drama-director-cues.json', exportCues(state().cues)))));
    const list = el('ol'); for (const item of cues) { const li = el('li'), choose = button(`${item.id === current.activeCueId ? '▶ ' : ''}${item.title || item.speaker || t('project.untitledCue', 'Реплика')}: ${item.text.slice(0, 70)}`, () => { cueId = item.id; renderCues(); }); choose.setAttribute('aria-pressed', String(item.id === cueId)); li.append(choose); list.append(li); } root.append(list);
    if (!cue) { empty(root, t('project.noCues', 'Добавьте первую реплику, затем настройте текст и переходы.')); return; }
    const characters = options.listCharacters ? options.listCharacters() ?? [] : null;
    const characterItems = [{ value: '', label: t('project.noCharacter', 'Без персонажа') }, ...(characters ?? []).map(item => ({ value: String(item.id), label: item.name || String(item.id) }))];
    if (cue.characterId && !characterItems.some(item => item.value === cue.characterId)) characterItems.push({ value: cue.characterId, label: cue.characterId });
    const title = field(t('project.cueTitle', 'Название реплики'), cue.title), speaker = field(t('project.speaker', 'Имя говорящего'), cue.speaker), character = characters ? select(t('project.character', 'Персонаж'), characterItems, cue.characterId) : field(t('project.characterId', 'ID персонажа'), cue.characterId, 'text', 250), emotion = characters ? select(t('project.emotion', 'Эмоция'), [], '') : field(t('project.emotion', 'Эмоция'), cue.emotion);
    const text = field(t('project.dialogue', 'Текст реплики'), cue.text, 'textarea', PROJECT_LIMITS.text), notes = field(t('project.gmNotes', 'Заметки ведущего (не отправляются игрокам)'), cue.notes, 'textarea', PROJECT_LIMITS.text), color = field(t('project.speakerColor', 'Цвет имени'), cue.color, 'color', 7), delay = field(t('project.delay', 'Автопереход через мс (0 — вручную)'), cue.delayMs, 'number'); delay.input.min = '0'; delay.input.max = '600000';
    const destinations = [{ value: '', label: t('project.sequential', 'По порядку') }, ...cues.map(item => ({ value: item.id, label: item.title || item.speaker || item.id }))], next = select(t('project.nextCue', 'Следующая реплика'), destinations, cue.nextCueId), resolved = el('small');
    const resolve = (initial = false) => {
      const listed = characters?.find(item => String(item.id) === character.input.value);
      const definition = options.resolveCharacter?.(character.input.value) ?? listed;
      resolved.textContent = definition?.name || ''; if (definition?.name && !speaker.input.value) speaker.input.value = definition.name;
      if (characters) {
        const selected = initial ? cue.emotion : emotion.input.value;
        const emotions = (definition?.emotions ?? listed?.emotions ?? []).map(item => typeof item === 'string' ? item : item.name).filter(Boolean);
        if (initial && selected && !emotions.includes(selected)) emotions.push(selected);
        emotion.input.replaceChildren(el('option', t('project.defaultEmotion', 'По умолчанию'), { value: '' }), ...emotions.map(value => el('option', value, { value })));
        emotion.input.value = emotions.includes(selected) ? selected : '';
      }
    }; character.input.addEventListener('change', run(() => resolve())); resolve(true);
    const choiceHost = el('div'), choiceEditors = [];
    const addChoice = choice => {
      const label = field(t('project.choiceText', 'Текст выбора'), choice.label, 'text', 500), target = select(t('project.choiceTarget', 'Переход'), destinations, choice.nextCueId), editor = { id: choice.id ?? projectId('choice'), label, target };
      const box = row(label.box, target.box, button(t('project.removeChoice', 'Убрать выбор'), () => { choiceEditors.splice(choiceEditors.indexOf(editor), 1); box.remove(); })); choiceEditors.push(editor); choiceHost.append(box);
    }; cue.choices.forEach(addChoice);
    const form = el('form'); form.addEventListener('submit', event => event.preventDefault());
    form.append(
      category(t('project.cueText', 'Текст и персонаж'), true, title.box, row(speaker.box, color.box), row(character.box, emotion.box), resolved, text.box),
      category(t('project.transitions', 'Переходы и выборы'), false, row(delay.box, next.box), choiceHost, button(t('project.addChoice', 'Добавить вариант выбора'), () => { if (choiceEditors.length >= PROJECT_LIMITS.choices) throw new Error(t('project.choiceLimit', 'Не более 20 вариантов.')); addChoice({ label: '', nextCueId: '' }); })),
      category(t('project.notes', 'Заметки ведущего'), false, notes.box));
    const actions = row(button(t('project.saveCue', 'Сохранить реплику'), () => {
      const updated = normalizeCue({ ...cue, title: title.input.value, speaker: speaker.input.value, characterId: character.input.value, emotion: emotion.input.value, text: text.input.value, notes: notes.input.value, color: color.input.value, delayMs: delay.input.value, nextCueId: next.input.value, choices: choiceEditors.map(item => ({ id: item.id, label: item.label.input.value, nextCueId: item.target.input.value })) });
      return save({ cues: validateCues(state().cues.map(item => item.id === cue.id ? updated : item)) }, t('project.saveCue', 'Сохранить реплику'));
    }), button(t('project.duplicate', 'Копия'), () => { const duplicate = normalizeCue({ ...cue, id: projectId('cue'), title: `${cue.title} (${t('project.copy', 'копия')})`, choices: cue.choices.map(item => ({ ...item, id: projectId('choice') })) }); cueId = duplicate.id; return save({ cues: [...state().cues, duplicate] }, t('project.duplicateCue', 'Дублировать реплику')); }));
    for (const [offset, label] of [[-1, t('project.moveUp', 'Выше')], [1, t('project.moveDown', 'Ниже')]]) { const index = cues.findIndex(item => item.id === cue.id); actions.append(button(label, () => { const updated = [...state().cues], from = updated.findIndex(item => item.id === cue.id), to = from + offset; if (from < 0 || to < 0 || to >= updated.length) return; [updated[from], updated[to]] = [updated[to], updated[from]]; return save({ cues: validateCues(updated) }, t('project.reorderCues', 'Изменить порядок реплик')); }, { disabled: index + offset < 0 || index + offset >= cues.length })); }
    actions.append(button(t('project.delete', 'Удалить'), () => confirmDelete(actions, async () => { pause(); cueId = null; const remaining = state().cues.filter(item => item.id !== cue.id).map(item => ({ ...item, nextCueId: item.nextCueId === cue.id ? '' : item.nextCueId, choices: item.choices.map(choice => ({ ...choice, nextCueId: choice.nextCueId === cue.id ? '' : choice.nextCueId })) })); await save({ cues: validateCues(remaining), activeCueId: state().activeCueId === cue.id ? null : state().activeCueId }, t('project.deleteCue', 'Удалить реплику')); })));
    form.append(actions); root.append(form);
    const live = cues.find(item => item.id === current.activeCueId); if (live?.choices.length) { const choices = row(); choices.setAttribute('aria-label', t('project.liveChoices', 'Выбор перехода')); for (const choice of live.choices) choices.append(button(choice.label || t('project.choice', 'Выбор'), () => { pause(); return play(nextCue(state().cues, live.id, choice.id)); })); root.append(choices); }
  }
  function refresh() { if (dead) return; const token = ++generation; for (const render of [renderLibrary, renderCues]) { try { render(); } catch (error) { report(error.message, 'error'); } } void renderPresets(token).catch(error => { if (!dead) report(error.message, 'error'); }); }
  refresh();
  return { refresh, destroy() { if (dead) return; dead = true; ++generation; pause(); for (const root of roots.values()) root.remove(); roots.clear(); } };
}
