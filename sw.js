const CACHE='bkms-v17';
const CORE=['./','index.html','intro.js','manifest.webmanifest','icons/icon-192.png','icons/icon-512.png','icons/apple-touch-icon.png','icons/maskable-512.png'];
const EXTRA=['https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.58.0/dist/umd/supabase.js','https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,500;12..96,700;12..96,800&family=DM+Sans:wght@400;500;600;700&family=JetBrains+Mono:wght@500;700&family=Noto+Sans+Bengali:wght@400;600;700;800&display=swap'];
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(async c=>{await c.addAll(CORE);await Promise.all(EXTRA.map(u=>c.add(u).catch(()=>{})))}).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(n=>n.startsWith('bkms-')&&n!==CACHE).map(n=>caches.delete(n)))).then(()=>self.clients.claim())));
const save=(req,res)=>{if(res.ok||res.type==='opaque'){const copy=res.clone();caches.open(CACHE).then(c=>c.put(req,copy))}return res};
self.addEventListener('fetch',e=>{
  const r=e.request,u=new URL(r.url);
  if(r.method!=='GET')return;
  const own=u.origin===location.origin,cdn=/^(cdn\.jsdelivr\.net|fonts\.googleapis\.com|fonts\.gstatic\.com)$/.test(u.hostname);
  if(!own&&!cdn)return; /* account data (Supabase) is never cached here */
  if(r.mode==='navigate'){
    const net=fetch(r).then(res=>res.ok?save('index.html',res):res);
    const late=new Promise((_,no)=>setTimeout(no,4000));
    e.respondWith(Promise.race([net,late]).catch(()=>caches.match('index.html').then(m=>m||net)));
    return;
  }
  e.respondWith(caches.match(r).then(hit=>{
    if(hit&&cdn)return hit;
    const net=fetch(r).then(res=>save(r,res));
    if(hit){e.waitUntil(net.catch(()=>{}));return hit}
    return net;
  }));
});
