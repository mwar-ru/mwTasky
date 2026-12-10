'use strict';
const fs=require('node:fs');const path=require('node:path');const crypto=require('node:crypto');
const platform=process.argv[2];const names={macos:['mwTasky-macOS-universal.dmg'],windows:['mwTasky-Windows-x64.exe'],linux:['mwTasky-Linux-x64.AppImage','mwTasky-Linux-amd64.deb']}[platform];
if(!names)throw Error('Unknown platform');
const output='desktop-release';fs.mkdirSync(output,{recursive:true});
const sums=[];for(const name of names){const src=path.join('desktop-dist',name);if(!fs.statSync(src).isFile()||fs.statSync(src).size<1024*1024)throw Error('Invalid desktop artifact: '+name);fs.copyFileSync(src,path.join(output,name));sums.push(crypto.createHash('sha256').update(fs.readFileSync(src)).digest('hex')+'  '+name);}
fs.writeFileSync(path.join(output,`SHA256SUMS-${platform}.txt`),sums.join('\n')+'\n');
