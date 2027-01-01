import { createHistory, createSnapshot, applySnapshot, migrateLegacySnapshot, createAutosaveRing, normalizeCue, publicCue } from './vn-projects.mjs';
import { mountProjectUI } from './vn-project-ui.mjs';
import { mountPanelUI } from './vn-panel-ui.mjs';
import { openBulkImport, parseCharacterImport } from './vn-bulk.mjs';
import { clone, RevisionGate, applyPlayerIntent, sceneAssets, preloadAssets, mergePresetItems } from './vn-session.mjs';

const MODULE = 'drama-director-novella', SOCKET = 'module.' + MODULE;
const PROJECTS = 'vnProjects', REVISIONS = 'vnRevisions';
const EMPTY = {library:[],presets:[],cues:[],activeCueId:null};
const id = () => globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2);
const users = () => game.users?.contents || [...(game.users || [])];
const notify = (message,type='info') => globalThis.ui?.notifications?.[type]?.(String(message));
const button = (label,action,tip) => { const b=document.createElement('button');b.type='button';b.textContent=label;b.dataset.directorAction=action;if(tip)b.title=tip;return b; };
const contentState = state => { const value=clone(state);delete value.open;for(const c of value.chars||[])delete c.active;if(value.dialogue)delete value.dialogue._subtitleActive;return value; };

/** Coordinates 2D editing, persistence and the audience. Rendering stays in its existing modules. */
export const Director = {
  ready:false, registered:false, env:null, history:null, mode:'draft', published:null,
  epoch:Date.now(), revision:0, gate:new RevisionGate(), statuses:new Map(), saveStatus:'Сохранено',
  queue:Promise.resolve(), projectData:clone(EMPTY), panelUI:null, projectUI:null, selected:new Set(), cueTimer:null,
  register() {
    if(this.registered)return;this.registered=true;
    game.settings.register(MODULE,PROJECTS,{scope:'world',config:false,type:Object,default:clone(EMPTY)});
    game.settings.register(MODULE,REVISIONS,{scope:'world',config:false,type:Array,default:[]});
  },
  init(env) {
    if(this.ready)return;this.env=env;this.register();
    this.projectData={...clone(EMPTY),...clone(game.settings.get(MODULE,PROJECTS)||{})};
    this.history=createHistory(clone(env.getState()));
    try{this.ring=createAutosaveRing(game.settings.get(MODULE,REVISIONS)||[],{limit:10});}catch{this.ring=createAutosaveRing([],{limit:10});}
    this.ready=true;
    Object.assign(env.Api,{undo:()=>this.undo(),redo:()=>this.redo(),setEditMode:mode=>this.setMode(mode),preparePlayers:()=>this.prepare(),publish:()=>this.publish(),importCharacters:()=>this.importCharacters(),getSaveHistory:()=>this.ring.revisions,restoreRevision:revision=>{const saved=this.ring.get(revision);if(saved)this.restore(applySnapshot(env.getState(),saved.snapshot));},on:(event,callback)=>{const name='vn-'+event;const fn=e=>callback(e.detail);globalThis.addEventListener(name,fn);return()=>globalThis.removeEventListener(name,fn);}});
    // Keep the existing 3D motion pipeline; gate only unpublished 2D edits.
    const originalSend=env.Manager._motion.send;
    env.Manager._motion.send=changes=>{
      const state=env.getState();
      if(state.scene3d?.enabled){originalSend(changes);return;}
      if(game.user?.isGM){if(!this.isAuthority()||!env.Manager._shownToPlayers||this.mode==='draft')return;this.emit('vn:motion',{changes});}
      else for(const change of changes)if(change.kind==='char')this.emit('vn:intent',{intent:{kind:'move',charId:change.id,props:change.props}});
    };
    this.originalMotion=env.Manager.receiveMotion.bind(env.Manager);
    const originalApply=env.Overlay.apply.bind(env.Overlay);
    env.Overlay.apply=state=>{originalApply(state);this.mountOverlay();this.refreshStatus();};
    this.installPresets();
    document.addEventListener('keydown',event=>{
      if(!game.user?.isGM||!env.getState().open||env.getState().scene3d?.enabled||event.defaultPrevented||event.target.closest?.('input,textarea,select,[contenteditable="true"]'))return;
      if((event.ctrlKey||event.metaKey)&&['z','y'].includes(event.key.toLowerCase())){event.preventDefault();event.key.toLowerCase()==='y'||event.shiftKey?this.redo():this.undo();}
    });
    globalThis.addEventListener?.('beforeunload',()=>{clearTimeout(env.Manager._autoSaveTimer);});
    Hooks.on('userConnected',(user,connected)=>{if(connected&&this.isAuthority()&&this.published)this.sendSnapshot(user.id);});
    if(!game.user?.isGM)queueMicrotask(()=>this.emit('vn:hello',{}));
  },
  authority() { return game.users?.activeGM || users().filter(u=>u.isGM&&u.active).sort((a,b)=>a.id.localeCompare(b.id))[0] || (game.user?.isGM?game.user:null); },
  isAuthority() {return !!game.user?.isGM&&this.authority()?.id===game.user.id;},
  emit(type,data) {game.socket.emit(SOCKET,{type,userId:game.userId||game.user.id,epoch:this.epoch,revision:this.revision,...data});},
  opened(){this.mode='draft';this.published=null;this.epoch=Date.now();this.revision=0;this.statuses.clear();this.history.reset(clone(this.env.getState()));this.refreshStatus();},
  changed(label='Изменить сцену',key=null) {
    if(!game.user?.isGM)return;
    const state=this.env.getState();
    if(!state.scene3d?.enabled&&!this.restoring){
      const before=contentState(this.history.state),after=contentState(state);
      if(JSON.stringify(before)!==JSON.stringify(after))this.history.record(clone(state),{label,coalesceKey:key});
    }
    this.saveStatus='Есть изменения';this.refreshStatus();
    globalThis.dispatchEvent?.(new CustomEvent('vn-state-changed',{detail:{revision:this.revision,mode:this.mode}}));
  },
  broadcast(partial=null) {
    const {Manager,Overlay,getState}=this.env,state=getState();if(partial)Object.assign(state,partial);
    Manager._motion.flush();
    if(!game.user?.isGM){
      for(const char of state.chars||[])if(char.playerId===(game.userId||game.user.id)){
        this.emit('vn:intent',{intent:{kind:'speaking',charId:char.id,value:!!char.active}});
        this.emit('vn:intent',{intent:{kind:'emotion',charId:char.id,value:char.activeEmotion||''}});
        if(state.playerControl)this.emit('vn:intent',{intent:{kind:'move',charId:char.id,props:Object.fromEntries(['x','y','zIndex','scale','baseScale','_pinnedWidth'].filter(k=>Number.isFinite(char[k])).map(k=>[k,char[k]]))}});
      }
      Overlay.apply(state);return;
    }
    if(!this.isAuthority()){notify('Сценой управляет другой активный ведущий.','warn');return;}
    if(this.env.isDragging())return;
    this.changed(this.changeLabel||'Изменить сцену',this.coalesceKey||null);this.changeLabel=null;this.coalesceKey=null;
    if(state.open){clearTimeout(Manager._autoSaveTimer);Manager._autoSaveTimer=setTimeout(()=>this.save().catch(()=>{}),1500);}
    if(Manager._shownToPlayers&&(this.mode==='live'||state.scene3d?.enabled))this.publish(false);
    else Overlay.apply(state);
  },
  publish(show=true) {
    if(!this.isAuthority())return;
    const {Manager,Overlay,getState}=this.env,state=getState();if(!state.open)return;
    Manager._shownToPlayers=true;Manager._gmOnlyMode=false;this.published=clone(state);this.published.open=true;this.revision++;
    this.emit('vn:state',{state:this.published});Overlay.apply(state);this.refreshStatus();
    if(show)notify('Подготовленная сцена показана игрокам.');
  },
  sendSnapshot(target) {if(this.published)this.emit('vn:state',{target,state:this.published});if(this.currentCue)this.emit('vn:choices',{target,cueId:this.currentCue.id,choices:this.currentCue.choices.map(c=>({id:c.id,label:c.label}))});},
  setMode(mode) {
    if(this.env.getState().scene3d?.enabled)return;
    this.mode=mode==='live'?'live':'draft';if(this.mode==='live'&&this.env.Manager._shownToPlayers)this.publish(false);this.refreshStatus();
  },
  discardDraft(){if(!this.published)return;this.changeLabel='Вернуть сцену из эфира';this.env.Manager.applySceneState(clone(this.published));},
  async close() {
    if(!this.isAuthority())return;
    clearTimeout(this.env.Manager._autoSaveTimer);clearTimeout(this.cueTimer);await this.save();
    const state=this.env.getState();state.open=false;this.env.Mic.stop();
    this.published={...clone(this.published||state),open:false};this.revision++;this.emit('vn:state',{state:this.published});this.emit('vn:choices',{cueId:null,choices:[]});this.currentCue=null;this.votes=new Map();
    this.env.Manager._shownToPlayers=false;this.env.Manager._gmOnlyMode=false;this.env.Overlay.apply(state);this.env.Panel._instance?.render();
  },
  undo(){if(!this.history?.canUndo||this.env.getState().scene3d?.enabled)return;this.restore(this.history.undo());},
  redo(){if(!this.history?.canRedo||this.env.getState().scene3d?.enabled)return;this.restore(this.history.redo());},
  restore(state){this.restoring=true;try{this.env.Manager.applySceneState(clone(state));}finally{this.restoring=false;}this.refreshStatus();},
  write(key,value) {
    const snapshot=clone(value);this.saveStatus='Сохраняется…';this.refreshStatus();
    const task=this.queue.catch(()=>{}).then(()=>game.settings.set(MODULE,key,snapshot));this.queue=task;
    return task.then(result=>{this.saveStatus='Сохранено';this.refreshStatus();globalThis.dispatchEvent?.(new CustomEvent('vn-save-completed',{detail:{key}}));return result;},error=>{this.saveStatus='Ошибка сохранения';this.refreshStatus();notify('Не удалось сохранить: '+error.message,'error');throw error;});
  },
  update(key,change){const task=this.queue.catch(()=>{}).then(async()=>{this.saveStatus='Сохраняется…';this.refreshStatus();const next=clone(game.settings.get(MODULE,key)||{});change(next);await game.settings.set(MODULE,key,next);this.saveStatus='Сохранено';this.refreshStatus();return next;});this.queue=task;return task.catch(error=>{this.saveStatus='Ошибка сохранения';this.refreshStatus();notify(error.message,'error');throw error;});},
  async save() {
    if(!this.isAuthority())return;
    const state=clone(this.env.getState());state._savedAt=Date.now();state._fullSnapshot=true;
    this.ring.add(createSnapshot(state),{label:'Автосохранение'});
    await this.write(this.env.Presets.AUTOSAVE_KEY,state);await this.write(REVISIONS,this.ring.revisions);await this.write(this.env.Presets.LASTSAVE_KEY,'auto');
    return state;
  },
  installPresets(){
    const P=this.env.Presets;
    P._s=(key,value)=>game.user?.isGM?this.write(key,value):Promise.resolve();
    P.saveMasterLayers=items=>game.user?.isGM?this.write(P.LAYERS_MASTER_KEY,items):Promise.resolve();
    P.saveMasterIimgs=items=>game.user?.isGM?this.write(P.IIMGS_MASTER_KEY,items):Promise.resolve();
    const keys={Chars:P.CHARS_KEY,Scene:P.SCENE_KEY,Layers:P.LAYERS_KEY,Iimgs:P.IIMGS_KEY};
    for(const [suffix,key]of Object.entries(keys)){
      const saveName={Chars:'saveChars',Scene:'saveScene',Layers:'saveLayers',Iimgs:'saveIimgs'}[suffix];
      const deleteName={Chars:'deleteChars',Scene:'deleteScene',Layers:'deleteLayers',Iimgs:'deleteIimgs'}[suffix];
      P[saveName]=(name,value)=>this.update(key,data=>{data[name]=clone(value);});P[deleteName]=name=>this.update(key,data=>{delete data[name];});
    }
  },
  async prepare() {
    if(!this.isAuthority())return;this.prepareId=id();this.statuses.clear();
    for(const user of users().filter(u=>u.active&&!u.isGM))this.statuses.set(user.id,{text:'Загружается…'});
    this.emit('vn:prepare',{prepareId:this.prepareId,assets:sceneAssets(this.env.getState())});this.refreshStatus();
  },
  handleSocket(data) {
    if(!this.ready||!data?.type?.startsWith('vn:'))return false;
    const user=game.users?.get(data.userId),authority=this.authority()?.id;
    if(data.target&&data.target!==(game.userId||game.user.id))return true;
    if(data.type==='vn:hello'){if(this.isAuthority())this.sendSnapshot(data.userId);return true;}
    if(data.type==='vn:state'){
      if(game.user?.isGM||!data.state||!this.gate.accept(data,authority))return true;
      this.remoteRevision=data.revision;this.env.Manager.applyRemote(data.state);this.applyPreferences();
      this.reportReady(data.state,data.revision);return true;
    }
    if(data.type==='vn:intent'){
      if(!this.isAuthority()||!user||user.isGM||!this.published?.open)return true;
      const before=clone(this.published.chars||[]);
      if(!applyPlayerIntent(this.published,user.id,data.intent))return true;
      const publishedChar=this.published.chars.find(c=>c.id===data.intent.charId),draft=this.env.getState().chars.find(c=>c.id===data.intent.charId),previous=before.find(c=>c.id===data.intent.charId);
      if(draft&&publishedChar)for(const key of Object.keys(publishedChar))if(JSON.stringify(draft[key])===JSON.stringify(previous?.[key]))draft[key]=clone(publishedChar[key]);
      this.revision++;this.emit('vn:state',{state:this.published});this.env.Overlay.apply(this.env.getState());return true;
    }
    if(data.type==='vn:motion'){
      if(user?.isGM&&user.id===authority){this.originalMotion(data);return true;}
      if(this.isAuthority()&&user&&!user.isGM)for(const change of(data.changes||[]))if(change.kind==='char')this.handleSocket({...data,type:'vn:intent',intent:{kind:'move',charId:change.id,props:change.props}});
      return true;
    }
    if(data.type==='vn:prepare'){
      if(game.user?.isGM||user?.id!==authority)return true;
      this.loadAbort?.abort();this.loadAbort=new AbortController();
      const state={layers:(data.assets||[]).slice(0,500).map(src=>({src,visible:true}))};
      preloadAssets(state,{signal:this.loadAbort.signal}).then(result=>{if(!result.aborted)this.emit('vn:ready',{prepareId:data.prepareId,failed:result.failed.length,total:result.total});});return true;
    }
    if(data.type==='vn:ready'){
      if(this.isAuthority()&&user&&!user.isGM&&(data.prepareId===this.prepareId||data.stateRevision===this.revision)){this.statuses.set(user.id,{text:data.failed?'Ошибки ресурсов: '+data.failed:'Готов',failed:data.failed});this.refreshStatus();}return true;
    }
    if(data.type==='vn:choice'){
      if(this.isAuthority()&&user&&!user.isGM&&this.currentCue?.id===data.cueId&&this.currentCue?.choices?.some(c=>c.id===data.choiceId)){this.votes??=new Map();this.votes.set(user.id,data.choiceId);this.refreshStatus();}return true;
    }
    if(data.type==='vn:choices'){if(user?.id===authority&&!game.user?.isGM)this.showChoices(data);return true;}
    return false;
  },
  reportReady(state,stateRevision){this.loadAbort?.abort();this.loadAbort=new AbortController();preloadAssets(state,{signal:this.loadAbort.signal}).then(result=>{if(!result.aborted)this.emit('vn:ready',{stateRevision,failed:result.failed.length,total:result.total});});},
  mountOverlay(){
    const overlay=document.getElementById('dd-vn-overlay');if(!overlay)return;
    if(game.user?.isGM){
      const bar=overlay.querySelector('#vn-gm-bar');if(bar&&!bar.querySelector('[data-director-overlay]')){
        const span=document.createElement('span');span.dataset.directorOverlay='';bar.append(span,button('↶','undo','Отменить (Ctrl+Z)'),button('↷','redo','Повторить (Ctrl+Shift+Z)'));bar.addEventListener('click',e=>this.action(e.target.closest('[data-director-action]')?.dataset.directorAction));
      }
    }else if(!overlay.querySelector('[data-reader-settings]')){
      const b=document.createElement('button');b.type='button';b.textContent='Текст';b.dataset.readerSettings='';b.className='vn-quick-btn';b.title='Размер субтитров и уменьшение движения';overlay.querySelector('#vn-quick-bar')?.append(b);b.onclick=()=>this.readerSettings();
    }
    this.applyPreferences();
  },
  readerSettings(){
    const old=document.getElementById('vn-reader-settings');if(old){old.remove();return;}
    const popup=document.createElement('div');popup.id='vn-reader-settings';popup.className='vn-stt-popup';
    const label=document.createElement('label');label.textContent='Размер субтитров';const input=document.createElement('input');input.type='range';input.min='0.8';input.max='2';input.step='0.1';input.value=localStorage.getItem('dd-vn-text-scale')||'1';label.append(input);
    const reduced=document.createElement('label'),check=document.createElement('input');check.type='checkbox';check.checked=localStorage.getItem('dd-vn-reader-reduced')==='1';reduced.append(check,document.createTextNode(' Уменьшить анимации 2D'));
    input.oninput=()=>{localStorage.setItem('dd-vn-text-scale',input.value);this.applyPreferences();};check.onchange=()=>{localStorage.setItem('dd-vn-reader-reduced',check.checked?'1':'0');this.applyPreferences();};
    const close=button('Закрыть','');close.onclick=()=>popup.remove();popup.append(label,reduced,close);document.getElementById('dd-vn-overlay')?.append(popup);
  },
  applyPreferences(){const el=document.getElementById('dd-vn-overlay');if(!el)return;const size=Math.max(.8,Math.min(2,Number(localStorage.getItem('dd-vn-text-scale'))||1));el.style.setProperty('--vn-reader-scale',String(size));el.classList.toggle('vn-reader-reduced',localStorage.getItem('dd-vn-reader-reduced')==='1');},
  action(action){if(action==='undo')this.undo();else if(action==='redo')this.redo();else if(action==='publish')this.publish();else if(action==='prepare')this.prepare();else if(action==='draft')this.setMode('draft');else if(action==='live')this.setMode('live');else if(action==='discard')this.discardDraft();else if(action==='save')this.save().catch(()=>{});},
  mountStatus(host){
    if(!host)return;host.replaceChildren();host.classList.add('vn-director-status');
    const text=document.createElement('p');text.dataset.directorStatus='';text.setAttribute('role','status');
    const actions=document.createElement('div');actions.className='vn-director-actions';
    for(const [label,action,tip]of[['Черновик','draft','Правки видит только ведущий до нажатия «В эфир».'],['Сразу в эфир','live','Все следующие правки сразу видят игроки.'],['↶ Отменить','undo','Ctrl+Z; одно перетаскивание — один шаг.'],['↷ Повторить','redo','Ctrl+Shift+Z'],['Подготовить игрокам','prepare','Загрузить изображения и видео заранее, не меняя текущий показ.'],['В эфир','publish','Показать игрокам подготовленную сцену.'],['Вернуть из эфира','discard','Заменить черновик текущей опубликованной сценой.'],['Сохранить','save','Сохранить полную сцену и ревизию восстановления.']])actions.append(button(label,action,tip));
    const clients=document.createElement('p');clients.dataset.directorClients='';clients.className='vn-director-clients';
    const recovery=document.createElement('details'),summary=document.createElement('summary');summary.textContent='История восстановления';recovery.append(summary);
    const select=document.createElement('select');select.dataset.directorRevisions='';select.setAttribute('aria-label','Версия автосохранения');const restore=button('Восстановить','');restore.onclick=()=>{const entry=this.ring.get(Number(select.value));if(entry){this.changeLabel='Восстановить автосохранение';this.env.Manager.applySceneState(applySnapshot(this.env.getState(),entry.snapshot));}};recovery.append(select,restore);
    const tools=document.createElement('details'),toolsTitle=document.createElement('summary');toolsTitle.textContent='Подготовка эфира и сохранения';tools.append(toolsTitle);const extra=document.createElement('div');extra.className='vn-director-actions';for(const b of [...actions.children])if(['prepare','discard','save'].includes(b.dataset.directorAction))extra.append(b);tools.append(extra,clients,recovery);host.append(text,actions,tools);host.addEventListener('click',e=>this.action(e.target.closest('[data-director-action]')?.dataset.directorAction));
  },
  refreshStatus(){
    if(!this.ready)return;const state=this.env.getState(),is3D=!!state.scene3d?.enabled;
    const live=this.env.Manager._shownToPlayers;const dirty=live&&this.published&&JSON.stringify(contentState(state))!==JSON.stringify(contentState(this.published));
    const text=(!state.open?'Сцена закрыта':!live?'Только ведущий':is3D||this.mode==='live'?'Эфир · правки сразу видны игрокам':dirty?'Черновик · есть неопубликованные изменения':'Черновик · совпадает с эфиром')+' · '+this.saveStatus;
    document.querySelectorAll('[data-director-status],[data-director-overlay]').forEach(el=>el.textContent=text);
    document.querySelectorAll('[data-director-action]').forEach(b=>{const a=b.dataset.directorAction;if(a==='undo')b.disabled=is3D||!this.history.canUndo;if(a==='redo')b.disabled=is3D||!this.history.canRedo;if(['draft','live'].includes(a)){b.disabled=is3D;b.setAttribute('aria-pressed',String(this.mode===a));}if(['publish','prepare'].includes(a))b.disabled=!state.open;if(a==='discard')b.disabled=!dirty;});
    document.querySelectorAll('[data-director-clients]').forEach(el=>{const active=users().filter(u=>u.active&&!u.isGM);el.textContent=active.length?active.map(u=>u.name+': '+(this.statuses.get(u.id)?.text||'Ожидание подготовки')).join(' · '):'Нет подключённых игроков';if(this.votes?.size)el.textContent+=' · '+[...this.votes].map(([userId,choiceId])=>(game.users.get(userId)?.name||userId)+' → '+(this.currentCue?.choices.find(c=>c.id===choiceId)?.label||choiceId)).join('; ');});
    document.querySelectorAll('[data-director-revisions]').forEach(select=>{const previous=select.value;select.replaceChildren();for(const rev of[...this.ring.revisions].reverse()){const option=document.createElement('option');option.value=rev.revision;option.textContent='#'+rev.revision+' · '+new Date(rev.createdAt).toLocaleString();select.append(option);}if([...select.options].some(o=>o.value===previous))select.value=previous;});
  },
  mountPanel(panel,host){
    if(!this.ready)return;this.panelUI?.destroy?.();this.projectUI?.destroy?.();
    this.panelUI=mountPanelUI(host,{language:game.i18n.lang,selectedIds:this.selected,characters:this.env.getState().chars,onSelectionChange:ids=>{this.selected=ids;}});
    this.mountStatus(host.querySelector('#vn-session-status'));
    for(const action of['vn-chars-import-bulk','vn-chars-hide-selected','vn-chars-show-selected'])host.querySelector('[data-action="'+action+'"]')?.addEventListener('click',()=>{
      if(action==='vn-chars-import-bulk'){this.importCharacters();return;}
      const visible=action==='vn-chars-show-selected';const selected=new Set(this.selected);
      if(!selected.size){notify('Сначала отметьте персонажей флажками.','warn');return;}
      const chars=clone(this.env.getState().chars);for(const c of chars)if(selected.has(c.id)){c.visible=visible;if(!visible)c.active=false;}
      this.changeLabel=visible?'Показать выбранных персонажей':'Скрыть выбранных персонажей';this.env.Manager.setChars(chars);this.env.Manager.syncEditorCopies();panel.render();
    });
    this.projectUI=mountProjectUI({libraryHost:host.querySelector('#vn-scene-library'),presetsHost:host.querySelector('#vn-preset-manager'),cuesHost:host.querySelector('#vn-cue-manager')},this.projectOptions());this.refreshStatus();
  },
  importCharacters(){openBulkImport({actors:game.actors?.contents||[],users:users(),chars:clone(this.env.getState().chars),makeChar:this.env.newChar,onImport:async result=>{this.changeLabel='Импортировать персонажей';this.env.Manager.setChars(result.chars);this.env.Manager.syncEditorCopies();this.env.Panel._instance?.render();await this.save();notify('Добавлено: '+result.added.length+'. Пропущено дублей: '+result.skipped.length+'.');},browseFolder:dialog=>new Promise(resolve=>{
    const Picker=foundry.applications.apps.FilePicker.implementation;dialog.dataset.suspend='1';dialog.close();let settled=false;
    const finish=value=>{if(settled)return;settled=true;if(!dialog.isConnected)document.body.append(dialog);dialog.showModal();delete dialog.dataset.suspend;resolve(value);};
    const picker=new Picker({type:'folder',callback:async folder=>{try{const result=await Picker.browse('data',folder);finish(result.files||[]);}catch(error){notify(error.message,'error');finish(null);}}});picker.render(true);
    const observer=new MutationObserver(()=>{const element=picker.element?.[0]||picker.element;if(element&&!element.isConnected){observer.disconnect();finish(null);}});observer.observe(document.body,{childList:true,subtree:true});setTimeout(()=>{observer.disconnect();finish(null);},120000);
  })});},
  projectOptions(){return{
    getState:()=>clone(this.projectData),saveState:async next=>{this.projectData=clone(next);await this.write(PROJECTS,this.projectData);},
    captureScene:({kind='full'}={})=>createSnapshot(clone(this.env.getState()),{kind}),
    applyScene:snapshot=>{this.changeLabel='Загрузить сцену';this.env.Manager.applySceneState(applySnapshot(this.env.getState(),snapshot));},
    playCue:cue=>this.playCue(cue),resolveCharacter:charId=>clone(this.env.getState().chars.find(c=>c.id===charId)||{name:charId}),listCharacters:()=>clone(this.env.getState().chars),notify,
    presetTypes:[{id:'chars',label:'Составы персонажей'},{id:'layers',label:'Слои'},{id:'iimgs',label:'Интерактивные элементы'},{id:'scene',label:'Сцены прежнего формата'}],
    listPresets:()=>this.listPresets(),loadPreset:(type,name,options)=>this.loadPreset(type,name,options),savePreset:(type,name)=>this.savePreset(type,name),renamePreset:(type,name,newName)=>this.renamePreset(type,name,newName),deletePreset:(type,name)=>this.deletePreset(type,name),exportPreset:(type,name)=>this.exportPreset(type,name),importPreset:data=>this.importPreset(data),
  };},
  presetKey(type){const P=this.env.Presets;const key={chars:P.CHARS_KEY,layers:P.LAYERS_KEY,iimgs:P.IIMGS_KEY,scene:P.SCENE_KEY}[type];if(!key)throw new Error('Неизвестный тип пресета.');return key;},
  listPresets(){const result=[];for(const type of['chars','layers','iimgs','scene'])for(const[name,data]of Object.entries(game.settings.get(MODULE,this.presetKey(type))||{}))result.push({type,name,count:Array.isArray(data)?data.length:data.chars?.length||0});return result;},
  presetValue(type,name){const value=(game.settings.get(MODULE,this.presetKey(type))||{})[name];if(!value)throw new Error('Пресет не найден: '+name);return clone(value);},
  async loadPreset(type,name,{mode='replace'}={}){
    const data=this.presetValue(type,name),state=this.env.getState();this.changeLabel='Загрузить пресет «'+name+'»';
    if(type==='scene')this.env.Manager.applySceneState(data.schema?applySnapshot(state,data):data);
    else{const key={chars:'chars',layers:'layers',iimgs:'interactiveImages'}[type];const setter={chars:'setChars',layers:'setLayers',iimgs:'setInteractiveImages'}[type];const transformOnly=type!=='chars'&&data.length>0&&data.every(item=>!('src'in item)&&!('text'in item)&&!('type'in item));const value=transformOnly?this.env.Presets.applyTransformSnapshot(state[key],data):mode==='merge'?mergePresetItems(state[key],data):data;this.env.Manager[setter](value);this.env.Manager.syncEditorCopies();this.env.Panel._instance?.render();}
    await this.save();
  },
  async savePreset(type,name){name=String(name||'').trim();if(!name)throw new Error('Введите имя пресета.');const state=this.env.getState(),value=type==='scene'?clone(state):clone(state[{chars:'chars',layers:'layers',iimgs:'interactiveImages'}[type]]);await this.update(this.presetKey(type),data=>{data[name]=value;});},
  async renamePreset(type,name,newName){newName=String(newName||'').trim();if(!newName)throw new Error('Введите новое имя.');await this.update(this.presetKey(type),data=>{if(newName!==name&&Object.hasOwn(data,newName))throw new Error('Такое имя уже существует.');if(!Object.hasOwn(data,name))throw new Error('Пресет не найден.');data[newName]=data[name];if(newName!==name)delete data[name];});},
  deletePreset(type,name){return this.update(this.presetKey(type),data=>{delete data[name];});},
  exportPreset(type,name){return{schema:'ddvn.preset',version:1,type,name,data:this.presetValue(type,name)};},
  async importPreset(input){const doc=typeof input==='string'?JSON.parse(input):input;if(!doc||doc.schema!=='ddvn.preset'||doc.version!==1)throw new Error('Ожидается файл пресета Drama Director.');const key=this.presetKey(doc.type);let value;if(doc.type==='scene')value=doc.data.schema?applySnapshot(this.env.getState(),doc.data):migrateLegacySnapshot(doc.data,{masterLayers:this.env.getState().layers,masterIimgs:this.env.getState().interactiveImages}).state;else{if(!Array.isArray(doc.data)||doc.data.length>4000)throw new Error('Неверный состав пресета.');value=doc.type==='chars'?parseCharacterImport(doc.data).map(c=>c.data):clone(doc.data);createSnapshot({...clone(this.env.getState()),[{layers:'layers',iimgs:'interactiveImages',chars:'chars'}[doc.type]]:value});}let name=String(doc.name||'Импорт').slice(0,160);await this.update(key,data=>{let next=name,index=2;while(Object.hasOwn(data,next))next=name+' ('+(index++)+')';data[next]=value;});},
  playCue(raw){
    if(!this.isAuthority())return;clearTimeout(this.cueTimer);const cue=normalizeCue(raw);if(!this.env.getState().open){this.env.getState().open=true;this.env.Overlay.build();}this.currentCue=publicCue(cue);this.votes=new Map();
    const char=this.env.getState().chars.find(c=>c.id===cue.characterId);if(char&&cue.emotion!==undefined)char.activeEmotion=cue.emotion;
    this.env.Manager.showDialogue(cue.speaker||char?.name||'',cue.text,cue.color);this.publish(false);
    this.emit('vn:choices',{cueId:cue.id,choices:cue.choices.map(c=>({id:c.id,label:c.label}))});

  },
  showChoices(data){document.getElementById('vn-audience-choices')?.remove();if(!data.choices?.length)return;const host=document.createElement('div');host.id='vn-audience-choices';host.setAttribute('aria-label','Выбор ответа');for(const choice of data.choices.slice(0,20)){const b=button(choice.label,'');b.onclick=()=>{this.emit('vn:choice',{cueId:data.cueId,choiceId:choice.id});host.querySelectorAll('button').forEach(x=>{x.disabled=true;x.setAttribute('aria-pressed',String(x===b));});};host.append(b);}document.getElementById('dd-vn-overlay')?.append(host);},
};
