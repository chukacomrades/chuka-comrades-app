// Chuka City 001 multiplayer server. Needs only Node.js. Run: node server.js
const http=require('http'),fs=require('fs'),path=require('path'),os=require('os');
const PORT=process.env.PORT||3000,players=new Map(),chat=[];let seq=0;
const files={'/':['index.html','text/html; charset=utf-8'],'/three.min.js':['three.min.js','text/javascript']};
const num=(v,max)=>Number.isFinite(v)?Math.max(-max,Math.min(max,v)):0;
const str=(v,n)=>typeof v=='string'?v.slice(0,n):'';
const car=c=>c&&typeof c=='object'?{x:num(c.x,9999),y:num(c.y,9999),a:num(c.a,1e6),v:num(c.v,999),col:str(c.col,7),type:str(c.type,8)}:null;
function sync(d){
 const now=Date.now(),id=str(d.id,20);if(!id)return null;
 for(const [k,p] of players)if(now-p.seen>5000){players.delete(k);say('',p.name+' left')}
 const old=players.get(id);if(!old&&players.size>=24)return null;
 const p={id,seen:now,name:str(d.name,14)||'Player',slot:num(d.slot,3)|0,x:num(d.x,9999),y:num(d.y,9999),a:num(d.a,1e6),car:car(d.car),park:car(d.park),ride:str(d.ride,20),inside:str(d.inside,30),horn:num(d.horn,1e9),boat:d.boat?1:0};
 players.set(id,p);if(!old)say('',p.name+' joined');
 const text=str(d.say,160).trim();if(text)say(p.name,text,id);
 return{players:[...players.values()].filter(o=>o.id!==id),chat:chat.filter(m=>m.n>num(d.since,1e12)),count:players.size}}
function say(who,text,id){chat.push({n:++seq,who,text,id});if(chat.length>40)chat.shift()}
// Dating zone (18+). Keyed by a secret token only its owner knows. Numbers are passed on once, never saved or logged.
const daters=new Map(),blocks=new Map();
function date(d){
 const now=Date.now(),t=str(d.token,40);if(t.length<16)return null;
 for(const [k,p] of daters)if(now-p.seen>15000)daters.delete(k);
 if(d.op=='leave'){daters.delete(t);return{}}
 let me=daters.get(t);
 if(!me){if(d.adult!==true||daters.size>=50)return null;me={pid:'d'+(++seq),likes:new Set(),inbox:[]};daters.set(t,me)}
 Object.assign(me,{seen:now,name:str(d.name,14)||'Player',about:str(d.about,100)});
 if(!blocks.has(t))blocks.set(t,new Set());
 const hidden=k=>blocks.get(t).has(k)||blocks.get(k)?.has(t);
 const [k,o]=[...daters].find(([k,o])=>o.pid===d.to&&k!==t&&!hidden(k))||[];
 let sent=false;
 if(o){
  if(d.op=='like')me.likes.add(o.pid);
  if(d.op=='block'||d.op=='report'){blocks.get(t).add(k);if(d.op=='report')console.log('REPORT: '+me.name+' reported '+o.name+' ("'+o.about+'")')}
  const n=str(d.number,16).trim();
  if(d.op=='number'&&me.likes.has(o.pid)&&o.likes.has(me.pid)&&/^\+?[0-9 ]{9,15}$/.test(n)){o.inbox.push({pid:me.pid,name:me.name,number:n});sent=true}
 }
 const people=[...daters].filter(([k])=>k!==t&&!hidden(k)).map(([,o])=>({pid:o.pid,name:o.name,about:o.about,liked:me.likes.has(o.pid),match:me.likes.has(o.pid)&&o.likes.has(me.pid)}));
 return{people,sent,inbox:me.inbox.splice(0).filter(m=>people.some(p=>p.pid===m.pid))}}
http.createServer((req,res)=>{
 if(req.method=='POST'&&(req.url=='/sync'||req.url=='/date')){const run=req.url=='/date'?date:sync;let body='';
  req.on('data',c=>{body+=c;if(body.length>4000)req.destroy()});
  req.on('end',()=>{let out=null;try{out=run(JSON.parse(body))}catch(e){}
   res.writeHead(out?200:400,{'Content-Type':'application/json'});res.end(JSON.stringify(out||{}))});return}
 const f=files[req.url.split('?')[0]];if(!f){res.writeHead(404);return res.end()}
 res.writeHead(200,{'Content-Type':f[1],'Cache-Control':'no-cache'});fs.createReadStream(path.join(__dirname,'public',f[0])).pipe(res)
}).listen(PORT,'0.0.0.0',()=>{
 console.log('\nChuka City 001 is running.\n\nOn this laptop:  http://localhost:'+PORT);
 for(const list of Object.values(os.networkInterfaces()))for(const n of list)if(n.family=='IPv4'&&!n.internal)console.log('Other players:   http://'+n.address+':'+PORT);
 console.log('\nKeep this window open. Press Ctrl+C to stop.')});
