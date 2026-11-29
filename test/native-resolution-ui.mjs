import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import sharp from 'sharp';
import {browserExecutable} from '../backend/platform-browser.mjs';
import {deskFixture} from './helpers/desk-fixture.mjs';
const f=await deskFixture(),browser=await chromium.launch({executablePath:await browserExecutable(),headless:true});
try{
 const page=await browser.newPage({viewport:{width:1280,height:900}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 const width=2200,height=1600,pixels=Buffer.alloc(width*height*3);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){const i=(y*width+x)*3;pixels[i]=x%2?255:0;pixels[i+1]=y%2?255:0;pixels[i+2]=100;}
 await page.addInitScript(()=>{window.detailDraws=[];const draw=CanvasRenderingContext2D.prototype.drawImage;CanvasRenderingContext2D.prototype.drawImage=function(src,...args){if(this.canvas.id==='stage')window.detailDraws.push(src.naturalWidth||src.width);return draw.call(this,src,...args);};});
 const buffer=await sharp(pixels,{raw:{width,height,channels:3}}).png().toBuffer();
 await page.goto(f.origin+'/workbench/');await page.locator('#file').setInputFiles({name:'detail.png',mimeType:'image/png',buffer});
 await page.waitForFunction(()=>!document.querySelector('#export').disabled);await page.locator('#nativeZoom').click();
 const compare=await page.evaluate(async()=>{
  const canvas=document.querySelector('#stage');return {w:canvas.width,h:canvas.height,zoom:document.querySelector('#zoomLabel').value};
 });assert.ok(parseFloat(compare.zoom)>1);assert.equal(await page.evaluate(()=>window.detailDraws.at(-1)),width);
 await page.locator('#original').click();
 assert.equal(await page.locator('#viewMode').textContent(),'原图');
 await page.locator('#original').click();
 await page.locator('[data-section=color]').click();await page.evaluate(()=>window.detailDraws=[]);await page.locator('#exposure').evaluate(e=>{e.value='.25';e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));});
 await page.waitForFunction(()=>window.detailDraws.at(-1)===2200);assert.deepEqual(errors,[]);
 await page.setViewportSize({width:320,height:740});await page.locator('#nativeZoom').click();
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 console.log('Native-resolution large-image editing, original toggle and 320px layout passed');
}finally{await browser.close();await f.close();}
