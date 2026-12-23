import { barcode } from './shared.js';

// Each opening owns one stream. A late permission grant must never revive a closed view.
export function scanCamera(video, report, found) {
  let stream, closed=false, timer, native, software, previous='', frames=0;
  const canvas=document.createElement('canvas');
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  const stop=()=>{
    closed=true;
    clearTimeout(timer);
    stream?.getTracks().forEach(t=>t.stop());
    video.srcObject=null;
    document.removeEventListener('visibilitychange',hidden);
    window.removeEventListener('pagehide',stop);
  };
  function finish(message) {
    if (closed) return;
    stop();
    report(message,true);
  }
  function hidden() {
    if(document.hidden) finish('Camera paused. Restart it or enter the digits.');
  }
  async function frame() {
    if(closed) return;
    if(++frames>260) return finish('No barcode detected. Try brighter light or type the digits.');
    let hit;
    if(native) {
      try { [hit]=await native.detect(video); } catch { native=null; }
    }
    if(closed) return;
    if(!hit && (!native || frames%4===0)) {
      try {
        software ??= (await import('./zxing.js')).decode;
        if(closed) return;
        const w=video.videoWidth, h=video.videoHeight;
        const crop=Math.min(h,Math.round(w*0.5));
        if(w && crop) {
          canvas.width=Math.min(w,1280);
          canvas.height=Math.max(1,Math.round(canvas.width*crop/w));
          ctx.drawImage(video,0,(h-crop)/2,w,crop,0,0,canvas.width,canvas.height);
          hit=software(ctx.getImageData(0,0,canvas.width,canvas.height));
        }
      } catch {
        if(!native) return finish('Scanner unavailable. Enter the barcode below.');
      }
    }
    if(closed) return;
    const code=barcode(hit?.rawValue,hit?.format);
    if(code && previous===code) {
      stop();
      found(code);
      return;
    }
    if(code) previous=code;
    timer=setTimeout(frame,160);
  }
  async function begin() {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia)
      return finish('Camera unavailable in this browser. Enter the barcode below.');
    try {
      stream=await navigator.mediaDevices.getUserMedia({
        video:{facingMode:{ideal:'environment'},width:{ideal:1920},height:{ideal:1080}},audio:false
      });
      if(closed) return stop();
      if(document.hidden) return finish('Camera paused. Restart it or enter the digits.');
      video.srcObject=stream;
      stream.getVideoTracks()[0]?.addEventListener('ended',()=>finish('Camera stopped. Enter the code or restart.'));
      await video.play();
      if(closed) return;
      report('Center the bars in the frame and hold still.');
      if('BarcodeDetector' in window) {
        try {
          const supported=await BarcodeDetector.getSupportedFormats();
          const formats=['ean_13','ean_8','upc_a','upc_e'].filter(f=>supported.includes(f));
          if(formats.length) native=new BarcodeDetector({formats});
        } catch { /* Use the local decoder. */ }
      }
      frame();
    } catch(e) {
      finish(e.name==='NotAllowedError' ? 'Camera access was denied. Type the digits below.' :
        'Can’t open the camera. Enter the barcode or try again.');
    }
  }
  document.addEventListener('visibilitychange',hidden);
  window.addEventListener('pagehide',stop);
  begin();
  return stop;
}
