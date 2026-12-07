'use strict';
// Rasterized in-process from the project checkmark, no external artwork or fonts.
const zlib=require('node:zlib');
function crc32(bytes){let n=0xffffffff;for(const byte of bytes){n^=byte;for(let b=0;b<8;b++)n=(n>>>1)^((n&1)?0xedb88320:0);}return (n^0xffffffff)>>>0;}
function chunk(tag,data){const header=Buffer.alloc(8);header.writeUInt32BE(data.length);header.write(tag,4,'ascii');const crc=Buffer.alloc(4);crc.writeUInt32BE(crc32(Buffer.concat([header.subarray(4),data])));return Buffer.concat([header,data,crc]);}
function iconPng(size=256){const raw=Buffer.alloc((size*4+1)*size);const dist=(x,y,x1,y1,x2,y2)=>{const a=x2-x1,b=y2-y1,t=Math.max(0,Math.min(1,((x-x1)*a+(y-y1)*b)/(a*a+b*b)));return Math.hypot(x-x1-t*a,y-y1-t*b);};for(let y=0;y<size;y++)for(let x=0;x<size;x++){const u=(x+.5)/size,v=(y+.5)/size,i=y*(size*4+1)+1+x*4;const a=Math.max(0,Math.abs(u-.5)-.36),b=Math.max(0,Math.abs(v-.5)-.36);if(Math.hypot(a,b)>.125)continue;const mark=Math.min(dist(u,v,.24,.51,.43,.70),dist(u,v,.43,.70,.77,.30))<.055;raw[i]=mark?255:76;raw[i+1]=mark?255:133;raw[i+2]=mark?255:245;raw[i+3]=255;}const header=Buffer.alloc(13);header.writeUInt32BE(size,0);header.writeUInt32BE(size,4);header[8]=8;header[9]=6;return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),chunk('IDAT',zlib.deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);}
if(require.main===module){const fs=require('node:fs');fs.mkdirSync('desktop/generated',{recursive:true});fs.writeFileSync('desktop/generated/icon.png',iconPng());}
module.exports={iconPng};
