'use strict';
// The actual pure daily card renderer with only dummy calendar metadata.
// No route, server, authentication, tracker, external links or requests.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { dailyCardOf } = require('../server/render/daily-card');
const h = require('openvibe-shared/browser-harness');
const { BUILTIN_THEMES } = require('openvibe-shared/builtin-themes');

const fixture = {title:'A day of examples',story:'A harmless daily quest for the display fixture.',finished_today:7,steps:[
    {sentence:'First example step',site:'Example one',href:'#first',event_type:'live.stream.started'},
    {sentence:'Second example step',site:'Example two',href:'#second',event_type:'blog.post.published'},
    {sentence:'Third example step',site:'Example three',href:'#third',event_type:'wiki.page.edited'},
]};
const daily=(date)=>({...fixture,date});
const card=(date,options={})=>String(dailyCardOf(daily(date),new Map(),{tag:'h2',homeViews:true,...options}));
const hasRef=(html,date)=>assert.equal((html.match(new RegExp('data-ov-view="quest:daily:'+date+'"','g'))||[]).length,1,'one ref for the actual displayed date');
const place=html=>assert.equal((html.match(/data-ov-view-count/g)||[]).length,1,'exactly one Shared count place');

(async()=>{
    const doc=card('2026-12-31');
    hasRef(doc,'2026-12-31');place(doc);
    assert.match(doc,/<span class="q-views" data-ov-view-count><\/span>/,'unknown count has an empty place');
    assert.match(doc,/7 people finished today/,'the distinct completion total remains');
    assert.ok(!/data-ov-view-open="quest:daily:/.test(doc),'the daily card is an impression, not the page');
    const member=card('2026-12-30',{signedIn:true});
    hasRef(member,'2026-12-30');place(member);
    assert.ok(!member.includes('quest:daily:2026-12-31'),'the actual displayed date is used, not today at UTC');
    for(const date of ['2027-01-01','2028-02-29'])hasRef(card(date),date);
    for(const date of ['2026-02-29','2026-12-32','2026-02-30','2026-1-01',''])assert.ok(!card(date).includes('data-ov-view'),'invalid day has no ref or place');
    const index=card('2026-12-31',{homeViews:false,path:'/quests'});
    assert.ok(index&&!index.includes('data-ov-view'),'the catalogue path stays unchanged');
    assert.ok(index.includes('Sign in to track it')&&index.includes('7 people finished today'));
    // Source caller checks are not app startup: the actual home alone opts in.
    const pages=fs.readFileSync(path.join(__dirname,'..','server','http','pages.js'),'utf8');
    assert.equal((pages.match(/dailyCardOf\(daily, approvedGlyphs, \{ tag: 'h2', homeViews: true/g)||[]).length,1);
    assert.match(pages,/dailyCardOf\(daily, approvedGlyphs, \{ tag: 'h2', signedIn:/);
    if(!h.findChrome()||process.env.OV_SKIP_BROWSER==='1'){
        if(process.env.OV_REQUIRE_BROWSER==='1')throw Error('daily home views require Chrome');
        console.log('daily-home-view-count: pure renderer assertions pass; Chrome skipped');return;
    }
    const shared=path.dirname(require.resolve('openvibe-shared/package.json')),pub=path.join(__dirname,'..','public');
    const css=fs.readFileSync(path.join(pub,'css','app.css'),'utf8')+'\n'+fs.readFileSync(path.join(shared,'kit.css'),'utf8')+'\n'+fs.readFileSync(path.join(shared,'ov-views.css'),'utf8');
    const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'daily-home-count-'));
    const browser=await h.launch({tmpDir:tmp,args:['--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND']});
    try{
        for(const width of [390,1280])for(const theme of ['paper','vibe']){
            const ctx=await browser.newContext(),page=await h.openPage(browser,ctx,{width,height:900});
            try{
                const t=BUILTIN_THEMES.find(t=>t.id===theme),vars=Object.entries(t.variables).map(([k,v])=>k+':'+v).join(';');
                const html='<!doctype html><html data-ov-motion="off" data-theme-mode="'+t.mode+'" style="'+vars+'"><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\';style-src \'unsafe-inline\'"><style>'+css+'</style></head><body><main class="page">'+doc+'</main></body></html>';
                await page.goto('data:text/html;base64,'+Buffer.from(html).toString('base64'));
                const empty=await page.evaluate('getComputedStyle(document.querySelector(".q-daily [data-ov-view-count]")).display');
                assert.equal(empty,'none','unknown count is not displayed');
                // Exercise the Shared printed count shape without loading the view client.
                const scene=await page.evaluate(`(()=>{const card=document.querySelector('.q-daily'),c=card.querySelector('[data-ov-view-count]');c.classList.add('ov-view-count');c.innerHTML='<svg class="ov-view-eye" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/></svg><span class="ov-view-num">1,234,567</span>';const a=card.getBoundingClientRect(),r=c.getBoundingClientRect();return {ref:card.dataset.ovView,text:c.textContent,shown:getComputedStyle(c).display!=='none',inside:r.width>0&&r.left>=a.left&&r.right<=a.right&&r.bottom<=a.bottom,overflow:a.right>innerWidth,links:[...card.querySelectorAll('a')].map(n=>({w:n.getBoundingClientRect().width,h:n.getBoundingClientRect().height}))}})()`);
                assert.equal(scene.ref,'quest:daily:2026-12-31');assert.equal(scene.text,'1,234,567');
                assert.ok(scene.shown&&scene.inside&&!scene.overflow&&scene.links.every(r=>r.w>=44&&r.h>=44),JSON.stringify(scene));
                await page.evaluate('document.querySelector(".q-daily a").focus()');
                for(const type of ['keyDown','keyUp'])await page.send('Input.dispatchKeyEvent',{type,key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
                assert.equal(await page.evaluate('document.activeElement===document.querySelectorAll(".q-daily a")[1]'),true);
                await page.evaluate('document.querySelector(".q-daily").addEventListener("click",e=>{if(e.target.closest("a")){e.preventDefault();window.tapped=true}})');
                if(width===390){await page.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});const p=await page.evaluate('(()=>{const a=document.querySelector(".q-daily a");a.scrollIntoView({block:"center",behavior:"instant"});const r=a.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()');await page.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[p]});await page.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await h.eventually(async()=>assert.ok(await page.evaluate('window.tapped')));}
                console.log(width,theme,JSON.stringify(scene));
            }finally{await page.close();await ctx.dispose();}
        }
    }finally{await browser.close();fs.rmSync(tmp,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1});
