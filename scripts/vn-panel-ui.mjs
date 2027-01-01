/** DOM-only panel usability. Existing control nodes and their bindings are retained. */
const mounts = new WeakMap();
const categoryState = new Map();
let hintSerial = 0;
const words = {
 en: {identity:'Identity and order',bindings:'Actor and map links',portraits:'Portraits',transform:'Position and visibility',animation:'Entrance and exit',ownership:'Player and tags',interaction:'Interaction',emotions:'Emotions',content:'Content and appearance',settings:'Settings',other:'Additional controls',filter:'Filter',filterAll:'All characters',filterActive:'Active speaker',filterVisible:'Visible',filterHidden:'Hidden',filterMine:'Assigned to me',selectAll:'Select all',selectNone:'Clear',importBulk:'Import characters',showSelected:'Show selected',hideSelected:'Hide selected',scenario:'Scenario',selected:'selected',search:'Search characters',empty:'No characters match these filters.',identityHint:'Change the name, display color, title, and drawing order.',bindingsHint:'Link this character to an Actor, a token on the current map, and a spawnpoint.',portraitsHint:'Choose the normal portrait and the image used while this character is speaking.',transformHint:'Set position, size, depth, visibility, mirroring, and editing locks.',animationHint:'Choose how the item appears and disappears.',ownershipHint:'Assign a player and add tags to organize the roster.',interactionHint:'Choose the macro and the player action that triggers it.',emotionsHint:'Add named expression images, apply an expression, or attach its macro.',contentHint:'Edit this item’s image, text, color, and alignment.',settingsHint:'Expand this category to adjust the related scene settings.',otherHint:'Additional controls for this item.'},
 ru: {identity:'Имя и порядок',bindings:'Actor и связи с картой',portraits:'Портреты',transform:'Положение и видимость',animation:'Появление и исчезновение',ownership:'Игрок и теги',interaction:'Взаимодействие',emotions:'Эмоции',content:'Содержимое и оформление',settings:'Настройки',other:'Дополнительные параметры',filter:'Фильтр',filterAll:'Все персонажи',filterActive:'Активный говорящий',filterVisible:'Видимые',filterHidden:'Скрытые',filterMine:'Назначенные мне',selectAll:'Выбрать всех',selectNone:'Снять выбор',importBulk:'Импорт персонажей',showSelected:'Показать выбранных',hideSelected:'Скрыть выбранных',scenario:'Сценарий',selected:'выбрано',search:'Поиск персонажей',empty:'Нет персонажей с такими параметрами.',identityHint:'Измените имя, цвет, подпись и порядок отображения.',bindingsHint:'Свяжите персонажа с Actor, токеном текущей карты и точкой появления.',portraitsHint:'Выберите обычный портрет и изображение говорящего персонажа.',transformHint:'Настройте положение, размер, глубину, видимость, отражение и блокировку.',animationHint:'Выберите анимацию появления и исчезновения.',ownershipHint:'Назначьте игрока и добавьте теги для организации списка.',interactionHint:'Выберите макрос и действие игрока, которое его запускает.',emotionsHint:'Добавляйте изображения эмоций, применяйте их и назначайте макросы.',contentHint:'Измените изображение, текст, цвет и выравнивание.',settingsHint:'Откройте категорию для изменения связанных настроек сцены.',otherHint:'Дополнительные параметры этого элемента.'}
};
const truthy = value => value === true || value === 'true' || value === '1';
function addHint(doc, label, text) {
 const wrap = doc.createElement('span'); wrap.className = 'vn-ui-help';
 const button = doc.createElement('button'); button.type = 'button'; button.className = 'vn-ui-help-toggle'; button.textContent = '?'; button.setAttribute('aria-label', label); button.setAttribute('aria-expanded', 'false');
 const tip = doc.createElement('span'); tip.className = 'vn-ui-tooltip'; tip.id = 'vn-panel-hint-' + (++hintSerial); tip.setAttribute('role','tooltip'); tip.textContent = text; button.setAttribute('aria-describedby',tip.id);
 wrap.append(button, tip); return wrap;
}
function group(parent, nodes, key, label, hint, open = true) {
 nodes = nodes.filter(node => node && node.parentElement === parent && !node.matches('.vn-ui-category'));
 if (!nodes.length) return;
 const doc = parent.ownerDocument; const details = doc.createElement('details'); details.className='vn-ui-category'; details.dataset.vnCategory=key;
 details.open = categoryState.has(key) ? categoryState.get(key) : open;
 const summary = doc.createElement('summary'); const title = doc.createElement('span'); title.className='vn-ui-category-title'; title.textContent=label; summary.append(title,addHint(doc,label,hint));
 const body = doc.createElement('div'); body.className='vn-ui-category-body'; parent.insertBefore(details,nodes[0]); details.append(summary,body); nodes.forEach(node=>body.append(node));
 details.addEventListener('toggle',()=>categoryState.set(key,details.open));
}
function directFor(parent, selector) {
 const selected = new Set(); parent.querySelectorAll(selector).forEach(node=>{ while(node.parentElement && node.parentElement!==parent) node=node.parentElement; if(node.parentElement===parent && !node.matches('.vn-ui-category')) selected.add(node); }); return [...selected];
}
function enhance(root, t) {
 root.querySelectorAll('[data-vn-label]').forEach(node=>{ const value=t[node.dataset.vnLabel]; if(value) node.textContent=value; });
 root.querySelectorAll('.vn-char-inspector-body').forEach((body,index)=>{
  const prefix='char:'+ (body.dataset.inspectorFor || index) + ':';
  const make=(parent,nodes,key,open=true)=>group(parent,nodes,prefix+key,t[key],t[key+'Hint'] || t.otherHint,open);
  make(body,[body.querySelector(':scope > .vn-insp-header')],'identity');
  make(body,[body.querySelector(':scope > .vn-character-bindings')],'bindings',false);
  const cols=body.querySelector(':scope > .vn-insp-cols');
  if(cols) [...cols.children].forEach((col,i)=>{
   if(i===0) { make(col,[...col.children],'portraits'); return; }
   make(col,directFor(col,'.vn-char-scale,.vn-char-x,.vn-char-y,.vn-char-z,.vn-insp-flags'),'transform');
   make(col,directFor(col,'.vn-char-anim-in,.vn-char-anim-out'),'animation',false);
   make(col,directFor(col,'.vn-char-player,.vn-tag-input-wrap'),'ownership',false);
   make(col,directFor(col,'.vn-char-macro-sel'),'interaction',false);
   make(col,[...col.children].filter(n=>!n.matches('.vn-ui-category')),'other',false);
  });
  make(body,[body.querySelector(':scope > .vn-insp-emotions')],'emotions',false);
 });
 root.querySelectorAll('.vn-layer-row').forEach((row,index)=>{
  const interactive=row.matches('.vn-iimg-row'); const p=interactive?'vn-iimg':'vn-layer'; const key=p+':'+(row.dataset.iimgIdx ?? row.dataset.layerIdx ?? index)+':';
  const make=(nodes,name,open=true)=>group(row,nodes,key+name,t[name],t[name+'Hint'] || t.otherHint,open);
  make([row.querySelector(':scope > .vn-layer-row-header')],'identity');
  make(directFor(row,'.'+p+'-src-inp,.'+p+'-hover-src-inp,.'+p+'-text-inp,.'+p+'-text,.'+p+'-fontsize,.'+p+'-font-size,.'+p+'-color,.'+p+'-align'),'content');
  make(directFor(row,'.'+p+'-trigger-hover,.'+p+'-trigger-click,.'+p+'-macro-sel'),'interaction',false);
  make(directFor(row,'.'+p+'-anim-in,.'+p+'-anim-out'),'animation',false);
  make(directFor(row,'.vn-insp-spinners-grid'),'transform');
  make([...row.children].filter(n=>!n.matches('.vn-ui-category')),'content');
 });
 const settings=root.querySelector('[data-vtab-content="settings"]');
 if(settings) [...settings.children].filter(n=>!n.matches('.vn-ui-category')).forEach((node,index)=>{
  const title=node.querySelector('h3,h4,legend'); const text=title?.textContent.trim() || t.settings;
  group(settings,[node],'settings:'+index,text,t.settingsHint,index===0);
 });
 const ru=t===words.ru; const fieldHints=[['#vn-bg-path',ru?'Путь относительно Data Foundry или адрес изображения/видео, доступный всем игрокам.':'An image/video path inside Foundry Data, accessible to every player.'],['#vn-bg-fit',ru?'cover заполняет кадр с обрезкой; contain показывает целиком; fill растягивает.':'cover crops to fill, contain shows the whole image, fill stretches.'],['.vn-char-x,.vn-layer-x,.vn-iimg-x',ru?'Горизонтальная координата в системе 2D-сцены; перетаскивание обновляет это значение.':'Horizontal position in 2D scene coordinates. Dragging updates this value.'],['.vn-char-y,.vn-layer-y,.vn-iimg-y',ru?'Вертикальная координата. В режиме глубины влияет также на масштаб и порядок.':'Vertical position; depth mode also derives scale and drawing order.'],['.vn-char-z,.vn-layer-z,.vn-iimg-z',ru?'Порядок наложения: большее значение выводит элемент поверх других.':'Drawing order: larger values appear in front.'],['.vn-char-scale,.vn-layer-scale,.vn-iimg-scale',ru?'1 — исходный размер, 0.5 — половина, 2 — вдвое больше.':'1 is original size, 0.5 is half, 2 is double.'],['.vn-char-player',ru?'Этот игрок сможет управлять эмоциями персонажа; перемещение дополнительно разрешается в настройках сцены.':'This player controls the expression; movement also requires scene permission.'],['.vn-char-locked,.vn-layer-locked,.vn-iimg-locked',ru?'Блокировка защищает от случайного перемещения. Видимость настраивается отдельно.':'Lock protects against accidental movement. Visibility is independent.'],['.vn-layer-opacity,.vn-iimg-opacity',ru?'От 0 (полностью прозрачно) до 1 (полностью непрозрачно).':'0 is transparent, 1 is opaque.'],['#vn-mic-threshold',ru?'Порог активности микрофона. Увеличьте, если срабатывает от фонового шума.':'Microphone activity threshold; increase it to ignore background noise.']];
 for(const [selector,hint] of fieldHints) root.querySelectorAll(selector).forEach(input=>{if(input.dataset.vnHint)return;input.dataset.vnHint='1';let label=input.closest('label')||input.parentElement.querySelector(':scope > label,.vn-insp-lbl');if(label)label.append(addHint(root.ownerDocument,ru?'Подсказка':'Help',hint));else input.title=hint;});
 root.querySelectorAll('.vn-char-select').forEach(box=>{ const card=box.closest('.vn-char-card'); const name=card?.dataset.charName || card?.querySelector('.vn-char-card-name')?.textContent || ''; box.setAttribute('aria-label',(t===words.ru?'Выбрать персонажа: ':'Select character: ')+name); });
}
/** Mount repeatedly after a render; the shared Set remains owned by the caller. */
export function mountPanelUI(host, context = {}) {
 const root=host?.nodeType ? host : host?.[0];
 if(!root?.querySelectorAll) return null;
 let state=mounts.get(root);
 if(state) { state.context=context; if(context.selectedIds instanceof Set) state.selectedIds=context.selectedIds; state.refresh(); return state.api; }
 state={context,selectedIds:context.selectedIds instanceof Set?context.selectedIds:new Set()}; for(const id of [...state.selectedIds]) if(!root.querySelector('.vn-char-select[data-char-id="'+CSS.escape(id)+'"]'))state.selectedIds.delete(id); mounts.set(root,state);
 const text=()=>words[String(state.context.language || globalThis.game?.i18n?.lang || 'en').toLowerCase().startsWith('ru')?'ru':'en'];
 const cards=()=>[...root.querySelectorAll('.vn-char-card')];
 const idOf=card=>String(card?.dataset.charId || '');
 const notify=()=>{ state.context.onSelectionChange?.(state.selectedIds); };
 const applyFilter=()=>{
  const query=(root.querySelector('#vn-char-search')?.value || '').trim().toLocaleLowerCase(); const filter=root.querySelector('#vn-char-filter')?.value || 'all'; const userId=String(state.context.userId || globalThis.game?.user?.id || ''); let shown=0;
  for(const card of cards()) {
   const name=(card.dataset.charName || card.querySelector('.vn-char-card-name')?.textContent || '').toLocaleLowerCase();
   const active=truthy(card.dataset.charActive ?? card.dataset.active) || card.classList.contains('vn-char-card-active'); const visible=!['false','0'].includes(card.dataset.charVisible ?? card.dataset.visible); const owner=String(card.dataset.playerId || '');
   const match=(!query || name.includes(query)) && (filter==='all' || filter==='active'&&active || filter==='visible'&&visible || filter==='hidden'&&!visible || filter==='mine'&&!!userId&&owner===userId);
   card.hidden=!match; card.classList.toggle('vn-ui-filtered',!match); if(match) shown++;
  }
  let empty=root.querySelector('.vn-ui-filter-empty'); const list=root.querySelector('#vn-char-cards');
  if(!empty && list) { empty=root.ownerDocument.createElement('p'); empty.className='vn-ui-filter-empty'; empty.setAttribute('role','status'); list.append(empty); }
  if(empty){empty.textContent=text().empty;empty.hidden=shown>0 || !cards().length;}
 };
 const sync=()=>{
  let selected=0; cards().forEach(card=>{const checked=state.selectedIds.has(idOf(card)); const box=card.querySelector('.vn-char-select');if(box)box.checked=checked;card.classList.toggle('vn-char-card-selected',checked);if(checked)selected++;});
  const count=root.querySelector('#vn-chars-selected-count'); if(count) count.textContent=selected+' '+text().selected;
  root.querySelectorAll('[data-action="vn-chars-show-selected"],[data-action="vn-chars-hide-selected"]').forEach(button=>{button.disabled=selected===0;});
 };
 state.refresh=()=>{enhance(root,text());const search=root.querySelector('#vn-char-search');if(search)search.placeholder=text().search;sync();applyFilter();};
 const onClick=event=>{
  const help=event.target.closest?.('.vn-ui-help-toggle');
  if(help && root.contains(help)) {event.preventDefault();event.stopImmediatePropagation();const opened=help.getAttribute('aria-expanded')!=='true';root.querySelectorAll('.vn-ui-help-toggle[aria-expanded="true"]').forEach(button=>button.setAttribute('aria-expanded','false'));help.setAttribute('aria-expanded',String(opened));return;}
  if(event.target.closest?.('.vn-char-select-wrap')) {event.stopPropagation();return;}
  const action=event.target.closest?.('[data-action]')?.dataset.action;
  if(action==='vn-chars-select-all' || action==='vn-chars-select-none') {
   event.preventDefault();event.stopImmediatePropagation();
   if(action==='vn-chars-select-none') state.selectedIds.clear(); else cards().filter(card=>!card.hidden && !card.classList.contains('vn-ui-filtered')).forEach(card=>state.selectedIds.add(idOf(card)));
   sync();notify();
  } else if(!event.target.closest?.('.vn-ui-help')) root.querySelectorAll('.vn-ui-help-toggle[aria-expanded="true"]').forEach(button=>button.setAttribute('aria-expanded','false'));
 };
 const onChange=event=>{
  if(event.target.matches?.('.vn-char-select')) {const id=String(event.target.dataset.charId || event.target.closest('.vn-char-card')?.dataset.charId || '');if(id){event.target.checked?state.selectedIds.add(id):state.selectedIds.delete(id);sync();notify();}event.stopPropagation();}
  if(event.target.matches?.('#vn-char-filter'))applyFilter();
 };
 const onInput=event=>{if(event.target.matches?.('#vn-char-search'))applyFilter();};
 const onKey=event=>{if(event.key==='Escape')root.querySelectorAll('.vn-ui-help-toggle[aria-expanded="true"]').forEach(button=>button.setAttribute('aria-expanded','false'));const card=event.target.closest?.('.vn-char-card');if(card===event.target&&['Enter',' '].includes(event.key)){event.preventDefault();card.click();}const tab=event.target.closest?.('.vn-nav-btn');if(tab&&['ArrowDown','ArrowRight','ArrowUp','ArrowLeft','Home','End'].includes(event.key)){event.preventDefault();const tabs=[...root.querySelectorAll('.vn-nav-btn')],i=tabs.indexOf(tab);const next=tabs[event.key==='Home'?0:event.key==='End'?tabs.length-1:(i+(['ArrowDown','ArrowRight'].includes(event.key)?1:tabs.length-1))%tabs.length];next.focus();next.click();}};
 root.addEventListener('click',onClick,true);root.addEventListener('change',onChange,true);root.addEventListener('input',onInput);root.addEventListener('keydown',onKey);
 state.api={refresh:()=>state.refresh(),getSelectedIds:()=>new Set(state.selectedIds),destroy(){root.removeEventListener('click',onClick,true);root.removeEventListener('change',onChange,true);root.removeEventListener('input',onInput);root.removeEventListener('keydown',onKey);mounts.delete(root);}};
 root.querySelector('.vn-sidebar-nav')?.setAttribute('role','tablist');root.querySelectorAll('.vn-nav-btn').forEach(tab=>{tab.setAttribute('role','tab');tab.id='vn-tab-'+tab.dataset.vtab;tab.setAttribute('aria-controls','vn-tabpanel-'+tab.dataset.vtab);const update=()=>root.querySelectorAll('.vn-nav-btn').forEach(t=>t.setAttribute('aria-selected',String(t.classList.contains('active'))));tab.addEventListener('click',update);update();});root.querySelectorAll('.vn-tab-content').forEach(panel=>{panel.id='vn-tabpanel-'+panel.dataset.vtabContent;panel.setAttribute('role','tabpanel');panel.setAttribute('aria-labelledby','vn-tab-'+panel.dataset.vtabContent);});state.refresh();return state.api;
}
