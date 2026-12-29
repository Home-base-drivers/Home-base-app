// When a picture was taken, as the phone's own clock ("2026-06-09T23:24"), from the picture file or
// its name. Same rules as pictureTime and nameTime in dist/homebase-shots.js; a test keeps them equal.
const pad=n=>String(n).padStart(2,'0'),text=(y,mo,d,h,m)=>{const s=y+'-'+pad(mo)+'-'+pad(d)+'T'+pad(h)+':'+pad(m),t=new Date(s+':00Z');return+y>2000&&!Number.isNaN(+t)&&t.toISOString().slice(0,16)===s?s:null;};
export function takenInFile(buffer){
 const b=new Uint8Array(buffer),view=new DataView(b.buffer,b.byteOffset,b.byteLength),ascii=(o,n)=>String.fromCharCode(...b.subarray(o,o+n));
 let tiff=-1,end=b.length;
 try{
  if(view.getUint32(0)===0x89504E47){for(let o=8;o+12<=b.length;){const len=view.getUint32(o),type=ascii(o+4,4);if(type==='eXIf'){tiff=o+8;end=Math.min(b.length,tiff+len);break;}if(type==='IEND')break;o+=12+len;}}
  else if(view.getUint16(0)===0xFFD8){for(let o=2;o+4<=b.length&&b[o]===0xFF&&b[o+1]!==0xDA;){const len=view.getUint16(o+2);if(b[o+1]===0xE1&&ascii(o+4,4)==='Exif'){tiff=o+10;end=Math.min(b.length,o+2+len);break;}o+=2+len;}}
  if(tiff<0)return null;
  const little=ascii(tiff,2)==='II',u16=o=>view.getUint16(o,little),u32=o=>view.getUint32(o,little),found={};
  const walk=(ifd,depth)=>{if(!ifd||depth>2)return;const at=tiff+ifd,n=u16(at);for(let i=0;i<n&&at+14+i*12<=end;i++){const e=at+2+i*12,t=u16(e);
   if(t===0x8769)walk(u32(e+8),depth+1);else if((t===0x9003||t===0x0132||t===0x9004)&&u16(e+2)===2&&u32(e+4)>=19)found[t]=ascii(tiff+u32(e+8),19);}};
  walk(u32(tiff+4),0);
  const m=/^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(found[0x9003]||found[0x9004]||found[0x0132]||'');
  return m?text(m[1],m[2],m[3],m[4],m[5]):null;
 }catch{return null;}
}
const MONTHS=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
export function takenInName(name){
 const s=String(name||'');let m=/(20\d{2})[-_.]?([01]\d)[-_.]?([0-3]\d)(?:[-_ .]|\s+at\s+)+([0-2]?\d)[-_.:h]?([0-5]\d)(?:[-_.:]?[0-5]\d)?(?:\s?([AP])M)?/i.exec(s),h;
 if(m){h=+m[4];if(m[6])h=h%12+(/p/i.test(m[6])?12:0);return h<24?text(m[1],+m[2],+m[3],h,+m[5]):null;}
 // "June 09, 2026 at 11:24PM", the way IFTTT names a file after the time it was taken.
 m=/([A-Z][a-z]{2,8})\.? (\d{1,2}),? (20\d{2}) at (\d{1,2})[:_.-]?(\d{2}) ?([AP])M/i.exec(s);
 if(!m)return null;const mo=MONTHS.indexOf(m[1].slice(0,3).toLowerCase())+1;h=+m[4]%12+(/p/i.test(m[6])?12:0);
 return mo?text(m[3],mo,+m[2],h,+m[5]):null;
}
