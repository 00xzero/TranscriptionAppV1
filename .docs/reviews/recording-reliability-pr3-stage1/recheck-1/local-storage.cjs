const fs = require('node:fs'); const assert = require('node:assert/strict');
const {randomUUID,createHmac} = require('node:crypto');
const {Client} = require(process.argv[2]+'/node_modules/pg');
const s=JSON.parse(fs.readFileSync('/tmp/pr3-stage1/local-status.json'));
assert.match(s.API_URL,/^http:\/\/(127\.0\.0\.1|localhost):54321$/);
const db=new Client({connectionString:s.DB_URL}); const records=[]; const objects=[]; const ids=[randomUUID(),randomUUID()];
const subjects=ids.map(x=>'user_pr3_'+x.replaceAll('-',''));
const token=i=>{const a=Buffer.from(JSON.stringify({alg:'HS256',typ:'JWT'})).toString('base64url');const b=Buffer.from(JSON.stringify({role:'authenticated',sub:subjects[i],iat:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+3600})).toString('base64url');return a+'.'+b+'.'+createHmac('sha256',s.JWT_SECRET).update(a+'.'+b).digest('base64url')};
const tokens=[token(0),token(1)]; const base=s.API_URL+'/storage/v1'; const chunk=6*1024*1024;
const bytes=Buffer.alloc(2*chunk+19);for(let i=0;i<bytes.length;i++)bytes[i]=i%251;
async function req(url,method,body,headers={},owner=0){return fetch(url.startsWith('http')?url:base+url,{method,body,headers:{apikey:s.ANON_KEY,authorization:'Bearer '+tokens[owner],...headers},signal:AbortSignal.timeout(15000)})}
async function info(path,owner=0){const r=await req('/object/info/media/'+path,'GET',undefined,{},owner);return {status:r.status,data:await r.json()}}
async function create(path,upsert=true){const md={bucketName:'media',objectName:path,contentType:'audio/webm'};const r=await req('/upload/resumable','POST',undefined,{'tus-resumable':'1.0.0','upload-length':String(bytes.length),'upload-metadata':Object.entries(md).map(([k,v])=>k+' '+Buffer.from(v).toString('base64')).join(','),'x-upsert':String(upsert)});assert.equal(r.status,201,await r.text());return new URL(r.headers.get('location'),base).href}
const patch=(url,offset,body,owner=0)=>req(url,'PATCH',body,{'tus-resumable':'1.0.0','upload-offset':String(offset),'content-type':'application/offset+octet-stream','x-upsert':'true'},owner);
const head=(url,owner=0)=>req(url,'HEAD',undefined,{'tus-resumable':'1.0.0'},owner);
async function main(){await db.connect();for(let i=0;i<2;i++)await db.query('insert into public.app_users(id,workos_user_id) values($1,$2)',[ids[i],subjects[i]]);
const tid=randomUUID(),project=randomUUID();await db.query('insert into public.projects(id,user_id,name) values($1,$2,$3)',[project,ids[0],'pr3-contract-'+project]);await db.query('insert into public.transcripts(id,user_id,title,upload_intent_id,project_id) values($1,$2,$3,$4,$5)',[tid,ids[0],'PR3 disposable',randomUUID(),project]);
const path=ids[0]+'/'+tid+'/fixture.webm';objects.push(path);const url=await create(path);
let r=await patch(url,0,bytes.subarray(0,chunk));assert.equal(r.status,204,await r.text());
r=await head(url);const offset=Number(r.headers.get('upload-offset'));assert.equal(offset,chunk);records.push({case:'accepted first chunk and interrupted between requests',status:r.status,offset});
const foreignHead=await head(url,1);const foreignPatch=await patch(url,chunk,bytes.subarray(chunk,2*chunk),1);assert(foreignPatch.status>=400);records.push({case:'foreign-owner HEAD versus PATCH',head:foreignHead.status,patch:foreignPatch.status});
r=await patch(url,offset,bytes.subarray(offset,2*chunk));assert.equal(r.status,204,await r.text());
// Treat accepted response as lost; HEAD must discover server acceptance.
r=await head(url);assert.equal(Number(r.headers.get('upload-offset')),2*chunk);records.push({case:'accepted chunk response ignored',offset:Number(r.headers.get('upload-offset'))});
r=await patch(url,2*chunk,bytes.subarray(2*chunk));assert.equal(r.status,204,await r.text());r=await head(url);assert.equal(Number(r.headers.get('upload-offset')),bytes.length);
const object=await info(path);assert.equal(object.status,200);assert.equal(object.data.size,bytes.length);const download=await req('/object/authenticated/media/'+path,'GET');assert.equal(download.status,200);assert.deepEqual(Buffer.from(await download.arrayBuffer()),bytes);records.push({case:'complete HEAD plus object info and exact downloaded bytes',head:r.status,offset:Number(r.headers.get('upload-offset')),size:object.data.size});
const foreignInfo=await info(path,1);assert(foreignInfo.status>=400);records.push({case:'foreign object-info access',status:foreignInfo.status});
// Own unlinked object replacement is supported. Linked-row byte refusal is client policy.
r=await req('/object/media/'+path,'POST',Buffer.from('replacement'),{'content-type':'audio/webm','x-upsert':'true'});assert.equal(r.status,200,await r.text());assert.equal((await info(path)).data.size,11);records.push({case:'own unlinked object upsert',size:11});
const midPath=ids[0]+'/'+tid+'/midpatch.webm';objects.push(midPath);const midUrl=await create(midPath);
r=await patch(midUrl,0,bytes.subarray(0,chunk));assert.equal(r.status,204);
await new Promise(resolve=>{const http=require('node:http');const request=http.request(midUrl,{method:'PATCH',headers:{apikey:s.ANON_KEY,authorization:'Bearer '+tokens[0],'tus-resumable':'1.0.0','upload-offset':String(chunk),'content-type':'application/offset+octet-stream','content-length':String(chunk),'x-upsert':'true'}});request.on('error',()=>resolve());request.write(bytes.subarray(chunk,chunk+512*1024));setTimeout(()=>{request.destroy();resolve()},50)});
await new Promise(resolve=>setTimeout(resolve,200));r=await head(midUrl);const midOffset=Number(r.headers.get('upload-offset'));assert(midOffset>=chunk&&midOffset<=2*chunk);
let next=midOffset;while(next<bytes.length){const end=Math.min(next+chunk,bytes.length);r=await patch(midUrl,next,bytes.subarray(next,end));assert.equal(r.status,204,await r.text());next=end}
const midDownload=await req('/object/authenticated/media/'+midPath,'GET');assert.deepEqual(Buffer.from(await midDownload.arrayBuffer()),bytes);records.push({case:'socket interrupted mid-PATCH then resumed from server offset',offset:midOffset,finalBytes:bytes.length});
const termPath=ids[0]+'/'+tid+'/partial.webm';objects.push(termPath);const term=await create(termPath);r=await patch(term,0,bytes.subarray(0,chunk));assert.equal(r.status,204);r=await req(term,'DELETE',undefined,{'tus-resumable':'1.0.0'});const termStatus=r.status;const after=await head(term);records.push({case:'partial termination',delete:termStatus,headAfter:after.status});assert.equal(termStatus,204);assert.equal(after.status,404);
// An object-info miss is not a successful HEAD completion. This fixture is missing by construction.
const missing=await info(ids[0]+'/'+tid+'/missing.webm');assert(missing.status>=400);records.push({case:'missing object info',status:missing.status});
// Real DB project guards, with token claims matching our disposable owner.
await db.query('update public.projects set deleting_at=now() where id=$1',[project]);
const link=await fetch(s.API_URL+'/rest/v1/transcripts?id=eq.'+tid,{method:'PATCH',headers:{apikey:s.ANON_KEY,authorization:'Bearer '+tokens[0],'content-type':'application/json',prefer:'return=representation'},body:JSON.stringify({source_object_key:path})});const linkBody=await link.json();assert.equal(linkBody.code,'PJ002');records.push({case:'project deletion rejects source link',status:link.status,code:linkBody.code});
await db.query('update public.projects set deleting_at=null where id=$1',[project]);
const titleLink=await fetch(s.API_URL+'/rest/v1/transcripts?id=eq.'+tid,{method:'PATCH',headers:{apikey:s.ANON_KEY,authorization:'Bearer '+tokens[0],'content-type':'application/json',prefer:'return=representation'},body:JSON.stringify({source_object_key:path,title:'Changed recovery title under RLS'})});const titleRows=await titleLink.json();assert.equal(titleLink.status,200,JSON.stringify(titleRows));assert.equal(titleRows[0].title,'Changed recovery title under RLS');assert.equal(titleRows[0].source_object_key,path);
const readBack=await fetch(s.API_URL+'/rest/v1/transcripts?id=eq.'+tid+'&select=title,source_object_key',{headers:{apikey:s.ANON_KEY,authorization:'Bearer '+tokens[0]}});const confirmed=await readBack.json();assert.equal(confirmed[0].title,'Changed recovery title under RLS');assert.equal(confirmed[0].source_object_key,path);records.push({case:'successful source link and changed recovery title under actual authenticated RLS/grants',patchStatus:titleLink.status,readStatus:readBack.status,titleConfirmed:true,sourceConfirmed:true});
const report={date:new Date().toISOString(),storage:'v1.80.2',backend:'file',auth:'locally signed fixture tokens with WorkOS-shaped subjects, real current_user_id/RLS; not hosted WorkOS',providerRequests:0,cases:records,limits:['404/410 expiry and final PATCH 500/complete HEAD to be fault-injected in client tests','linked-row byte refusal is application policy, Storage owner upsert alone permits writes','local file backend differs from hosted S3']};
fs.writeFileSync('/tmp/pr3-stage1-recheck/local-storage.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));}
main().finally(async()=>{for(const path of objects){await req('/object/media','DELETE',JSON.stringify({prefixes:[path]}),{'content-type':'application/json'}).catch(()=>{})}for(const id of ids)await db.query('delete from public.app_users where id=$1',[id]);await db.end()}).catch(e=>{console.error(e.message);process.exitCode=1});
