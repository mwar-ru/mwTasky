'use strict';
const {contextBridge,ipcRenderer}=require('electron');
// Deliberately expose only the one Tasky command interface, not ipcRenderer or Node.
contextBridge.exposeInMainWorld('TaskyDesktop',{
    platform:process.platform,
    taskId:Number(process.argv.find(arg=>arg.startsWith('--mwtasky-task='))?.split('=')[1])||0,
    readOnOpen:process.argv.includes('--mwtasky-read=yes'),
    comments:process.argv.includes('--mwtasky-panel=comments'),
    request:(command,parameters)=>ipcRenderer.invoke('tasky:request',command,parameters),
    onSignal:listener=>{if(typeof listener==='function')ipcRenderer.on('tasky:signal',(_event,kind,value)=>listener(kind,value));}
});
