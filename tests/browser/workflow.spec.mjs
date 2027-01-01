import { createRequire } from 'node:module';
import { test, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { readFile, mkdir, copyFile } from 'node:fs/promises';
import { resolve, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../..');
const artifacts = resolve(repo,'test-results/workflow-screenshots');
const require = createRequire(import.meta.url);
const handlebarsFile = require.resolve('handlebars/dist/handlebars.js');
let server, base;
const failures = new WeakMap();
test.use({ viewport: { width: 1100, height: 850 } });

test.beforeAll(async () => {
  await mkdir(artifacts,{recursive:true});
  server = createServer(async (req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (path === '/') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end('<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/styles/drama-director.css"><link rel="stylesheet" href="/styles/vn.css"><link rel="stylesheet" href="/styles/usability.css"><link rel="stylesheet" href="/styles/workflow.css"><link rel="stylesheet" href="/styles/theme.css"><style>html,body{margin:0;width:100%;height:100%;background:#121217;color:#eee;font-family:system-ui}*{box-sizing:border-box}#dd-vn-panel{display:flex;position:relative;width:100vw;height:100vh;overflow:hidden}button,input,select,textarea{font:inherit}button{cursor:pointer}</style><script src="/qa/handlebars.js"></script><script type="module" src="/qa/harness.mjs"></script></head><body></body></html>'); return;
    }
    if (path === '/fixture.svg' || path.startsWith('/modules/')) {
      res.setHeader('Content-Type', 'image/svg+xml');res.end('<svg xmlns="http://www.w3.org/2000/svg" width="150" height="200"><rect width="150" height="200" fill="#334966"/><circle cx="75" cy="65" r="35" fill="#e3b881"/><path d="M20 200v-50a55 55 0 01110 0v50" fill="#8b607d"/></svg>');return;
    }
    try {
      const file = path === '/qa/handlebars.js' ? handlebarsFile : path === '/qa/harness.mjs' ? resolve(here,'fixtures/workflow-harness.mjs') : resolve(repo,'.'+path);
      if (!file.startsWith(repo) && file !== handlebarsFile) throw Error('Invalid path');
      const type={'.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.hbs':'text/plain'}[extname(file)] || 'application/octet-stream';
      res.setHeader('Content-Type',type+'; charset=utf-8');res.end(await readFile(file));
    } catch { res.statusCode=404;res.end(); }
  });
  await new Promise(done=>server.listen(0,'127.0.0.1',done));
  base='http://127.0.0.1:'+server.address().port;
});
test.afterAll(async()=>{await new Promise(done=>server?.close(done));});
test.beforeEach(async({page})=>{const errors=[];failures.set(page,errors);page.on('pageerror',e=>errors.push(e.message));});
test.afterEach(async({page})=>{
  if(page.isClosed()) return;
  expect(await page.evaluate(()=>window.renderFailures||[])).toEqual([]);
  expect(failures.get(page)).toEqual([]);
});
async function boot(page, options={}) {
  await page.goto(base);await page.waitForFunction(()=>typeof window.bootVN==='function');
  await page.evaluate(options=>bootVN(options),options);
}
async function settled(page) { await page.evaluate(async()=>{await panel.renderPromise;await director.queue;await new Promise(done=>requestAnimationFrame(()=>done()));}); }
async function tab(page,name) {await page.locator('.vn-nav-btn[data-vtab="'+name+'"]').click();}
async function snapshot(page,testInfo,name) {const file=testInfo.outputPath(name);await page.screenshot({path:file,fullPage:true});await copyFile(file,resolve(artifacts,name));}

// Measure composited colors, including translucent control fills. This catches
// native white buttons, inherited low-contrast labels and placeholder regressions.
async function paletteAudit(page, roots = '#dd-vn-panel, .vn-director-dialog') {
  return page.evaluate(roots => {
    const rgb = value => {
      const match = value.match(/^rgba?\(([^)]+)\)$/);
      if (!match) throw new Error('Unsupported computed color: ' + value);
      const values = match[1].split(/[ ,/]+/).map(Number);
      return [...values.slice(0,3), values[3] ?? 1];
    };
    const over = (fg,bg) => { const alpha=fg[3]+bg[3]*(1-fg[3]);return [0,1,2].map(i=>(fg[i]*fg[3]+bg[i]*bg[3]*(1-fg[3]))/(alpha||1)).concat(alpha); };
    const luminance = color => color.slice(0,3).map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;}).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
    const ratio = (a,b) => {const values=[luminance(a),luminance(b)].sort((a,b)=>b-a);return (values[0]+.05)/(values[1]+.05);};
    const background = el => el ? over(rgb(getComputedStyle(el).backgroundColor),background(el.parentElement)) : [255,255,255,1];
    const visible = el => {const s=getComputedStyle(el);return el.getClientRects().length&&s.visibility!=='hidden'&&s.display!=='none'&&!el.closest('[data-vtab-content="3d"]');};
    const label = el => (el.id ? '#'+el.id : el.tagName.toLowerCase()+'.'+[...el.classList].join('.'))+' '+(el.textContent||el.getAttribute('placeholder')||'').trim().replace(/\s+/g,' ').slice(0,90);
    const text=[],buttons=[],placeholders=[];
    for(const root of document.querySelectorAll(roots)) for(const el of [root,...root.querySelectorAll('*')]) {
      if(!visible(el)||el.matches('script,style,option,i,svg,path'))continue;
      const style=getComputedStyle(el),bg=background(el),disabled=el.closest(':disabled,[aria-disabled="true"]');
      const direct=[...el.childNodes].some(n=>n.nodeType===Node.TEXT_NODE&&n.textContent.trim());
      const textControl=el.matches('textarea,select,input:not([type=checkbox],[type=radio],[type=range],[type=color],[type=hidden],[type=file])');
      if(!disabled&&(direct||textControl)) {
        let alpha=1;for(let parent=el;parent;parent=parent.parentElement)alpha*=Number(getComputedStyle(parent).opacity);
        const fg=rgb(style.color);fg[3]*=alpha;
        text.push({element:label(el),ratio:ratio(over(fg,bg),bg),color:style.color,background:bg.slice(0,3)});
      }
      if(el.matches('button'))buttons.push({element:label(el),background:bg.slice(0,3),luminance:luminance(bg),disabled:!!disabled,cursor:style.cursor,opacity:Number(style.opacity),color:style.color});
      if(!disabled&&el.matches('input[placeholder],textarea[placeholder]')&&el.getAttribute('placeholder')) {
        const placeholder=getComputedStyle(el,'::placeholder'),fg=rgb(placeholder.color);fg[3]*=Number(placeholder.opacity);
        placeholders.push({element:label(el),ratio:ratio(over(fg,bg),bg)});
      }
    }
    return {text,buttons,placeholders};
  },roots);
}
function assertReadable(audit, name, dark) {
  expect.soft(audit.text.length,name+' text sample count').toBeGreaterThan(8);
  expect.soft(audit.text.filter(item=>item.ratio<4.5),name+' text contrast >= 4.5:1').toEqual([]);
  expect.soft(audit.placeholders.filter(item=>item.ratio<3),name+' placeholder contrast >= 3:1').toEqual([]);
  if(dark) expect.soft(audit.buttons.filter(item=>item.luminance>.8),name+' controls use a deliberate dark or accent fill').toEqual([]);
  expect.soft(audit.buttons.filter(item=>item.disabled&&item.cursor==='pointer'),name+' disabled buttons do not advertise clicks').toEqual([]);
}

test('real inspector categories and accessible hints preserve editing controls',async({page},testInfo)=>{
  await boot(page);await tab(page,'chars');
  await page.locator('.vn-char-card[data-char-id="aria"]').click();
  const inspector=page.locator('[data-inspector-for="aria"]');
  await expect(inspector).toBeVisible();
  await expect(inspector.locator('.vn-ui-category')).toHaveCount(8);
  const hint=inspector.locator('.vn-ui-help-toggle').first();
  await hint.click();await expect(hint).toHaveAttribute('aria-expanded','true');
  await expect(inspector.locator('[role="tooltip"]').first()).toBeVisible();
  await hint.press('Escape');await expect(hint).toHaveAttribute('aria-expanded','false');
  const transform=inspector.locator('[data-vn-category$=":transform"]');
  await expect(transform.locator('.vn-char-x')).toBeVisible();
  await transform.locator('.vn-char-x').fill('145');
  await transform.locator('.vn-char-x').dispatchEvent('change');
  expect(await page.evaluate(()=>state.chars[0].x)).toBe(145);
  expect(await page.evaluate(()=>packets.filter(p=>p.type==='vn:state'))).toEqual([]);
  await snapshot(page,testInfo,'workflow-1100.png');
});

test('filter selection hides and shows a batch with one undo and redo',async({page})=>{
  await boot(page);await tab(page,'chars');
  await page.locator('#vn-char-filter').selectOption('visible');
  await expect(page.locator('.vn-char-card:visible')).toHaveCount(2);
  await page.locator('[data-action="vn-chars-select-all"]').click();
  await expect(page.locator('#vn-chars-selected-count')).toHaveText('2 выбрано');
  await page.locator('[data-action="vn-chars-hide-selected"]').click();await settled(page);
  expect(await page.evaluate(()=>state.chars.map(c=>c.visible))).toEqual([false,false,false]);
  await page.locator('[data-director-action="undo"]').click();await settled(page);
  expect(await page.evaluate(()=>state.chars.map(c=>c.visible))).toEqual([true,true,false]);
  expect(await page.evaluate(()=>!!director.history.canUndo)).toBe(false);
  await page.locator('[data-director-action="redo"]').click();await settled(page);
  expect(await page.evaluate(()=>state.chars.map(c=>c.visible))).toEqual([false,false,false]);
  await page.locator('[data-action="vn-chars-show-selected"]').click();await settled(page);
  expect(await page.evaluate(()=>state.chars.map(c=>c.visible))).toEqual([true,true,false]);
  await page.locator('#vn-char-search').fill('cora');
  await expect(page.locator('.vn-char-card:visible')).toHaveCount(1);
});

test('bulk Actor review skips existing links and commits one undoable roster change',async({page})=>{
  await boot(page);await tab(page,'chars');
  await page.locator('[data-action="vn-chars-import-bulk"]').click();
  const dialog=page.locator('#vn-bulk-import');await expect(dialog).toBeVisible();
  await expect(dialog.locator('.vn-import-candidate')).toHaveCount(3);
  await expect(dialog.locator('.vn-import-candidate').filter({hasText:'Aria'})).toContainText('уже в составе');
  await dialog.locator('[data-select="all"]').click();
  await dialog.locator('[data-import]').click();await expect(dialog).toHaveCount(0);await settled(page);
  expect(await page.evaluate(()=>({count:state.chars.length,actors:state.chars.map(c=>c.actorId).filter(Boolean),visible:state.chars.slice(3).map(c=>c.visible)}))).toEqual({count:5,actors:['actor-a','actor-b','actor-c'],visible:[false,false]});
  await page.locator('[data-director-action="undo"]').click();await settled(page);
  expect(await page.evaluate(()=>state.chars.length)).toBe(3);
  expect(await page.evaluate(()=>!!director.history.canUndo)).toBe(false);
  await page.locator('[data-director-action="redo"]').click();await settled(page);
  expect(await page.evaluate(()=>state.chars.length)).toBe(5);
  expect(await page.evaluate(()=>notifications.some(n=>/Пропущено дублей: 1/.test(n.message)))).toBe(true);
});

test('library stores complete layers and interactive content; preset type select has valid IDs',async({page})=>{
  await boot(page);await tab(page,'presets');
  const manager=page.locator('#vn-preset-manager');
  expect(await manager.getByLabel('Тип',{exact:true}).locator('option').evaluateAll(options=>options.map(o=>o.value))).toEqual(['chars','layers','iimgs','scene']);
  await manager.getByLabel('Тип',{exact:true}).selectOption('layers');
  await manager.getByLabel('Название',{exact:true}).fill('Complete layer preset');
  await manager.getByRole('button',{name:'Сохранить пресет',exact:true}).click();
  await expect(manager.locator('.vn-project-card').filter({hasText:'Complete layer preset'})).toBeVisible();
  expect(await page.evaluate(()=>mockSettings.get('vnLayerPresets')['Complete layer preset'][0].text)).toBe('Full layer content');
  await tab(page,'scenario');
  const library=page.locator('#vn-scene-library');
  await library.locator('details > summary').filter({hasText:'Сохранить текущую сцену'}).click();
  await library.getByLabel('Название',{exact:true}).fill('Complete scene');
  await library.getByLabel('Содержимое',{exact:true}).selectOption('full');
  await library.getByRole('button',{name:'Сохранить текущую сцену',exact:true}).click();
  await expect(library.locator('.vn-project-card')).toHaveCount(1);
  await page.evaluate(()=>{state.layers=[];state.interactiveImages=[];state.chars[0].name='Changed';});
  await library.getByRole('button',{name:'Загрузить',exact:true}).click();await settled(page);
  expect(await page.evaluate(()=>({layer:state.layers[0].text,src:state.interactiveImages[0].src,macro:state.interactiveImages[0].macroId,name:state.chars[0].name}))).toEqual({layer:'Full layer content',src:'/fixture.svg',macro:'macro-clue',name:'Aria'});
  await page.evaluate(()=>director.save());
  expect(await page.evaluate(()=>mockSettings.get('vnAutoSave').layers[0].text)).toBe('Full layer content');
  expect(await page.evaluate(()=>mockSettings.get('vnRevisions').length)).toBeGreaterThan(0);
});

test('draft stays local; only authority publishes; late audience gets published snapshot',async({page,context})=>{
  await boot(page);
  await page.evaluate(()=>{state.background='/draft.svg';core.DDVNManager.broadcast();});
  expect(await page.evaluate(()=>packets.filter(p=>p.type==='vn:state').length)).toBe(0);
  await page.locator('[data-director-action="publish"]').click();
  const published=await page.evaluate(()=>packets.filter(p=>p.type==='vn:state').at(-1));
  expect(published.state.background).toBe('/draft.svg');expect(published.userId).toBe('gm');
  await page.evaluate(()=>{state.background='/unpublished.svg';core.DDVNManager.broadcast();mockReceive({type:'vn:hello',userId:'player'});});
  const snapshot=await page.evaluate(()=>packets.filter(p=>p.type==='vn:state').at(-1));
  expect(snapshot.target).toBe('player');expect(snapshot.state.background).toBe('/draft.svg');
  const player=await context.newPage();const errors=[];player.on('pageerror',e=>errors.push(e.message));
  await boot(player,{player:true,render:false});
  await player.evaluate(packet=>mockReceive(packet),snapshot);
  expect(await player.evaluate(()=>state.background)).toBe('/draft.svg');
  await player.evaluate(packet=>mockReceive({...packet,revision:packet.revision+1,userId:'gm-two',state:{...packet.state,background:'/forged.svg'}}),snapshot);
  expect(await player.evaluate(()=>state.background)).toBe('/draft.svg');
  await player.evaluate(packet=>mockReceive({...packet,revision:packet.revision-1,state:{...packet.state,background:'/stale.svg'}}),snapshot);
  expect(await player.evaluate(()=>state.background)).toBe('/draft.svg');
  expect(errors).toEqual([]);await player.close();
  expect(await page.evaluate(()=>{const count=packets.length;game.user=game.users.get('gm-two');game.userId=game.user.id;director.publish();return packets.length===count;})).toBe(true);
});

test('cue editor publishes dialogue and choices without GM notes or transition IDs',async({page})=>{
  await boot(page);await tab(page,'scenario');const cues=page.locator('#vn-cue-manager');
  await cues.getByRole('button',{name:'Добавить реплику',exact:true}).click();
  await expect(cues.getByLabel('Текст реплики',{exact:true})).toBeVisible();
  await cues.getByLabel('Текст реплики',{exact:true}).fill('Welcome to the scene.');
  await cues.locator('details > summary').filter({hasText:'Заметки ведущего'}).click();
  await cues.getByLabel('Заметки ведущего (не отправляются игрокам)',{exact:true}).fill('SECRET_GM_NOTE_42');
  await cues.locator('details > summary').filter({hasText:'Переходы и выборы'}).click();
  await cues.getByRole('button',{name:'Добавить вариант выбора',exact:true}).click();
  await cues.getByLabel('Текст выбора',{exact:true}).fill('Open the door');
  await cues.getByRole('button',{name:'Сохранить реплику',exact:true}).click();
  await cues.getByRole('button',{name:'Показать / продолжить',exact:true}).click();await settled(page);
  expect(await page.evaluate(()=>state.dialogue.text)).toBe('Welcome to the scene.');
  expect(await page.evaluate(()=>mockSettings.get('vnProjects').cues[0].notes)).toBe('SECRET_GM_NOTE_42');
  expect(await page.evaluate(()=>JSON.stringify(packets))).not.toContain('SECRET_GM_NOTE_42');
  const choices=await page.evaluate(()=>packets.filter(p=>p.type==='vn:choices').at(-1));
  expect(choices.choices).toEqual([{id:expect.any(String),label:'Open the door'}]);
  expect(JSON.stringify(choices)).not.toContain('nextCueId');
});

for(const theme of ['dark','light']) test(theme+' console palette keeps controls and text readable',async({page},testInfo)=>{
  test.setTimeout(120000);
  await boot(page);
  await page.evaluate(theme=>document.body.classList.toggle('theme-light',theme==='light'),theme);
  await tab(page,'chars');
  await page.locator('.vn-char-card[data-char-id="aria"]').click();
  await page.mouse.move(1090,840);
  await page.waitForTimeout(180);
  const dark=theme==='dark';
  assertReadable(await paletteAudit(page),theme+' character inspector',dark);
  const input=await page.locator('#vn-char-search').evaluate(el=>({background:getComputedStyle(el).backgroundColor,scheme:getComputedStyle(el).colorScheme}));
  expect(input.scheme).toBe(theme);
  const channels=input.background.match(/[\d.]+/g).slice(0,3).map(Number);
  expect(channels.reduce((sum,n)=>sum+n,0)/3,theme+' input surface brightness')[dark?'toBeLessThan':'toBeGreaterThan'](dark?110:200);
  const disabled=[];
  const disabledStyle=async selector=>page.locator(selector).first().evaluate(el=>{const saved=el.disabled;el.disabled=true;const s=getComputedStyle(el);const result={color:s.color,background:s.backgroundColor,border:s.borderColor,opacity:s.opacity,cursor:s.cursor};el.disabled=saved;return result;});
  disabled.push(await disabledStyle('[data-director-action="undo"]'));
  disabled.push(await disabledStyle('[data-action="vn-chars-show-selected"]'));
  await snapshot(page,testInfo,'palette-'+theme+'-characters.png');

  await page.locator('[data-action="vn-chars-import-bulk"]').click();
  const dialog=page.locator('#vn-bulk-import');
  await expect(dialog).toBeVisible();
  await page.mouse.move(1090,840);await page.waitForTimeout(180);
  assertReadable(await paletteAudit(page,'.vn-director-dialog'),theme+' bulk import',dark);
  disabled.push(await disabledStyle('#vn-bulk-import [data-import]'));
  await snapshot(page,testInfo,'palette-'+theme+'-bulk.png');
  await dialog.locator('button[aria-label="Закрыть"]').click();

  await tab(page,'presets');
  const presets=page.locator('#vn-preset-manager');
  await presets.getByLabel('Название',{exact:true}).fill('Evening ensemble');
  await presets.getByRole('button',{name:'Сохранить пресет',exact:true}).click();
  await page.mouse.move(1090,840);await page.waitForTimeout(180);
  assertReadable(await paletteAudit(page),theme+' preset library',dark);
  disabled.push(await disabledStyle('#vn-preset-manager .vn-project-row > button'));
  await snapshot(page,testInfo,'palette-'+theme+'-presets.png');

  await tab(page,'scenario');
  const cues=page.locator('#vn-cue-manager');
  await cues.getByRole('button',{name:'Добавить реплику',exact:true}).click();
  await cues.getByLabel('Текст реплики',{exact:true}).fill('The next scene begins at sunset.');
  await page.locator('#vn-scene-library details > summary').filter({hasText:'Сохранить текущую сцену'}).click();
  await page.mouse.move(1090,840);await page.waitForTimeout(180);
  assertReadable(await paletteAudit(page),theme+' scenario editor',dark);
  expect(disabled,theme+' disabled controls share color, fill, border, opacity and cursor').toEqual(disabled.map(()=>disabled[0]));
  await snapshot(page,testInfo,'palette-'+theme+'-scenario.png');

  for(const name of ['scene','dialogue','layers','interactive','settings','help']) {
    await tab(page,name);await page.mouse.move(1090,840);await page.waitForTimeout(180);
    assertReadable(await paletteAudit(page),theme+' '+name,dark);
  }
});

test('console palette stylesheet leaves initialized 3D controls unchanged',async({page})=>{
  await boot(page);await tab(page,'3d');
  await expect(page.locator('#vn-3d-editor button').first()).toBeVisible();
  const capture=async()=>page.locator('#vn-3d-editor :is(button,input,select,textarea,label)').evaluateAll(elements=>elements.map((el,index)=>{
    const style=getComputedStyle(el);return {element:index+':'+el.tagName+':'+(el.textContent||el.name||el.type).slice(0,60),styles:Object.fromEntries([...style].filter(property=>!property.startsWith('--')).map(property=>[property,style.getPropertyValue(property)]))};
  }));
  for(const theme of ['dark','light']) {
    await page.evaluate(theme=>document.body.classList.toggle('theme-light',theme==='light'),theme);
    await page.locator('link[href="/styles/theme.css"]').evaluate(el=>el.disabled=true);
    await page.waitForTimeout(180);const without=await capture();
    expect(without.length).toBeGreaterThan(10);
    await page.locator('link[href="/styles/theme.css"]').evaluate(el=>el.disabled=false);
    await page.waitForTimeout(180);
    expect(await capture(),theme+' 3D computed control styles').toEqual(without);
  }
});

for(const width of [700,400]) test('responsive '+width+'px English inspector screenshot',async({page},testInfo)=>{
  await page.setViewportSize({width,height:900});await boot(page,{language:'en'});await tab(page,'chars');
  await page.locator('.vn-char-card[data-char-id="aria"]').click();
  await expect(page.getByRole('button',{name:'Import characters',exact:true})).toBeVisible();
  const inspector=page.locator('[data-inspector-for="aria"]');
  await expect(inspector.locator('.vn-ui-category-title').first()).toHaveText('Identity and order');
  const dimensions=await page.evaluate(()=>({viewport:innerWidth,document:document.documentElement.scrollWidth,panel:panel.element.scrollWidth,client:panel.element.clientWidth}));
  expect(dimensions.document).toBeLessThanOrEqual(width+1);
  expect(dimensions.panel).toBeLessThanOrEqual(dimensions.client+1);
  await snapshot(page,testInfo,'workflow-'+width+'.png');
  await inspector.locator('.vn-char-name-inp').scrollIntoViewIfNeeded();
  await expect(inspector.locator('.vn-char-name-inp')).toBeInViewport();
  await snapshot(page,testInfo,'workflow-'+width+'-inspector.png');
});
