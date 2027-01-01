"use client";

import { useEffect, useRef, useState } from "react";
import { BrowserMultiFormatReader } from "@zxing/browser";
import { DecodeHintType } from "@zxing/library";

type CameraCaps = MediaTrackCapabilities & {
  focusMode?: string[];
  zoom?: { min: number; max: number; step?: number };
  torch?: boolean;
};
type CameraSettings = MediaTrackSettings & { zoom?: number; torch?: boolean };
type Detection = { rawValue: string };
type NativeReader = { detect(source: HTMLCanvasElement): Promise<Detection[]> };
type NativeConstructor = { new(options: { formats: string[] }): NativeReader; getSupportedFormats(): Promise<string[]> };
async function nativeReader(): Promise<NativeReader|null> {
  // Safari and other browsers may not expose the native detector. ZXing always remains available.
  const C=(globalThis as unknown as {BarcodeDetector?:NativeConstructor}).BarcodeDetector;
  if(!C)return null;
  try {
    const supported=await C.getSupportedFormats();
    const formats=["data_matrix","qr_code","code_128","code_39","ean_13","ean_8","upc_a","upc_e","itf","pdf417","aztec"].filter(f=>supported.includes(f));
    return formats.length?new C({formats}):null;
  }catch{return null;}
}
async function nativeDecode(reader:NativeReader|null,canvas:HTMLCanvasElement){
  if(!reader)return null;
  try{
    const hits=await reader.detect(canvas);
    const values=[...new Set(hits.map(h=>h.rawValue).filter(Boolean))];
    return values.length===1?values[0]:null;
  }catch{return null;}
}
type Pass={crop:number;max:number;rotate?:boolean;filter?:string;upscale?:boolean};
function option(value: Record<string, unknown>): MediaTrackConstraintSet {
  return value as unknown as MediaTrackConstraintSet;
}
function makeReader(harder = false) {
  const hints = new Map<DecodeHintType, unknown>();
  if (harder) hints.set(DecodeHintType.TRY_HARDER, true);
  return new BrowserMultiFormatReader(hints);
}
function drawFrame(canvas: HTMLCanvasElement,image: CanvasImageSource,w:number,h:number,p:Pass){
  const sw=Math.max(1,Math.round(w*p.crop)),sh=Math.max(1,Math.round(h*p.crop));
  const scale=Math.min(p.upscale?2:1,p.max/Math.max(sw,sh));
  const dw=Math.max(1,Math.round(sw*scale)),dh=Math.max(1,Math.round(sh*scale));
  canvas.width=p.rotate?dh:dw;canvas.height=p.rotate?dw:dh;
  const ctx=canvas.getContext("2d",{willReadFrequently:true});
  if(!ctx)return false;
  if(p.rotate){ctx.translate(dh,0);ctx.rotate(Math.PI/2);}
  if(p.filter&&"filter" in ctx)ctx.filter=p.filter;
  ctx.imageSmoothingEnabled=!p.upscale;
  ctx.drawImage(image,Math.floor((w-sw)/2),Math.floor((h-sh)/2),sw,sh,0,0,dw,dh);
  return true;
}
function readCanvas(reader:BrowserMultiFormatReader,canvas:HTMLCanvasElement){
  try{return reader.decodeFromCanvas(canvas).getText()||null;}catch{return null;}
}
const LIVE_PASSES:Pass[]=[
  {crop:.78,max:2400},
  {crop:1,max:2400},
  {crop:.55,max:2200,upscale:true},
  {crop:1,max:2200,rotate:true},
  {crop:.78,max:2200,filter:"grayscale(1) contrast(1.55)"},
  {crop:.55,max:2200,filter:"grayscale(1) contrast(1.4) invert(1)",upscale:true},
];
const STILL_PASSES:Pass[]=[
  {crop:1,max:3000},{crop:.8,max:3400},{crop:.55,max:3000,upscale:true},
  {crop:1,max:3000,rotate:true},{crop:.72,max:2800,filter:"grayscale(1) contrast(1.6)"},
  {crop:.55,max:2800,rotate:true,upscale:true},{crop:1,max:2800,filter:"grayscale(1) invert(1)"},
  {crop:.68,max:2800,filter:"grayscale(1) contrast(1.6) invert(1)",upscale:true},
];

export default function BarcodeScanner({onScan,onClose}:{onScan:(value:string)=>void;onClose:()=>void}) {
  const videoRef=useRef<HTMLVideoElement>(null);
  const streamRef=useRef<MediaStream|null>(null);
  const finished=useRef(false);
  const active=useRef(true);
  const processing=useRef(false);
  const stillVersion=useRef(0);
  const scanRef=useRef(onScan), closeRef=useRef(onClose);
  const [error,setError]=useState(""),[hint,setHint]=useState(""),[devices,setDevices]=useState<MediaDeviceInfo[]>([]);
  const [cameraId,setCameraId]=useState(""),[reload,setReload]=useState(0),[loading,setLoading]=useState(true);
  const [caps,setCaps]=useState<CameraCaps|null>(null),[zoom,setZoom]=useState(1),[torch,setTorch]=useState(false);
  const [resolution,setResolution]=useState(""),[photoBusy,setPhotoBusy]=useState(false);
  useEffect(()=>{scanRef.current=onScan;closeRef.current=onClose;},[onScan,onClose]);
  useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
  function stopStream(){streamRef.current?.getTracks().forEach(t=>t.stop());streamRef.current=null;}
  function finish(value:string){
    if(finished.current||!active.current)return;
    finished.current=true;stopStream();scanRef.current(value);closeRef.current();
  }
  useEffect(()=>{
    let cancelled=false;let timer:ReturnType<typeof setTimeout>|undefined;let stream:MediaStream|null=null;
    let count=0;const fast=makeReader(),hard=makeReader(true);const canvas=document.createElement("canvas");
    let detector:NativeReader|null=null;void nativeReader().then(d=>{if(!cancelled)detector=d;});
    const video=videoRef.current;
    function again(){if(!cancelled&&!finished.current)timer=setTimeout(()=>void tick(),160);}
    async function tick(){
      if(cancelled||finished.current)return;
      if(processing.current||!video||video.readyState<2||!video.videoWidth){again();return;}
      const w=video.videoWidth,h=video.videoHeight,pass=count++%LIVE_PASSES.length,version=stillVersion.current;
      let value:string|null=null;
      try{
        if(drawFrame(canvas,video,w,h,LIVE_PASSES[pass])){
          value=readCanvas(pass>=2?hard:fast,canvas);
          // Native decoding is supplementary, never required. It only sees the centered unmodified frame.
          if(!value&&pass===0)value=await nativeDecode(detector,canvas);
        }
      }catch{}
      if(cancelled||finished.current)return;
      if(!processing.current&&version===stillVersion.current&&value){finish(value);return;}
      if(count===LIVE_PASSES.length*3)setHint("Still looking? Move the label back until the print is sharp, then try Capture close-up.");
      again();
    }
    async function start(){
      setError("");setHint("");setLoading(true);setCaps(null);setTorch(false);setResolution("");
      try{
        if(!video||!navigator.mediaDevices?.getUserMedia)throw new Error("Camera access is unavailable. Open the app in Safari or use Scan photo.");
        const choice:MediaTrackConstraints=cameraId?{deviceId:{exact:cameraId}}:{facingMode:{ideal:"environment"}};
        try{
          stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{...choice,width:{ideal:3840},height:{ideal:2160},frameRate:{ideal:24,max:30}}});
        }catch(e){
          if(!(e instanceof DOMException)||!["OverconstrainedError","NotReadableError"].includes(e.name))throw e;
          stream=await navigator.mediaDevices.getUserMedia({audio:false,video:choice});
        }
        if(cancelled||finished.current){stream.getTracks().forEach(t=>t.stop());return;}
        streamRef.current=stream;video.srcObject=stream;await video.play();
        if(cancelled||finished.current){stream.getTracks().forEach(t=>t.stop());return;}
        const track=stream.getVideoTracks()[0];
        const available=(track.getCapabilities?.()||{}) as CameraCaps;
        if(available.focusMode?.includes("continuous")){
          try{await track.applyConstraints({advanced:[option({focusMode:"continuous"})]});}catch{}
        }
        if(cancelled||finished.current)return;
        setCaps(available);const settings=track.getSettings() as CameraSettings;
        setZoom(settings.zoom??available.zoom?.min??1);
        setResolution((settings.width||video.videoWidth)+" × "+(settings.height||video.videoHeight));
        try{const list=await navigator.mediaDevices.enumerateDevices();if(!cancelled)setDevices(list.filter(d=>d.kind==="videoinput"));}catch{}
        if(cancelled||finished.current)return;
        setLoading(false);void tick();
      }catch(e){
        if(cancelled||finished.current)return;
        stream?.getTracks().forEach(t=>t.stop());if(streamRef.current===stream)streamRef.current=null;
        setError(e instanceof Error?e.message:"Camera could not start.");setLoading(false);
      }
    }
    void start();
    return()=>{cancelled=true;if(timer)clearTimeout(timer);stream?.getTracks().forEach(t=>t.stop());if(streamRef.current===stream)streamRef.current=null;if(video?.srcObject===stream)video.srcObject=null;};
  },[cameraId,reload]);

  async function adjustZoom(value:number){
    const track=streamRef.current?.getVideoTracks()[0];if(!track)return;
    try{await track.applyConstraints({advanced:[option({zoom:value})]});setZoom((track.getSettings() as CameraSettings).zoom??value);}catch{setHint("Zoom is unavailable on this camera. Try moving the label farther away and using a photo.");}
  }
  async function toggleTorch(){
    const track=streamRef.current?.getVideoTracks()[0];if(!track)return;
    try{await track.applyConstraints({advanced:[option({torch:!torch})]});setTorch((track.getSettings() as CameraSettings).torch??!torch);}catch{setHint("This camera does not allow flashlight control in the browser.");}
  }
  async function decodeStill(image:CanvasImageSource,w:number,h:number){
    const canvas=document.createElement("canvas"),reader=makeReader(true);
    const detector=await nativeReader();
    for(const [i,pass] of STILL_PASSES.entries()){
      if(!active.current||finished.current)return;
      if(drawFrame(canvas,image,w,h,pass)){
        const value=readCanvas(reader,canvas)??(i<2?await nativeDecode(detector,canvas):null);
        if(value){finish(value);return;}
      }
      await new Promise(r=>setTimeout(r,25));
    }
    if(active.current&&!finished.current)setHint("No readable code found. Try moving back until the small print is sharp, avoid glare, and keep the whole code and white border visible.");
  }
  async function captureCloseup(){
    const video=videoRef.current;
    if(processing.current||finished.current||!video||video.readyState<2||!video.videoWidth)return;
    processing.current=true;stillVersion.current++;setPhotoBusy(true);setHint("Checking captured frame for small barcodes…");
    try{
      const still=document.createElement("canvas");still.width=video.videoWidth;still.height=video.videoHeight;
      const ctx=still.getContext("2d");if(!ctx)throw new Error("Frame unavailable");
      ctx.drawImage(video,0,0);
      await decodeStill(still,still.width,still.height);
    }catch{if(active.current)setHint("Could not read the captured frame. Try again or choose Scan photo.");}
    finally{processing.current=false;if(active.current&&!finished.current)setPhotoBusy(false);}
  }
  async function scanPhoto(file:File){
    if(processing.current||finished.current)return;
    processing.current=true;stillVersion.current++;setPhotoBusy(true);setHint("Checking photo for small barcodes…");const url=URL.createObjectURL(file);
    try{
      const img=new Image();img.src=url;await img.decode();
      if(!active.current||finished.current)return;
      await decodeStill(img,img.naturalWidth,img.naturalHeight);
    }catch{if(active.current)setHint("That photo could not be read. Try another image.");}
    finally{URL.revokeObjectURL(url);processing.current=false;if(active.current&&!finished.current)setPhotoBusy(false);}
  }
  async function refocus(){
    const track=streamRef.current?.getVideoTracks()[0];
    if(!track)return;
    try{
      if(caps?.focusMode?.includes("single-shot")){
        await track.applyConstraints({advanced:[option({focusMode:"single-shot"})]});
        await new Promise(r=>setTimeout(r,750));
      }
      if(track!==streamRef.current?.getVideoTracks()[0])return;
      if(caps?.focusMode?.includes("continuous"))await track.applyConstraints({advanced:[option({focusMode:"continuous"})]});
      if(active.current&&!finished.current)setHint("Hold the label steady while the camera focuses.");
    }catch{if(active.current)setHint("The browser cannot control focus on this camera. Move the label back until sharp.");}
  }
  function close(){finished.current=true;stopStream();closeRef.current();}
  return (
    <div role="dialog" aria-modal="true" aria-label="Scan supply barcode" className="fixed inset-0 z-50 flex items-center justify-center bg-black/95 p-3">
      <div className="w-full max-w-3xl max-h-[96dvh] overflow-y-auto rounded-2xl bg-neutral-900 p-4 text-white ring-1 ring-white/10">
        <div className="flex items-center justify-between gap-2">
          <div><div className="text-lg font-bold">Scan product barcode</div><div className="text-xs text-white/60">QR · DataMatrix · Linear barcode {resolution&&" · "+resolution}</div></div>
          <button className="rounded-xl bg-white/10 px-4 py-2 font-semibold" onClick={close}>Close</button>
        </div>
        <div className="relative mt-3 overflow-hidden rounded-xl bg-black" style={{height:"clamp(200px,50dvh,440px)"}}>
          <video ref={videoRef} autoPlay playsInline muted className="h-full w-full object-contain" />
          {!error&&!loading&&<div aria-hidden="true" className="pointer-events-none absolute inset-[12%] rounded-xl border-2 border-emerald-400/80"><div className="absolute inset-[18%] rounded-lg border border-white/50 border-dashed" /></div>}
          {photoBusy&&<div role="status" className="absolute inset-x-0 bottom-0 bg-black/80 p-3 text-center text-sm">Reading close-up…</div>}
          {loading&&<div className="absolute inset-0 grid place-items-center text-sm text-white/85">Starting rear camera…</div>}
        </div>
        <p className="mt-3 text-sm text-white/80">Center one complete code, including its white border. For tiny square medical codes, move back until the label is sharp rather than pressing the camera close. Tilt glossy packaging to avoid glare.</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {devices.length>1&&<label className="flex items-center gap-2 text-sm">Camera<select className="rounded-lg bg-neutral-800 p-2 max-w-[200px]" value={cameraId} onChange={e=>setCameraId(e.target.value)}><option value="">Auto (rear preferred)</option>{devices.map((d,i)=><option key={d.deviceId} value={d.deviceId}>{d.label||"Camera "+(i+1)}</option>)}</select></label>}
          {!error&&!loading&&<button type="button" disabled={photoBusy} className="rounded-lg bg-emerald-700 px-3 py-2 text-sm font-semibold disabled:opacity-50" onClick={()=>void captureCloseup()}>Capture close-up</button>}
          {!!caps?.focusMode?.some(m=>m==="single-shot"||m==="continuous")&&<button type="button" className="rounded-lg bg-white/10 px-3 py-2 text-sm font-semibold" onClick={()=>void refocus()}>Refocus</button>}
          {!!caps?.torch&&<button className="rounded-lg bg-white/10 px-3 py-2 text-sm font-semibold" onClick={()=>void toggleTorch()}>{torch?"Light off":"Light on"}</button>}
          {caps?.zoom&&caps.zoom.max>caps.zoom.min&&<label className="flex items-center gap-2 text-sm">Zoom<input type="range" aria-label="Camera zoom" min={caps.zoom.min} max={caps.zoom.max} step={caps.zoom.step||.1} value={zoom} onChange={e=>void adjustZoom(Number(e.target.value))}/><span>{zoom.toFixed(1)}×</span></label>}
          <label className="cursor-pointer rounded-lg bg-sky-800 px-3 py-2 text-sm font-semibold">{photoBusy?"Reading photo…":"Scan photo"}<input type="file" accept="image/*" disabled={photoBusy} className="sr-only" onChange={e=>{const file=e.target.files?.[0];e.target.value="";if(file)void scanPhoto(file);}}/></label>
          {error&&<button className="rounded-lg bg-white/10 px-3 py-2 text-sm" onClick={()=>setReload(v=>v+1)}>Retry camera</button>}
        </div>
        {error&&<div role="alert" className="mt-3 rounded-xl bg-red-500/10 p-3 text-sm text-red-200">{error} Check camera permission in iPad Settings/Safari, or use Scan photo.</div>}
        {hint&&<p role="status" className="mt-3 text-sm text-amber-200">{hint}</p>}
        <p className="mt-2 text-xs text-white/50">Live scans and photos are decoded on this device, not uploaded. Inventory changes still require confirmation in the app. Scan clean product packaging only.</p>
      </div>
    </div>
  );
}
