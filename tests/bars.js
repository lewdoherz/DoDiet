// Test-only grocery bar patterns, including quiet zones. No camera or network required.
export function bars(raw) {
  const code = raw.length===12 ? '0'+raw : raw;
  const left=['0001101','0011001','0010011','0111101','0100011','0110001','0101111','0111011','0110111','0001011'];
  const right=left.map(l=>l.replace(/[01]/g,b=>b==='0'?'1':'0'));
  const parity=['LLLLLL','LLGLGG','LLGGLG','LLGGGL','LGLLGG','LGGLLG','LGGGLL','LGLGLG','LGLGGL','LGGLGL'];
  const digits=code.length===8 ? code : code.slice(1);
  const encoding=code.length===8 ? 'LLLL' : parity[code[0]];
  return '0'.repeat(16)+'101'+[...encoding].map((p,i)=>p==='L'?left[digits[i]]:[...right[digits[i]]].reverse().join('')).join('')+
    '01010'+[...digits.slice(encoding.length)].map(d=>right[d]).join('')+'101'+'0'.repeat(16);
}
export function frame(code) {
  const bits=bars(code);
  const width=bits.length*4,height=112;
  const data=new Uint8ClampedArray(width*height*4).fill(255);
  for(let i=0;i<width*height;i++) if(bits[(i%width)>>2]==='1') data.fill(0,i*4,i*4+3);
  return {data,width,height};
}
