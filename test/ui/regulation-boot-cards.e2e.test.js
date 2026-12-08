// Render the entry animations with real official data / models and an isolated skin-selection fixture.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdirSync,readFileSync} from 'node:fs';
import puppeteer from 'puppeteer-core';
import {startServer} from '../../server/index.js';

const VERSION='act3autochess@V3_1_1';
const SKIN='char_332_archet@sale#14';
const SKIN_FIXTURE='/assets/spine/op/char_332_archet/front/boot-card-test.skel';
const baseModel=new URL('../../public/assets/spine/op/char_332_archet/front/char_332_archet.skel',import.meta.url);
for(const [engine,executablePath] of [['chrome',process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'],['firefox',process.env.FIREFOX_PATH||'/usr/bin/firefox']])test(`${engine}: entry portrait picks and common doctor scale`,{
  skip:process.env.SP_E2E!=='1'||!existsSync(executablePath)||!existsSync(baseModel),timeout:120000,
},async()=>{
  const srv=await startServer({host:'127.0.0.1',port:0,workers:0,quiet:true,assetIndex:false,announcementsFile:null,clientBuild:false,versions:{enabled:[VERSION],default:VERSION},serverConfigFile:false});
  const out=process.env.SP_E2E_OUT||new URL('../e2e/out/regulation-boot-cards/',import.meta.url).pathname;mkdirSync(out,{recursive:true});
  let browser;
  try{
    browser=await puppeteer.launch({browser:engine,executablePath,headless:true,args:engine==='chrome'?['--no-sandbox','--mute-audio','--no-proxy-server','--use-angle=swiftshader']:['-remote-allow-system-access'],extraPrefsFirefox:{'media.volume_scale':'0.0','dom.ipc.processCount':2,'fission.autostart':false,'network.proxy.type':0,'webgl.force-enabled':true,'gfx.webrender.software':true}});
    const page=await browser.newPage(),errors=[],requests=[],failed=[];
    page.on('response',r=>{if(r.status()>=400)failed.push([r.status(),new URL(r.url()).pathname]);});
    page.on('pageerror',e=>errors.push(e.message));
    await page.setViewport({width:1536,height:960,deviceScaleFactor:2});
    await page.setRequestInterception(true);page.on('request',r=>{
      const url=new URL(r.url()),path=url.pathname;requests.push(path);
      if(path==='/boot-card-test')void r.respond({status:200,contentType:'text/html',body:'<!DOCTYPE html><div id="app"></div>'});
      else if(path===SKIN_FIXTURE)void r.respond({status:200,contentType:'application/octet-stream',body:readFileSync(baseModel)});
      else if(path===SKIN_FIXTURE.replace('.skel','.atlas'))void r.respond({status:200,contentType:'text/plain',body:readFileSync(new URL('char_332_archet.atlas',baseModel))});
      else if(url.hostname==='fonts.googleapis.com')void r.respond({status:200,contentType:'text/css',body:''});
      else void r.continue();
    });
    await page.goto(srv.url+'/boot-card-test');
    for(const css of ['theme','components','screens/game','screens/protocol-boot'])await page.addStyleTag({url:srv.url+'/css/'+css+'.css'});
    const expected=await page.evaluate(async({version,skin,skinFixture})=>{
      const {data}=await import('/js/data.js'),{render,h}=await import('/vendor/preact.module.js');
      const {RegulationBoot,bootCast}=await import('/js/ui/regulationBoot.js'),{ReadyCards}=await import('/js/ui/readyCards.js');
      const {cardContext,cardOperators,rosterOperators,cardStore,CARD_KEY}=await import('/js/ui/seatArt.js');
      const {entryCardAppearance}=await import('/js/ui/entryCardArt.js');
      const {chessPortraitUrl}=await import('/js/ui/assetUrls.js');
      const {settingsStore}=await import('/js/ui/settingsStore.js');
      const {ensurePixi}=await import('/js/render/app/pixi.js');
      await data.loadAll('assets','local','card-roster');
      const names=['config','chess','backups','stages','factions','bosses'];
      const values=Object.fromEntries(await Promise.all(names.map(async n=>[n,await fetch('/data/versions/act3autochess-v3_1_1/'+n+'.json').then(r=>r.json())])));
      data.setContent({id:version,values});
      // The original skin is not in the base resources; use the actual operator's model bytes under a distinct fixture URL
      // so the test proves that ChibiLine passes the selected skin to the loader rather than substituting the base entry.
      data.setView('assets',m=>{const char=m.chars.char_332_archet;return {...m,chars:{...m.chars,char_332_archet:{...char,skins:{...char.skins,[skin]:{portrait:char.portrait,spine:{front:{...char.spine.front,skel:skinFixture}}}}}}};});
      const seats=['char_306_leizi','char_332_archet','char_469_indigo','char_4166_varkis'].map((card,i)=>({playerId:`p_${i}`,seat:i,name:`P${i+1}`,card}));
      seats[1].skins={char_332_archet:skin};
      cardStore.set({[CARD_KEY]:'char_469_indigo'});settingsStore.set({otherSkins:true});
      const ctx={...cardContext(cardOperators(Object.values(values.chess),values.backups),{extra:rosterOperators(data.getRaw('card-roster'))}),m:data.get('assets')};
      const own={myId:'p_2',myCard:'char_469_indigo',players:seats,otherSkins:true};
      const cast=bootCast({players:seats,seats,pub:{},portraits:ctx,own});
      const props={players:seats,seats,myId:'p_2',pub:{stageId:Object.keys(values.stages)[0],bossId:Object.keys(values.bosses)[0],factions:[]}};
      const root=document.querySelector('#app');
      const P=await ensurePixi();const App=P.Application;P.Application=class extends App{constructor(...args){super(...args);globalThis.__bootApp=this;}};
      const portraits=seats.map(s=>{const a=entryCardAppearance(s,ctx,own);return chessPortraitUrl(ctx.m,a.chess,{skin:a.skinId});});
      await Promise.all(portraits.map(src=>{const img=new Image();img.src=src;return img.decode();}));
      render(h(ReadyCards,{...props,matchKey:'intro-test',elapsedMs:0}),root);
      globalThis.__bootRender=()=>render(h(RegulationBoot,props),root);
      return {portraits,cast:cast.doctors.map(d=>[d.charId,d.skinId])};
    },{version:VERSION,skin:SKIN,skinFixture:SKIN_FIXTURE});
    assert.deepEqual(expected.cast,[['char_306_leizi',null],['char_332_archet',SKIN],['char_469_indigo',null],['char_4166_varkis',null]]);
    await page.waitForSelector('.rcards__art');
    assert.deepEqual(await page.$$eval('.rcards__art',els=>els.map(e=>e.getAttribute('src'))),expected.portraits);
    await page.waitForFunction(()=>document.querySelectorAll('.rcards__art').length===4&&[...document.querySelectorAll('.rcards__art')].every(e=>e.complete&&e.naturalWidth>0));
    await page.evaluate(()=>{for(const a of document.getAnimations()){a.pause();a.currentTime=800;}});
    await page.screenshot({path:`${out}/${engine}-ready.png`});
    await page.evaluate(()=>globalThis.__bootRender());
    try{await page.waitForFunction(()=>{
      const app=globalThis.__bootApp;return app?.stage.children.filter(a=>a.visible&&a.x<app.screen.width*.5).length===4;
    },{timeout:25000});}catch(error){console.log({failed,errors,models:await page.evaluate(()=>globalThis.__bootApp?.stage.children.map(a=>({visible:a.visible,x:a.x,scale:a.scale.x}))).catch(()=>null)});throw error;}
    const models=await page.evaluate(()=>{const app=globalThis.__bootApp,actors=app.stage.children.filter(a=>a.visible&&a.x<app.screen.width*.5).sort((a,b)=>a.x-b.x);return actors.map(a=>({scale:a.scale.x,y:a.y,x:a.x}));});
    assert.ok(models.every(m=>m.scale>0&&Math.abs(m.scale-models[0].scale)<1e-9&&m.y===models[0].y),JSON.stringify(models));
    assert.ok(requests.includes(SKIN_FIXTURE),'load the selected skin model');
    assert.ok(requests.some(p=>p.includes('/spine/op/char_306_leizi/front/char_306_leizi.skel')));
    assert.ok(requests.some(p=>p.includes('/spine/op/char_469_indigo/front/char_469_indigo.skel')));
    assert.equal(requests.some(p=>p.includes('/spine/op/char_003_kalts/')),false,'no 凯尔希 fallback');
    await page.evaluate(()=>{for(const a of document.getAnimations()){if(Number.isFinite(a.effect?.getComputedTiming().endTime))a.finish();}});
    await page.screenshot({path:`${out}/${engine}-boot.png`});
    assert.deepEqual(errors,[]);
  }finally{await browser?.close();await srv.close();}
});
