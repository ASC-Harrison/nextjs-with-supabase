"use client";

import { useEffect, useRef, useState } from "react";
import { BrowserMultiFormatReader } from "@zxing/browser";
import { DecodeHintType } from "@zxing/library";

type CameraCaps = MediaTrackCapabilities & {
  focusMode?: string[];
  zoom?: { min: number; max: number; step?: number };
  torch?: boolean;
};
type CameraSettings = MediaTrackSettings & { zoom?: number };
function option(value: Record<string, unknown>): MediaTrackConstraintSet {
  return value as unknown as MediaTrackConstraintSet;
}
function makeReader(harder = false) {
  const hints = new Map<DecodeHintType, unknown>();
  if (harder) hints.set(DecodeHintType.TRY_HARDER, true);
  return new BrowserMultiFormatReader(hints);
}
function readFrame(reader: BrowserMultiFormatReader, canvas: HTMLCanvasElement,
  image: CanvasImageSource, w: number, h: number, crop: number, max: number, rotate = false) {
  const sw=Math.max(1,Math.round(w*crop)), sh=Math.max(1,Math.round(h*crop));
  const scale=Math.min(1,max/Math.max(sw,sh));
  const dw=Math.max(1,Math.round(sw*scale)), dh=Math.max(1,Math.round(sh*scale));
  canvas.width=rotate?dh:dw; canvas.height=rotate?dw:dh;
  const ctx=canvas.getContext("2d",{willReadFrequently:true});
  if(!ctx)return null;
  if(rotate){ctx.translate(dh,0);ctx.rotate(Math.PI/2);}
  ctx.drawImage(image,Math.floor((w-sw)/2),Math.floor((h-sh)/2),sw,sh,0,0,dw,dh);
  try{return reader.decodeFromCanvas(canvas).getText()||null;}catch{return null;}
}

export default function BarcodeScanner({onScan,onClose}:{onScan:(value:string)=>void;onClose:()=>void}) {
  const videoRef=useRef<HTMLVideoElement>(null);
  const streamRef=useRef<MediaStream|null>(null);
  const finished=useRef(false);
  const active=useRef(true);
  const processing=useRef(false);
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
    const video=videoRef.current;
    function again(){if(!cancelled&&!finished.current)timer=setTimeout(tick,240);}
    function tick(){
      if(cancelled||finished.current)return;
      if(processing.current||!video||video.readyState<2||!video.videoWidth){again();return;}
      const w=video.videoWidth,h=video.videoHeight;
      // Alternate a mostly-centered, full-detail scan with the complete camera image.
      // A thorough pass every few frames helps with small DataMatrix and long 1D symbols.
      const pass=count++%4;
      const value=readFrame(pass===3?hard:fast,canvas,video,w,h,pass===1||pass===3?1:.83,2200,pass===3);
      if(value){finish(value);return;}again();
    }
    async function start(){
      setError("");setHint("");setLoading(true);setCaps(null);setTorch(false);setResolution("");
      try{
        if(!video||!navigator.mediaDevices?.getUserMedia)throw new Error("Camera access is unavailable. Open the app in Safari or use Scan photo.");
        const choice:MediaTrackConstraints=cameraId?{deviceId:{exact:cameraId}}:{facingMode:{ideal:"environment"}};
        try{
          stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{...choice,width:{ideal:1920,max:2560},height:{ideal:1080,max:1920},frameRate:{ideal:24,max:30}}});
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
        setLoading(false);tick();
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
    try{await track.applyConstraints({advanced:[option({torch:!torch})]});setTorch(!torch);}catch{setHint("This camera does not allow flashlight control in the browser.");}
  }
  async function scanPhoto(file:File){
    if(processing.current||finished.current)return;
    processing.current=true;setPhotoBusy(true);setHint("");const url=URL.createObjectURL(file);
    try{
      const img=new Image();img.src=url;await img.decode();
      if(!active.current||finished.current)return;
      const canvas=document.createElement("canvas"),reader=makeReader(true);
      const w=img.naturalWidth,h=img.naturalHeight;
      for(const [crop,rotate] of [[1,false],[.82,false],[1,true],[.65,false]] as [number,boolean][]){
        const value=readFrame(reader,canvas,img,w,h,crop,2800,rotate);
        if(value){finish(value);return;}
        await new Promise(r=>setTimeout(r,15));if(!active.current||finished.current)return;
      }
      setHint("No readable code in that photo. Try a sharply focused close-up with the entire barcode and a small white margin visible.");
    }catch{if(active.current)setHint("That photo could not be read. Try another image.");}
    finally{URL.revokeObjectURL(url);processing.current=false;if(active.current&&!finished.current)setPhotoBusy(false);}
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
          {!error&&!loading&&<div aria-hidden="true" className="pointer-events-none absolute inset-[12%] rounded-xl border-2 border-emerald-400/80" />}
          {loading&&<div className="absolute inset-0 grid place-items-center text-sm text-white/85">Starting rear camera…</div>}
        </div>
        <p className="mt-3 text-sm text-white/80">Center one complete code in the guide. Hold still, then move slowly closer or farther until the small print is sharp. Tilt glossy packaging to avoid glare.</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {devices.length>1&&<label className="flex items-center gap-2 text-sm">Camera<select className="rounded-lg bg-neutral-800 p-2 max-w-[200px]" value={cameraId} onChange={e=>setCameraId(e.target.value)}><option value="">Auto (rear preferred)</option>{devices.map((d,i)=><option key={d.deviceId} value={d.deviceId}>{d.label||"Camera "+(i+1)}</option>)}</select></label>}
          {!!caps?.torch&&<button className="rounded-lg bg-white/10 px-3 py-2 text-sm font-semibold" onClick={()=>void toggleTorch()}>{torch?"Light off":"Light on"}</button>}
          {caps?.zoom&&caps.zoom.max>caps.zoom.min&&<label className="flex items-center gap-2 text-sm">Zoom<input type="range" aria-label="Camera zoom" min={caps.zoom.min} max={Math.min(caps.zoom.max,Math.max(4,caps.zoom.min))} step={caps.zoom.step||.1} value={zoom} onChange={e=>void adjustZoom(Number(e.target.value))}/><span>{zoom.toFixed(1)}×</span></label>}
          <label className="cursor-pointer rounded-lg bg-sky-800 px-3 py-2 text-sm font-semibold">{photoBusy?"Reading photo…":"Scan photo"}<input type="file" accept="image/*" disabled={photoBusy} className="sr-only" onChange={e=>{const file=e.target.files?.[0];e.target.value="";if(file)void scanPhoto(file);}}/></label>
          {error&&<button className="rounded-lg bg-white/10 px-3 py-2 text-sm" onClick={()=>setReload(v=>v+1)}>Retry camera</button>}
        </div>
        {error&&<div role="alert" className="mt-3 rounded-xl bg-red-500/10 p-3 text-sm text-red-200">{error} Check camera permission in iPad Settings/Safari, or use Scan photo.</div>}
        {hint&&<p role="status" className="mt-3 text-sm text-amber-200">{hint}</p>}
        <p className="mt-2 text-xs text-white/50">Photos are decoded on this device, not uploaded. Scan clean product packaging only.</p>
      </div>
    </div>
  );
}
