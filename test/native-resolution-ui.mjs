import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright-core';
import sharp from 'sharp';
import {render as renderGrade} from '../frontend/engine.js';
import {browserExecutable} from '../backend/platform-browser.mjs';
import {deskFixture} from './helpers/desk-fixture.mjs';
const f=await deskFixture(),browser=await chromium.launch({executablePath:await browserExecutable(),headless:true});
try{
 const page=await browser.newPage({viewport:{width:1280,height:900},acceptDownloads:true}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 const width=2200,height=1600,pixels=Buffer.alloc(width*height*3);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){const i=(y*width+x)*3;pixels[i]=x%2?255:0;pixels[i+1]=y%2?255:0;pixels[i+2]=100;}
 await page.addInitScript(()=>{window.detailDraws=[];window.exportEncodes=[];const draw=CanvasRenderingContext2D.prototype.drawImage;CanvasRenderingContext2D.prototype.drawImage=function(src,...args){if(this.canvas.id==='stage')window.detailDraws.push(src.naturalWidth||src.width);return draw.call(this,src,...args);};const encode=HTMLCanvasElement.prototype.toBlob;HTMLCanvasElement.prototype.toBlob=function(callback,type,quality){window.exportEncodes.push({width:this.width,height:this.height,type,quality:Number.isFinite(quality)?quality:null});return encode.call(this,callback,type,quality);};});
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
 const out=path.resolve('.impeccable/review/export-quality');await fs.mkdir(out,{recursive:true});
 async function exportImage(mime,quality){
  await page.locator('#export').click();await page.waitForFunction(()=>!document.querySelector('#doExport').disabled);
  assert.match(await page.locator('#exportDimensions').textContent(),/2200×1600/);
  assert.equal(await page.locator('#exportFormat').inputValue(),'image/png');assert.equal(await page.locator('#exportQuality').isVisible(),false);
  assert.match(await page.locator('#exportEncodingNote').textContent(),/PNG 无损/);
  await page.locator('#exportFormat').selectOption(mime);
  if(mime==='image/jpeg'){
   assert.equal(await page.locator('#exportQuality').inputValue(),'100');assert.equal(await page.locator('#exportQuality').isVisible(),true);
   assert.match(await page.locator('#exportEncodingNote').textContent(),/100 仍为有损/);
   await page.locator('#exportQuality').selectOption(String(quality));
  }
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.screenshot({path:path.join(out,(mime==='image/png'?'png':('jpeg-'+quality))+'-320.png')});
  const pending=page.waitForEvent('download');await page.locator('#doExport').click();const download=await pending;
  const bytes=await fs.readFile(await download.path()),m=await sharp(bytes).metadata();
  assert.equal(m.width,width);assert.equal(m.height,height);assert.equal(m.format,mime==='image/jpeg'?'jpeg':'png');
  assert.match(await page.locator('#toast').textContent(),new RegExp('2200×1600 '+(m.format==='png'?'PNG':'JPEG')+' · \\d+\\.\\d{2} MB'));
  const encode=await page.evaluate(({mime,width,height})=>window.exportEncodes.findLast(e=>e.type===mime&&e.width===width&&e.height===height),{mime,width,height});
  assert.equal(encode.quality,mime==='image/jpeg'?quality/100:null);
  return {bytes,metadata:m};
 }
 const lossless=await exportImage('image/png');
 const source=await sharp(buffer).ensureAlpha().raw().toBuffer(),expected=renderGrade(new Uint8ClampedArray(source),width,height,{exposure:.25});
 const actual=await sharp(lossless.bytes).ensureAlpha().raw().toBuffer();assert.equal(Buffer.compare(actual,Buffer.from(expected)),0,'PNG must preserve the full-resolution rendered pixels');
 const highest=await exportImage('image/jpeg',100),smaller=await exportImage('image/jpeg',90);
 assert.ok(highest.bytes.length>smaller.bytes.length,'The detailed fixture should encode larger at JPEG 100 than 90');
 assert.equal(f.bridge.images.length,0);assert.equal(f.bridge.reads.length,0);assert.deepEqual(errors,[]);
 console.log(JSON.stringify({pass:true,nativeResolution:true,display320:true,dimensions:[width,height],pngPixelsExact:true,jpegQuality100:true,jpegQuality90:true,pngBytes:lossless.bytes.length,jpeg100Bytes:highest.bytes.length,jpeg90Bytes:smaller.bytes.length,jpeg100Chroma:highest.metadata.chromaSubsampling,jpeg90Chroma:smaller.metadata.chromaSubsampling,realAiCalls:0}));
}finally{await browser.close();await f.close();}
