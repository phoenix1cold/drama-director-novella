// Foundry document and ApplicationV2 harness. Panel rendering uses the real HBS.
export async function bootVN({ language = 'ru', player = false, render = true } = {}) {
  window.notifications = []; window.packets = []; window.appliedOverlays = [];
  window.settingWrites = []; window.renderFailures = [];
  const translations = await (await fetch('/lang/' + language + '.json')).json();
  const localize = key => key.split('.').reduce((obj, part) => obj?.[part], translations) ?? key;
  window.ui = { notifications: Object.fromEntries(['info','warn','error'].map(level => [level, message => notifications.push({ level, message })])) };
  const gm = { id:'gm', name:'Game Master', isGM:true, active:true };
  const audience = { id:'player', name:'Player One', isGM:false, active:true };
  const otherGM = { id:'gm-two', name:'Second GM', isGM:true, active:true };
  class Documents extends Map {
    get contents() { return [...this.values()]; }
    filter(fn) { return this.contents.filter(fn); }
    map(fn) { return this.contents.map(fn); }
    find(fn) { return this.contents.find(fn); }
    [Symbol.iterator]() { return this.values(); }
  }
  const actors = new Documents([
    ['actor-a', { id:'actor-a', name:'Aria', img:'/fixture.svg', ownership:{player:3}, folder:{name:'Heroes'} }],
    ['actor-b', { id:'actor-b', name:'Boris', img:'/fixture.svg', ownership:{}, folder:{name:'Heroes'} }],
    ['actor-c', { id:'actor-c', name:'Cora', img:'/fixture.svg', ownership:{}, folder:{name:'Villains'} }],
  ]);
  audience.character = actors.get('actor-a');
  const users = new Documents([[gm.id,gm],[audience.id,audience],[otherGM.id,otherGM]]); users.activeGM = gm;
  const settings = new Map(); window.mockSettings = settings;
  const socketListeners = new Map();
  window.game = {
    user: player ? audience : gm, userId: player ? audience.id : gm.id, users, actors,
    i18n:{lang:language,localize,format:(key,values={}) => Object.entries(values).reduce((text,[key,value])=>text.replaceAll('{'+key+'}',value),localize(key))},
    settings:{
      register:(module,key,options)=>{ if(!settings.has(key)) settings.set(key,structuredClone(options.default)); },
      get:(module,key)=>settings.get(key),
      set:async(module,key,value)=>{settingWrites.push({key,value:structuredClone(value)});settings.set(key,structuredClone(value));return value;},
    },
    socket:{on:(name,listener)=>socketListeners.set(name,listener),emit:(channel,data)=>packets.push(structuredClone(data))},
    macros:new Documents(), modules:new Map(), keybindings:{ get:()=>[] },
  };
  window.mockReceive = packet => socketListeners.get('module.drama-director-novella')?.(packet);
  const hooks = new Map();
  window.Hooks = { on:(name,listener)=>{const entries=hooks.get(name)||[];entries.push(listener);hooks.set(name,entries);},once:()=>{},callAll:(name,...args)=>(hooks.get(name)||[]).forEach(fn=>fn(...args)) };
  const template = await (await fetch('/templates/vn-panel.hbs')).text();
  Handlebars.registerHelper('localize',localize); Handlebars.registerHelper('ddEq',(a,b)=>a===b);
  Handlebars.registerHelper('ddIsVideo',src=>/\.(webm|mp4)(?:[?#].*)?$/i.test(src||''));
  Handlebars.registerHelper('checked',value=>value?'checked':'');
  Handlebars.registerHelper('select',(value,options)=>options.fn(this));
  const compile=Handlebars.compile(template);
  class ApplicationV2 {
    constructor(options={}) { this.options=options; this.rendered=false; this.position={width:1100,height:780}; }
    render() {
      this.renderPromise=(this.renderPromise||Promise.resolve()).then(async()=>{
        const context=await this._prepareContext();
        if(!this.element){this.element=document.createElement('div');this.element.id='dd-vn-panel';this.element.className='application drama-director dd-vn-panel';document.body.append(this.element);}
        this.element.innerHTML=compile(context);this.rendered=true;this._onRender(context,{});return this;
      }).catch(error=>{renderFailures.push(error.stack||error.message);throw error;});
      return this.renderPromise;
    }
    _onRender() {}
    async close() { this.element?.remove();this.rendered=false; }
    setPosition(position) { Object.assign(this.position,position); }
  }
  window.foundry = {
    applications:{api:{ApplicationV2,HandlebarsApplicationMixin:Base=>Base},apps:{FilePicker:{implementation:class {render(){}}}}},
    utils:{deepClone:value=>structuredClone(value),mergeObject:(a,b)=>Object.assign(a,b),randomID:()=>crypto.randomUUID()},
  };
  window.canvas={scene:{tokens:[]},tokens:{placeables:[]}};
  window.fromUuid=async()=>null; window.Dialog={confirm:async()=>true};
  window.CONST={DOCUMENT_OWNERSHIP_LEVELS:{OWNER:3}};
  window.core=await import('/scripts/visual-novel.mjs');
  window.director=(await import('/scripts/vn-director.mjs')).Director;
  // Rendering the panel is real; overlay painting is captured to keep this suite
  // focused on panel/state/session workflows (renderer.spec covers the overlay).
  core.DDVNOverlay.apply=state=>appliedOverlays.push(structuredClone(state));
  core.DDVNOverlay.ensureOpen=()=>{};
  window.state=core.DDVNManager.getState();
  Object.assign(state,{open:true,background:'/fixture.svg',mouseControl:false,horizonLine:false});
  state.scene3d.enabled=false;
  state.chars=[
    {...core.newChar('left',0),id:'aria',name:'Aria',img:'/fixture.svg',actorId:'actor-a',playerId:'player',visible:true,active:true},
    {...core.newChar('center',0),id:'boris',name:'Boris',img:'/fixture.svg',visible:true,active:false},
    {...core.newChar('right',0),id:'cora',name:'Cora',img:'/fixture.svg',visible:false,active:false},
  ];
  state.layers=[{...core.newLayer('text'),id:'layer-text',type:'text',text:'Full layer content',src:'',visible:true,x:25,y:45}];
  state.interactiveImages=[{...core.newInteractiveImage(),id:'image-clue',name:'Clue',src:'/fixture.svg',hoverSrc:'/fixture.svg',macroId:'macro-clue',visible:true}];
  core.initVNSystem();
  window.panel=new core.DDVNPanel();
  window.renderPanel=async()=>{await panel.render();await new Promise(done=>requestAnimationFrame(()=>done()));};
  if(render) await renderPanel();
  window.qaReady=true;
  return { ready:true };
}
window.bootVN=bootVN;
