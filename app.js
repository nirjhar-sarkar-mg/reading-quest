/* Reading Quest: reading comprehension, vocabulary collection, word bank, weekly adaptive test. */
(function(){
"use strict";

/* ---------- data + state ---------- */
const LS_KEY = "readingQuest.v1";
const LEVELS = ["easy","medium","hard"];
const LEVEL_LABEL = {easy:"Easy",medium:"Medium",hard:"Hard"};
const LEVEL_TIER = {easy:1,medium:2,hard:3};
const UNLOCK_NEED = 4;      /* strong scores needed at a level to unlock the next */
const STRONG = 0.8;         /* 4 of 5 correct counts as a strong score */
const TEST_LEN = 15;
/* the word files store the lists as "SAT" and "GRE"; learners only ever see these names */
const LIST_LABEL = {SAT:"Core", GRE:"Challenge"};
const BANDS = ["Beginner","Developing","Solid","Advanced","Expert"];
const BAND_ADVICE = [
  "Keep going with Easy passages and save every new word you meet.",
  "Easy passages are feeling comfortable. Try Medium, and practise your saved words.",
  "Medium is your home level now. Start on the Core words in the Word Bank.",
  "Hard passages and tier 3 Core words are the right challenge for you.",
  "Excellent range. Work through the Challenge words and keep taking the weekly test."
];

let PASSAGES = [], BANK = [];
let state = freshState();
let view = {name:"home"};

function freshState(){
  return {v:1, updatedAt:0, name:"", unlockAll:false, pacing:true, pace:{passages:1, words:5}, parentHash:"", fontScale:1, accent:"en-GB",
          completed:{}, words:{}, tests:[], activity:{}, bankSeen:{}, daily:{}, removed:{}, resetAt:0, settingsAt:0};
}
function todayKey(d){ d = d||new Date(); return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0"); }
function weekKey(d){
  d = new Date(d||Date.now()); d.setHours(0,0,0,0);
  d.setDate(d.getDate()+3-((d.getDay()+6)%7));
  const w1 = new Date(d.getFullYear(),0,4);
  const wk = 1+Math.round(((d-w1)/86400000-3+((w1.getDay()+6)%7))/7);
  return d.getFullYear()+"-W"+String(wk).padStart(2,"0");
}
function touchSettings(){ touch(); state.settingsAt = state.updatedAt; }
function touch(){ state.updatedAt = Date.now(); state.activity[todayKey()] = true; }

function loadLocal(){
  try{ const raw = localStorage.getItem(LS_KEY); if(raw){ const s = JSON.parse(raw); if(s && s.v===1) state = normalize(s); } }catch(e){}
}
function writeLocal(){ try{ localStorage.setItem(LS_KEY, JSON.stringify(state)); }catch(e){} }
function save(){ writeLocal(); changes++; meta.dirty = true; writeMeta(); clearTimeout(pushTimer); if(link) pushTimer = setTimeout(syncNow, 3000); }

/* ---------- progress sync: one private file, progress.json, in the parent's own GitHub repository ---------- */
const LINK_KEY = "readingQuest.link", META_KEY = "readingQuest.sync";
let link = null;                                /* {repo:"owner/name", token:"..."} */
let meta = {sha:null, dirty:false, at:0};       /* what this device last saw in the cloud */
let config = {progressRepo:""};
let changes = 0, pushTimer = null, syncing = null, syncError = "";
function writeMeta(){ try{ localStorage.setItem(META_KEY, JSON.stringify(meta)); }catch(e){} }
function readLink(){
  try{ link = JSON.parse(localStorage.getItem(LINK_KEY)||"null"); Object.assign(meta, JSON.parse(localStorage.getItem(META_KEY)||"{}")); }catch(e){}
}
function b64(str){ let b=""; for(const x of new TextEncoder().encode(str)) b+=String.fromCharCode(x); return btoa(b); }
function unb64(s){ return new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g,"")), c=>c.charCodeAt(0))); }
function gh(l, path, opts, accept){
  return fetch("https://api.github.com/repos/"+l.repo+path, Object.assign({cache:"no-store", signal:AbortSignal.timeout(15000)}, opts, {headers:{"Authorization":"Bearer "+l.token,"Accept":accept||"application/vnd.github+json"}}));
}
function stable(v){ return v && typeof v==="object" ? (Array.isArray(v) ? "["+v.map(stable).join()+"]" : "{"+Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+stable(v[k])).join()+"}") : JSON.stringify(v); }
function putBody(sha){ const b={message:"Progress update", content:b64(JSON.stringify(state))}; if(sha) b.sha=sha; return JSON.stringify(b); }
function syncNow(){ if(!link) return Promise.resolve(); if(!syncing) syncing = doSync().finally(()=>{ syncing=null; updateSync(); if(meta.dirty && !syncError && link){ clearTimeout(pushTimer); pushTimer=setTimeout(syncNow,3000); } }); return syncing; }
async function doSync(){
  const l = link;
  try{
    for(let i=0;i<5;i++){
      const r = await gh(l, "/contents/progress.json");
      let sha = null;
      if(r.status===200){
        const j = await r.json(); sha = j.sha;
        if(sha!==meta.sha){
          const remote = JSON.parse(unb64(j.content));
          if(!remote || remote.v!==1) throw new Error("The progress file could not be read");
          const before = stable(state), rn = normalize(remote);
          state = mergeState(state, rn);
          meta.dirty = stable(state)!==stable(rn); meta.sha = sha; writeLocal();
          if(stable(state)!==before) refreshView();
        }
      } else if(r.status===404){
        /* GitHub also answers 404 when the key cannot see the repository, so check before writing */
        if(!(await gh(l,"")).ok) throw new Error("The access key no longer works");
        meta.dirty = true; meta.sha = null;
      } else if(r.status===401) throw new Error("The access key no longer works");
      else throw new Error("GitHub answered "+r.status);
      if(!meta.dirty) break;
      const at = changes;
      const p = await gh(l, "/contents/progress.json", {method:"PUT", body:putBody(sha)});
      if(p.status===409 || p.status===422) continue;      /* another device saved first: read it, merge, try again */
      if(!p.ok) throw new Error(p.status===403||p.status===404 ? "The access key cannot save to the progress repository" : "GitHub answered "+p.status);
      meta.sha = (await p.json()).content.sha; meta.dirty = changes!==at;
      break;
    }
    syncError = ""; meta.at = Date.now();
  }catch(e){ syncError = navigator.onLine===false || e.name==="TypeError" || e.name==="TimeoutError" ? "offline" : e.message; }
  writeMeta();
}
/* last chance to save when the window closes */
function flush(){
  if(!link || !meta.dirty || !meta.sha) return;
  const body = putBody(meta.sha); if(body.length>60000) return;
  try{ gh(link, "/contents/progress.json", {method:"PUT", body, keepalive:true, signal:undefined}).catch(()=>{}); }catch(e){}
}
/* redraw after a change from outside, but never in the middle of a passage, a test, flashcards or typing */
function idle(){ const a=document.activeElement; return ["home","read","words","bank","test","parent"].includes(view.name) && !(a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)); }
function refreshView(){ if(idle()){ const y=window.scrollY; render(); window.scrollTo(0,y); } }
function normalize(s){ const f=freshState(); const o=Object.assign(f, s); o.pace=Object.assign({passages:1,words:5}, s.pace||{}); if(typeof o.pacing!=="boolean") o.pacing=true; o.daily=o.daily||{}; o.removed=o.removed||{}; return o; }
/* combine two copies of the learner's progress, so no device ever erases another one's work */
const SETTINGS = ["name","unlockAll","pacing","pace","parentHash","fontScale","accent"];
function sinceReset(s, t){
  const o = normalize(JSON.parse(JSON.stringify(s)));
  if((s.resetAt||0)>=t) return o;
  const day = todayKey(new Date(t));
  const keep = (m,f)=>Object.fromEntries(Object.entries(m||{}).filter(f));
  o.completed = keep(o.completed, ([,c])=>c.at>t); o.words = keep(o.words, ([,w])=>w.addedAt>t); o.tests = o.tests.filter(x=>x.at>t);
  o.activity = keep(o.activity, ([d])=>d>day); o.daily = keep(o.daily, ([d,p])=>d>day || (p.at||0)>t); o.bankSeen = {};
  return o;
}
function mergeState(a0, b0){
  const reset = Math.max(a0.resetAt||0, b0.resetAt||0), a = sinceReset(a0, reset), b = sinceReset(b0, reset);
  const newer = (a.updatedAt||0) >= (b.updatedAt||0) ? a : b, older = newer===a ? b : a;
  const out = normalize(JSON.parse(JSON.stringify(newer)));
  const setBy = (a.settingsAt||0)===(b.settingsAt||0) ? newer : (a.settingsAt||0)>(b.settingsAt||0) ? a : b;
  for(const k of SETTINGS) out[k] = setBy[k];
  out.parentHash = setBy.parentHash || a.parentHash || b.parentHash;
  out.settingsAt = setBy.settingsAt||0;
  for(const [id,c] of Object.entries(older.completed||{})){ const m=out.completed[id]; out.completed[id] = m ? {best:Math.max(m.best,c.best), last:(m.at>=c.at?m:c).last, total:m.total, attempts:Math.max(m.attempts,c.attempts), at:Math.max(m.at,c.at)} : c; }
  for(const [k,w] of Object.entries(older.words||{})){ const m=out.words[k]; if(!m) out.words[k]=w; else if((w.lastReview||0)>(m.lastReview||0)) Object.assign(m,{mastery:w.mastery,reviews:w.reviews,correct:w.correct,lastReview:w.lastReview}); }
  for(const [k,t] of Object.entries(older.removed||{})) out.removed[k] = Math.max(t, out.removed[k]||0);
  for(const [k,t] of Object.entries(out.removed)) if(out.words[k]){ if(t>out.words[k].addedAt) delete out.words[k]; else delete out.removed[k]; }
  const seen = new Set(out.tests.map(t=>t.at)); for(const t of (older.tests||[])) if(!seen.has(t.at)) out.tests.push(t); out.tests.sort((x,y)=>x.at-y.at);
  Object.assign(out.activity, older.activity||{}); Object.assign(out.bankSeen, older.bankSeen||{});
  for(const [d,p] of Object.entries(older.daily||{})){
    const m=out.daily[d]; if(!m){ out.daily[d]=p; continue; }
    const same = stable([m.passages,m.words])===stable([p.passages,p.words]);
    const rank = x=>[x.rev||0, x.wordsDone?1:0, -(x.at||0)], rm=rank(m), rp=rank(p), i=rm.findIndex((x,n)=>x!==rp[n]);
    const win = i>=0 && rp[i]>rm[i] ? p : m;
    out.daily[d] = Object.assign({}, win, same ? {passageDone:m.passageDone||p.passageDone, wordsDone:m.wordsDone||p.wordsDone} : {});
  }
  out.resetAt = reset; out.updatedAt = Math.max(a.updatedAt||0, b.updatedAt||0);
  return out;
}
function syncText(){
  if(!link) return "Progress is saved on this device only";
  if(syncError==="offline") return "Offline. Progress is safe here and will sync when the internet is back";
  if(syncError) return "Sync needs attention: "+syncError;
  return meta.at ? "Synced at "+new Date(meta.at).toLocaleTimeString(undefined,{hour:"numeric",minute:"2-digit"}) : "Connecting…";
}
function updateSync(){ const s = document.getElementById("sync"); if(!s) return; s.className = "sync"+(link && !syncError?" on":""); s.textContent = syncText(); }

/* ---------- helpers ---------- */
function el(tag, attrs, ...kids){
  const n = document.createElement(tag);
  if(attrs) for(const k in attrs){
    const v = attrs[k];
    if(k==="class") n.className = v;
    else if(k==="text") n.textContent = v;
    else if(k==="html") n.innerHTML = v;   /* only ever used with our own literal strings */
    else if(k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if(k==="style") n.style.cssText = v;
    else if(v!==null && v!==undefined && v!==false) n.setAttribute(k, v===true?"":v);
  }
  for(const c of kids.flat()){ if(c===null||c===undefined||c===false) continue; n.appendChild(typeof c==="string" ? document.createTextNode(c) : c); }
  return n;
}
function ap(node, ...kids){ for(const k of kids.flat()) if(k!==null && k!==undefined && k!==false) node.append(k); return node; }
function shuffle(a){ a = a.slice(); for(let i=a.length-1;i>0;i--){ const j=Math.floor(Math.random()*(i+1)); [a[i],a[j]]=[a[j],a[i]]; } return a; }
function pick(a,n){ return shuffle(a).slice(0,n); }
function cap(s){ return s.charAt(0).toUpperCase()+s.slice(1); }
function fmtDate(ts){ return new Date(ts).toLocaleDateString(undefined,{day:"numeric",month:"short"}); }
let toastT=null;
function toast(msg){ const t=document.getElementById("toast"); t.textContent=msg; t.classList.add("show"); clearTimeout(toastT); toastT=setTimeout(()=>t.classList.remove("show"),1800); }
function wordKey(w){ return w.trim().toLowerCase(); }
function masteryDots(m){ const d = el("span",{class:"mastery","aria-label":"mastery "+m+" of 5"}); for(let i=0;i<5;i++) d.appendChild(el("i",{class:i<m?"on":""})); return d; }
function tierTag(t){ return el("span",{class:"tag t",text:"Tier "+t}); }
function listTag(l){ return el("span",{class:"tag "+l.toLowerCase(),text:LIST_LABEL[l]||l}); }

/* ---------- listen: recorded words first, the device's own voice for anything not recorded ---------- */
const ACCENTS = [["en-GB","Clear recordings (British)"],["en-IN","This device's Indian voice"],["en-US","This device's American voice"]];
/* recordings come in packs {word: base64 mp3} from the private repository and are kept on the device for offline use */
const AUDIO_CACHE = "reading-quest-audio", CLIPS = new Map(), packsIn = new Set();
let player = null, packsLoading = null;
function clipKey(w){ return w.trim().toLowerCase().replace(/’/g,"'"); }
function loadPacks(l){ if(!packsLoading) packsLoading = fetchPacks(l).catch(()=>{}).finally(()=>{ packsLoading=null; }); return packsLoading; }
async function fetchPacks(l){
  const store = "caches" in window ? await caches.open(AUDIO_CACHE).catch(()=>null) : null, at = n=>appUrl()+"audio/"+n;
  const use = (n,t)=>{ for(const [w,b] of Object.entries(JSON.parse(t))) CLIPS.set(w,b); packsIn.add(n); };
  if(store) for(const q of await store.keys()){ const n=q.url.split("/").pop(); if(!packsIn.has(n)) try{ use(n, await (await store.match(q)).text()); }catch(e){ await store.delete(q); } }
  const raw = async f=>{ const r = await gh(l, "/contents/audio/"+f, {signal:AbortSignal.timeout(120000)}, "application/vnd.github.raw+json"); if(!r.ok) throw new Error("audio "+r.status); return r.text(); };
  for(const n of JSON.parse(await raw("index.json"))) if(!packsIn.has(n)){ const t = await raw(n); use(n,t); if(store) await store.put(at(n), new Response(t)).catch(()=>{}); }
}
function playClip(b64, slow, fallback){
  if(player) player.pause();
  const a = player = new Audio("data:audio/mpeg;base64,"+b64);
  a.preservesPitch = a.webkitPreservesPitch = true; a.defaultPlaybackRate = a.playbackRate = slow ? 0.65 : 1;
  a.play().catch(e=>{ if(player===a && e.name!=="AbortError") fallback(); });
}
const GOOD_VOICES = /^(Daniel|Kate|Serena|Stephanie|Martha|Arthur|Oliver|Jamie|Samantha|Ava|Allison|Susan|Zoe|Alex|Tom|Evan|Nathan|Joelle|Rishi|Veena|Isha|Neel|Sangeeta|Google|Microsoft)/i;
const canTalk = "speechSynthesis" in window && "SpeechSynthesisUtterance" in window, canSpeak = canTalk || "Audio" in window;
let lastSaid = {word:"", at:0, slow:false}, utterance = null;
if(canTalk) speechSynthesis.getVoices();          /* some browsers only start loading voices when asked */
function pickVoice(){
  const english = speechSynthesis.getVoices().filter(v=>/^en/i.test(v.lang)), want = state.accent.toLowerCase();
  const score = v=>(v.lang.replace("_","-").toLowerCase()===want?100:0)+(GOOD_VOICES.test(v.name)?50:0)+(/premium|enhanced|natural/i.test(v.name)?10:0)+(v.localService?5:0);
  return english.sort((a,b)=>score(b)-score(a))[0] || null;      /* "good" voices keep the Mac's joke voices out */
}
function speak(word){
  if(!canSpeak) return;
  const again = lastSaid.word===word && Date.now()-lastSaid.at<8000, slow = again && !lastSaid.slow;
  lastSaid = {word, at:Date.now(), slow};
  const clip = state.accent==="en-GB" ? CLIPS.get(clipKey(word)) : null;
  if(canTalk && (speechSynthesis.speaking || speechSynthesis.pending)) speechSynthesis.cancel();
  if(clip) playClip(clip, slow, ()=>deviceSpeak(word, slow)); else { if(player) player.pause(); deviceSpeak(word, slow); }
}
function deviceSpeak(word, slow){
  if(!canTalk){ toast("This word has no recording yet"); return; }
  if(speechSynthesis.speaking || speechSynthesis.pending) speechSynthesis.cancel();
  const u = utterance = new SpeechSynthesisUtterance(word), v = pickVoice();
  if(v) u.voice = v;
  u.lang = v ? v.lang.replace("_","-") : state.accent; u.rate = slow ? 0.5 : 0.85;
  u.onerror = e=>{ if(utterance===u && !["canceled","interrupted"].includes(e.error)) toast("This device could not read the word aloud"); };
  speechSynthesis.speak(u);
}
const SPEAKER_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" fill="currentColor"/><path d="M15 9a4.2 4.2 0 0 1 0 6M17.6 6.5a7.8 7.8 0 0 1 0 11" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
function listen(word){ return canSpeak ? el("button",{type:"button",class:"say","aria-label":"Listen to "+word,title:"Listen. Press again to hear it slowly",html:SPEAKER_SVG,onclick:()=>speak(word)}) : null; }
/* plain passage text where every word can be tapped to hear it */
function tappable(text){
  if(!canSpeak) return [text];
  return text.split(/([A-Za-zÀ-ÿ]+(?:['’-][A-Za-zÀ-ÿ]+)*)/).map((t,i)=> i%2 ? el("span",{class:"sw",onclick:(e)=>{ if(String(getSelection())) return; const n=e.currentTarget; n.classList.add("said"); setTimeout(()=>n.classList.remove("said"),900); speak(t); }}, t) : t);
}

/* ---------- progress logic ---------- */
function strongCount(level){ return PASSAGES.filter(p=>p.level===level && state.completed[p.id] && state.completed[p.id].best/state.completed[p.id].total >= STRONG).length; }
function unlocked(level){
  if(state.unlockAll || level==="easy") return true;
  const prev = LEVELS[LEVELS.indexOf(level)-1];
  return strongCount(prev) >= UNLOCK_NEED;
}
function currentLevel(){ let l="easy"; for(const lv of LEVELS) if(unlocked(lv)) l=lv; return l; }
function nextPassage(){
  if(state.pacing && !state.unlockAll){ const p = todayPlan().passages.find(p=>!state.completed[p.id]); if(p) return p; }
  const lv = currentLevel();
  const order = [lv, ...LEVELS.filter(x=>x!==lv && unlocked(x))];
  for(const l of order){ const p = PASSAGES.find(p=>p.level===l && !state.completed[p.id]); if(p) return p; }
  return PASSAGES.find(p=>p.level===lv) || PASSAGES[0];
}
function streak(){
  let n=0; const d=new Date();
  if(!state.activity[todayKey(d)]) d.setDate(d.getDate()-1);
  while(state.activity[todayKey(d)]){ n++; d.setDate(d.getDate()-1); }
  return n;
}
/* ---------- daily plan ---------- */
function assignedIds(){ const ids=new Set(); for(const d of Object.values(state.daily)) (d.passages||[]).forEach(id=>ids.add(id)); return ids; }
function passageAvailable(p){
  if(!state.pacing || state.unlockAll) return unlocked(p.level);
  if(!unlocked(p.level)) return false;
  return !!state.completed[p.id] || assignedIds().has(p.id);
}
function fillPassages(passages, n){
  const had = passages.length, lv = currentLevel();
  for(const l of [lv, ...LEVELS.filter(x=>x!==lv && unlocked(x))])
    for(const p of PASSAGES.filter(p=>p.level===l)){ if(passages.length>=n) break; if(!state.completed[p.id] && !passages.includes(p.id)) passages.push(p.id); }
  return passages.length>had;
}
function replanToday(){ const k=todayKey(), rev=((state.daily[k]||{}).rev||0)+1; delete state.daily[k]; ensureToday().rev = rev; }
function ensureToday(){
  const k = todayKey();
  const n = Math.max(1, state.pace.passages|0);
  if(state.daily[k]){
    const d = state.daily[k];
    if(d.passages.length<n && fillPassages(d.passages, n)) save();   /* new content arrived after a day that had run dry */
    return d;
  }
  const carry = [...assignedIds()].filter(id=>!state.completed[id] && PASSAGES.some(p=>p.id===id));
  const passages = carry.slice(0,n);
  fillPassages(passages, n);
  const wn = Math.max(1, state.pace.words|0);
  const tier = LEVEL_TIER[currentLevel()];
  const fresh = (t)=>BANK.filter(w=>w.t===t && !state.words[wordKey(w.w)] && !state.bankSeen[wordKey(w.w)]);
  let cands = fresh(tier); if(cands.length<wn) cands = cands.concat(fresh(tier+1), fresh(tier-1));
  if(cands.length<wn) cands = cands.concat(BANK.filter(w=>!state.words[wordKey(w.w)] && !cands.includes(w)));
  const words = pick(cands, wn).map(w=>w.w);
  state.daily[k] = {passages, words, passageDone:false, wordsDone:false, at:Date.now(), rev:0};
  save();
  return state.daily[k];
}
function todayPlan(){ const d = ensureToday(); return {passages:d.passages.map(id=>PASSAGES.find(p=>p.id===id)).filter(Boolean), words:d.words.map(w=>BANK.find(b=>b.w===w)).filter(Boolean), entry:d}; }
function planDone(){ const d=state.daily[todayKey()]; return !!(d && d.passages.every(id=>state.completed[id]) && d.wordsDone); }

function saveWord(w, source, tier){
  const k = wordKey(w.word||w.w);
  if(state.words[k]) return false;
  delete state.removed[k];
  state.words[k] = {word:(w.word||w.w), pos:w.pos||w.p||"", meaning:w.meaning||w.m, example:w.example||w.e||"", source, tier:tier||w.t||2, addedAt:Date.now(), mastery:0, reviews:0, correct:0, lastReview:0};
  touch(); save(); return true;
}
function removeWord(k){ delete state.words[k]; state.removed[k]=Date.now(); touch(); save(); }
function bumpMastery(k, ok){
  const w = state.words[k]; if(!w) return;
  w.reviews++; if(ok){ w.correct++; w.mastery = Math.min(5, w.mastery+1); } else w.mastery = Math.max(0, w.mastery-1);
  w.lastReview = Date.now();
}

/* ---------- navigation ---------- */
const NAV = [["home","Home"],["read","Read"],["words","My Words"],["bank","Word Bank"],["test","Test"],["parent","Parent"]];
function go(name, extra){ view = Object.assign({name}, extra||{}); window.scrollTo(0,0); render(); }
function renderNav(){
  const nav = document.getElementById("nav"); nav.replaceChildren();
  for(const [id,label] of NAV){
    const b = el("button",{type:"button","aria-current":view.name===id?"page":null,onclick:()=>go(id)}, label);
    if(id==="test" && !testTakenThisWeek()) b.appendChild(el("span",{class:"badge",text:"due"}));
    nav.appendChild(b);
  }
}
function render(){
  renderNav();
  const main = document.getElementById("app"); main.replaceChildren();
  closeSheet();
  const fn = {home:vHome, read:vRead, passage:vPassage, words:vWords, practice:vPractice, bank:vBank, learn:vLearn, test:vTest, testrun:vTestRun, parent:vParent}[view.name] || vHome;
  fn(main);
  updateSync();
  document.documentElement.style.setProperty("--fs", state.fontScale);
}

/* ---------- Home ---------- */
function vHome(main){
  const nm = state.name ? ", "+state.name : "";
  const done = Object.keys(state.completed).length;
  const words = Object.values(state.words);
  const mastered = words.filter(w=>w.mastery>=4).length;
  const lastTest = state.tests[state.tests.length-1];
  const np = nextPassage();
  ap(main, 
    el("div",{class:"hero"},
      el("div",{class:"art",html:LOGO_SVG}),
      el("div",{class:"stack",style:"gap:4px"},
        el("h1",{text:"Hello"+nm+"."}),
        el("p",{class:"muted",text:"Read a passage, answer the questions, and collect the words you meet. Your level is "+LEVEL_LABEL[currentLevel()]+"."}))),
    el("div",{class:"tiles"},
      tile(done, "passages read"),
      tile(words.length, "words collected"),
      tile(mastered, "words mastered"),
      tile(streak(), streak()===1?"day streak":"day streak"),
      tile(lastTest ? BANDS[lastTest.band] : "–", "last test level")),
    (state.pacing && !state.unlockAll) ? todayCard() : el("div",{class:"card"},
      el("div",{class:"eyebrow",text:"Continue reading"}),
      el("div",{class:"row between",style:"margin-top:6px"},
        el("div",{},
          el("h2",{text:np.title}),
          el("p",{class:"muted small",text:LEVEL_LABEL[np.level]+" · "+np.topic+" · "+wordCount(np)+" words"})),
        el("button",{class:"btn primary",onclick:()=>go("passage",{id:np.id})},"Read now"))),
    levelProgressCard(),
    el("div",{class:"card"},
      el("div",{class:"row between"},
        el("div",{},
          el("div",{class:"eyebrow",text:"Weekly test"}),
          el("h2",{text: testTakenThisWeek() ? "Done for this week" : "This week's test is waiting"}),
          el("p",{class:"muted small",text:"15 questions that get harder as you get them right. Takes about 8 minutes."})),
        el("button",{class:"btn "+(testTakenThisWeek()?"":"primary"),onclick:()=>go("test")}, testTakenThisWeek()?"See results":"Start test"))),
    words.length ? el("div",{class:"card"},
      el("div",{class:"row between"},
        el("div",{},
          el("div",{class:"eyebrow",text:"Practice"}),
          el("h2",{text:wordsDue().length+" words to practise"}),
          el("p",{class:"muted small",text:"Flashcards from your collection, weakest first."})),
        el("button",{class:"btn",onclick:()=>go("practice")},"Practise"))) : null
  );
}
function todayCard(){
  const plan = todayPlan();
  const c = el("div",{class:"card stack"},
    el("div",{class:"row between"}, el("div",{class:"eyebrow",text:"Today's plan · "+new Date().toLocaleDateString(undefined,{weekday:"long",day:"numeric",month:"short"})}), planDone()?el("span",{class:"tag",style:"background:var(--good-soft);color:var(--good)",text:"All done"}):null));
  if(!plan.passages.length) ap(c, el("p",{class:"muted",text:"Every passage at your level is finished. New ones are on the way."}));
  plan.passages.forEach(p=>{
    const done = !!state.completed[p.id];
    ap(c, el("div",{class:"row between"},
      el("div",{}, el("div",{class:"small muted",text:"Read"}), el("h2",{text:p.title}), el("p",{class:"muted small",text:LEVEL_LABEL[p.level]+" · "+p.topic+" · "+wordCount(p)+" words"})),
      el("button",{class:"btn "+(done?"saved":"primary"),onclick:()=>go("passage",{id:p.id})}, done?"✓ Done · read again":"Read now")));
  });
  const d = plan.entry;
  ap(c, el("div",{class:"row between",style:"border-top:1px solid var(--line);padding-top:10px"},
    el("div",{}, el("div",{class:"small muted",text:"Learn"}), el("h2",{text:plan.words.length+" new words"}), el("p",{class:"muted small",text:plan.words.map(w=>w.w).join(" · ")})),
    el("button",{class:"btn "+(d.wordsDone?"saved":"primary"),onclick:()=>go("learn",{today:true})}, d.wordsDone?"✓ Done · again":"Learn them")));
  ap(c, el("p",{class:"tiny muted",text:"A new passage and new words unlock each day. Finished early? Practise your saved words or browse the Word Bank."}));
  return c;
}
function tile(v,l){ return el("div",{class:"tile"}, el("div",{class:"big num",text:String(v)}), el("div",{class:"lbl",text:l})); }
function wordCount(p){ return p.text.join(" ").split(/\s+/).length; }
function levelProgressCard(){
  const c = el("div",{class:"card stack"}, el("div",{class:"eyebrow",text:"Your levels"}));
  for(const lv of LEVELS){
    const total = PASSAGES.filter(p=>p.level===lv).length;
    const done = PASSAGES.filter(p=>p.level===lv && state.completed[p.id]).length;
    const strong = strongCount(lv);
    const open = unlocked(lv);
    const next = LEVELS[LEVELS.indexOf(lv)+1];
    let note;
    if(!open){ const prev = LEVELS[LEVELS.indexOf(lv)-1]; note = "Unlocks after "+UNLOCK_NEED+" strong scores on "+LEVEL_LABEL[prev]+" ("+strongCount(prev)+" of "+UNLOCK_NEED+" so far)"; }
    else if(next && !unlocked(next)) note = strong+" of "+UNLOCK_NEED+" strong scores toward "+LEVEL_LABEL[next];
    else note = done+" of "+total+" passages read";
    ap(c, el("div",{class:"stack",style:"gap:4px"},
      el("div",{class:"row between"}, el("strong",{text:LEVEL_LABEL[lv]+(open?"":" 🔒")}), el("span",{class:"small muted num",text:done+"/"+total})),
      el("div",{class:"progress "+(lv==="easy"?"good":lv==="medium"?"amber":"")}, el("i",{style:"width:"+(total?done/total*100:0)+"%"})),
      el("div",{class:"tiny muted",text:note})));
  }
  return c;
}

/* ---------- Read: passage list ---------- */
function vRead(main){
  const lv = view.level || currentLevel();
  const chips = el("div",{class:"chips"});
  for(const l of LEVELS){
    const open = unlocked(l);
    ap(chips, el("button",{type:"button",class:"chip lvl-"+l+(open?"":" locked"),"aria-pressed":lv===l?"true":"false",onclick:()=>{ if(open){view.level=l;render();} else toast("Get "+UNLOCK_NEED+" strong scores on "+LEVEL_LABEL[LEVELS[LEVELS.indexOf(l)-1]]+" first"); }}, LEVEL_LABEL[l], open?null:" 🔒"));
  }
  ap(main, el("h1",{text:"Passages"}), chips);
  const list = el("div",{class:"plist"});
  PASSAGES.filter(p=>p.level===lv).forEach((p,i)=>{
    const c = state.completed[p.id];
    const avail = passageAvailable(p);
    ap(list, el("button",{type:"button",class:"pcard"+(c?" done":"")+(avail?"":" locked"),onclick:()=>{ if(avail) go("passage",{id:p.id}); else toast("This one unlocks on a later day"); }},
      el("div",{class:"no",text:c?"✓":avail?String(i+1):"🔒"}),
      el("div",{}, el("div",{class:"t",text:p.title}), el("div",{class:"meta",text:p.topic+" · "+wordCount(p)+" words · "+p.questions.length+" questions"})),
      c ? el("div",{class:"score num"}, el("div",{class:"stars",text:starsFor(c.best/c.total)}), el("div",{class:"tiny muted",text:"best "+c.best+"/"+c.total})) : el("div",{class:"score muted small",text:avail?"Ready to read":"Later"})));
  });
  ap(main, list);
  if(state.pacing && !state.unlockAll) ap(main, el("p",{class:"small muted",text:"One new passage opens each day ("+state.pace.passages+" per day). Finished passages can always be read again."}));
  if(!unlocked(LEVELS[LEVELS.indexOf(lv)+1]||"hard") && lv!=="hard")
    ap(main, el("p",{class:"small muted",text:"Score 4 out of 5 or better on "+UNLOCK_NEED+" "+LEVEL_LABEL[lv]+" passages to unlock the next level."}));
}
function starsFor(r){ return r>=1?"★★★":r>=STRONG?"★★☆":r>=0.6?"★☆☆":"☆☆☆"; }

/* ---------- Read: one passage ---------- */
function vPassage(main){
  const p = PASSAGES.find(x=>x.id===view.id); if(!p) return vRead(main);
  if(!passageAvailable(p)){ toast("This passage unlocks on a later day"); return vRead(main); }
  if(!view.answers) view.answers = {};
  const vocabIndex = {};
  p.vocab.forEach(v=>vocabIndex[wordKey(v.word)]=v);

  ap(main, el("div",{class:"row between"},
    el("button",{class:"btn ghost sm",onclick:()=>go("read",{level:p.level})},"← Passages"),
    el("div",{class:"fs-ctl","aria-label":"Text size"},
      el("button",{type:"button","aria-label":"Smaller text",onclick:()=>{state.fontScale=Math.max(.85,+(state.fontScale-0.1).toFixed(2));touchSettings();save();render();}},"A−"),
      el("button",{type:"button","aria-label":"Larger text",onclick:()=>{state.fontScale=Math.min(1.6,+(state.fontScale+0.1).toFixed(2));touchSettings();save();render();}},"A+"))));
  ap(main, el("div",{},
    el("div",{class:"eyebrow",text:LEVEL_LABEL[p.level]+" · "+p.topic}),
    el("h1",{text:p.title}),
    el("p",{class:"small muted",text:"Highlighted words are new words to learn. Tap one to see what it means, hear it and save it."+(canSpeak?" Tap any other word to hear it. Tap again to hear it slowly.":"")})));

  const reader = el("div",{class:"card reader"});
  for(const para of p.text){ ap(reader, highlightPara(para, p)); }
  ap(main, reader);

  /* questions */
  const qcard = el("div",{class:"card"}, el("h2",{text:"Check your understanding"}), el("p",{class:"small muted",text:"Answer all "+p.questions.length+" questions, then check."}));
  const submitted = !!view.submitted;
  p.questions.forEach((q,qi)=>{
    const block = el("div",{class:"q"}, el("div",{class:"qt",text:(qi+1)+". "+q.q}));
    const opts = el("div",{class:"opts",role:"radiogroup","aria-label":"Question "+(qi+1)});
    q.options.forEach((o,oi)=>{
      const chosen = view.answers[qi]===oi;
      let cls = "opt";
      if(submitted){ if(oi===q.answer) cls+=" right"; else if(chosen) cls+=" wrong"; }
      ap(opts, el("button",{type:"button",class:cls,role:"radio","aria-checked":chosen?"true":"false",disabled:submitted?true:null,
        onclick:()=>{ view.answers[qi]=oi; render(); window.scrollTo(0, block.offsetTop-80); }},
        el("span",{class:"k",text:"ABCD"[oi]}), el("span",{text:o})));
    });
    ap(block, opts);
    if(submitted) ap(block, el("div",{class:"explain",text:(view.answers[qi]===q.answer?"Correct. ":"Not quite. ")+q.explain}));
    ap(qcard, block);
  });
  if(!submitted){
    const allDone = p.questions.every((_,i)=>view.answers[i]!==undefined);
    ap(qcard, el("div",{class:"row",style:"margin-top:14px"},
      el("button",{class:"btn primary",disabled:allDone?null:true,onclick:()=>submitPassage(p)},"Check answers"),
      allDone?null:el("span",{class:"small muted",text:(p.questions.length-Object.keys(view.answers).length)+" left to answer"})));
  } else {
    const score = view.score, total = p.questions.length, pct = Math.round(score/total*100);
    const r = el("div",{class:"card"},
      el("div",{class:"result"},
        el("div",{class:"ring",style:"--pct:"+pct}, el("span",{text:score+"/"+total})),
        el("div",{},
          el("h2",{text: pct===100?"Perfect!":pct>=80?"Great reading!":pct>=60?"Good effort":"Keep practising"}),
          el("div",{class:"stars",text:starsFor(score/total)}),
          el("p",{class:"small muted",text: pct>=80?"That counts as a strong score toward your next level.":"Read it again and look for the clues in the text. Scores of 4 or 5 count toward the next level."}))),
      el("div",{class:"row",style:"margin-top:14px"},
        el("button",{class:"btn",onclick:()=>go("passage",{id:p.id})},"Try again"),
        nextButton(p)));
    ap(main, r);
  }
  ap(main, qcard);

  /* vocabulary */
  const vc = el("div",{class:"card"}, el("h2",{text:"Words from this passage"}), el("p",{class:"small muted",text:"Save the ones you want to remember. They go into My Words with the meaning and an example."}));
  const vl = el("div",{class:"vlist",style:"margin-top:10px"});
  p.vocab.forEach(v=>ap(vl, vocabItem(v, "passage:"+p.id, LEVEL_TIER[p.level])));
  const unsaved = p.vocab.filter(v=>!state.words[wordKey(v.word)]);
  if(unsaved.length) ap(vc, el("button",{class:"btn sm",style:"margin:10px 0 0",onclick:()=>{ let n=0; p.vocab.forEach(v=>{ if(saveWord(v,"passage:"+p.id,LEVEL_TIER[p.level])) n++; }); toast("Saved "+n+" words"); render(); }},"Save all "+unsaved.length));
  ap(vc, vl);
  ap(main, vc);
  if(submitted) { ap(main, el("div",{class:"row"}, nextButton(p))); }
}
function nextButton(p){
  const n = nextAfter(p);
  if(n && passageAvailable(n)) return el("button",{class:"btn primary",onclick:()=>go("passage",{id:n.id})},"Next passage →");
  return el("button",{class:"btn primary",onclick:()=>go("home")},"Done for today → Home");
}
function nextAfter(p){
  const same = PASSAGES.filter(x=>x.level===p.level);
  const i = same.indexOf(p);
  for(let k=i+1;k<same.length;k++) if(!state.completed[same[k].id]) return same[k];
  for(let k=0;k<same.length;k++) if(k!==i && !state.completed[same[k].id]) return same[k];
  return nextPassage();
}
function submitPassage(p){
  let score=0; p.questions.forEach((q,i)=>{ if(view.answers[i]===q.answer) score++; });
  const prev = state.completed[p.id];
  state.completed[p.id] = {best:Math.max(score, prev?prev.best:0), last:score, total:p.questions.length, attempts:(prev?prev.attempts:0)+1, at:Date.now()};
  const d = state.daily[todayKey()]; if(d && d.passages.includes(p.id)) d.passageDone = true;
  view.submitted = true; view.score = score;
  touch(); save(); render();
}
function stemRegex(word){
  let s = word.toLowerCase();
  if(s.length>4 && s.endsWith("e")) s = s.slice(0,-1);
  if(s.endsWith("y") && s.length>4) s = s.slice(0,-1)+"(?:y|i)";
  return s;
}
function highlightPara(text, p){
  const para = el("p");
  const stems = p.vocab.map(v=>({v, re:stemRegex(v.word)}));
  const re = new RegExp("\\b("+stems.map(s=>s.re).join("|")+")\\w*", "gi");
  let last=0, m;
  while((m = re.exec(text))){
    ap(para, tappable(text.slice(last, m.index)));
    const hit = m[0];
    const found = stems.find(s=>new RegExp("^"+s.re,"i").test(hit));
    if(!found){ ap(para, tappable(hit)); last = m.index + hit.length; continue; }
    const v = found.v;
    const saved = !!state.words[wordKey(v.word)];
    ap(para, el("button",{type:"button",class:"vw"+(saved?" saved":""),onclick:()=>openSheet(v, "passage:"+p.id, LEVEL_TIER[p.level])}, hit));
    last = m.index + hit.length;
  }
  ap(para, tappable(text.slice(last)));
  return para;
}
function vocabItem(v, source, tier){
  const k = wordKey(v.word||v.w);
  const saved = !!state.words[k];
  const btn = el("button",{class:"btn sm "+(saved?"saved":""),onclick:()=>{ if(saved){ removeWord(k); toast("Removed"); } else { saveWord(v, source, tier); toast("Saved to My Words"); } render(); }}, saved?"✓ Saved":"+ Save");
  return el("div",{class:"vitem"},
    el("div",{class:"body"},
      el("div",{}, el("span",{class:"w",text:v.word||v.w}), el("span",{class:"pos",text:v.pos||v.p||""}), listen(v.word||v.w)),
      el("div",{text:v.meaning||v.m}),
      el("div",{class:"ex",text:"“"+(v.example||v.e)+"”"})),
    btn);
}
/* word sheet (popover) */
function openSheet(v, source, tier){
  const s = document.getElementById("sheet"); s.replaceChildren();
  const k = wordKey(v.word||v.w);
  const saved = !!state.words[k];
  ap(s, 
    el("div",{class:"row between"},
      el("div",{}, el("span",{class:"w",text:v.word||v.w}), el("span",{class:"pos",text:v.pos||v.p||""}), listen(v.word||v.w)),
      el("button",{class:"btn ghost sm","aria-label":"Close",onclick:closeSheet},"✕")),
    el("p",{style:"margin:6px 0",text:v.meaning||v.m}),
    el("p",{class:"small muted",style:"font-style:italic",text:"“"+(v.example||v.e)+"”"}),
    el("div",{class:"row",style:"margin-top:10px"},
      el("button",{class:"btn "+(saved?"saved":"primary"),onclick:()=>{ if(!saved){ saveWord(v, source, tier); toast("Saved to My Words"); } render(); }}, saved?"✓ In My Words":"+ Save word")));
  s.classList.add("open");
}
function closeSheet(){ const s=document.getElementById("sheet"); if(s) s.classList.remove("open"); }

/* ---------- My Words ---------- */
function wordsDue(){
  const all = Object.entries(state.words);
  return all.filter(([k,w])=>w.mastery<5).sort((a,b)=>a[1].mastery-b[1].mastery || a[1].lastReview-b[1].lastReview);
}
function vWords(main){
  const entries = Object.entries(state.words);
  const filter = view.filter || "all";
  const q = (view.q||"").toLowerCase();
  ap(main, el("div",{class:"row between"}, el("h1",{text:"My Words"}), entries.length?el("button",{class:"btn primary",onclick:()=>go("practice")},"Practise ("+Math.min(12,wordsDue().length||entries.length)+")"):null));
  ap(main, el("p",{class:"muted small",text:"Every word you save lives here with its meaning and an example sentence. Dots show how well you know it."}));
  const chips = el("div",{class:"chips"});
  [["all","All ("+entries.length+")"],["learning","Still learning ("+entries.filter(e=>e[1].mastery<4).length+")"],["mastered","Mastered ("+entries.filter(e=>e[1].mastery>=4).length+")"]].forEach(([id,l])=>ap(chips, el("button",{type:"button",class:"chip","aria-pressed":filter===id?"true":"false",onclick:()=>{view.filter=id;render();}},l)));
  ap(main, chips);
  const search = el("input",{type:"search",id:"wsearch",placeholder:"Search your words",value:view.q||"",oninput:(e)=>{view.q=e.target.value; drawList();}});
  ap(main, search);
  const list = el("div",{class:"vlist"});
  function drawList(){
    list.replaceChildren();
    const qq=(view.q||"").toLowerCase();
    let rows = entries.filter(([k,w])=> filter==="all" || (filter==="learning"?w.mastery<4:w.mastery>=4)).filter(([k,w])=>!qq || k.includes(qq) || w.meaning.toLowerCase().includes(qq));
    rows.sort((a,b)=>b[1].addedAt-a[1].addedAt);
    if(!rows.length){ ap(list, el("div",{class:"empty",text: entries.length? "No words match." : "No words yet. Read a passage and save the words you meet, or pick some from the Word Bank."})); return; }
    for(const [k,w] of rows){
      ap(list, el("div",{class:"vitem"},
        el("div",{class:"body"},
          el("div",{}, el("span",{class:"w",text:w.word}), el("span",{class:"pos",text:w.pos}), listen(w.word), masteryDots(w.mastery)),
          el("div",{text:w.meaning}),
          w.example?el("div",{class:"ex",text:"“"+w.example+"”"}):null,
          el("div",{class:"tiny muted",style:"margin-top:4px",text:sourceLabel(w)+" · added "+fmtDate(w.addedAt)})),
        el("button",{class:"btn ghost sm","aria-label":"Remove "+w.word,onclick:()=>{ removeWord(k); toast("Removed "+w.word); render(); }},"✕")));
    }
  }
  drawList();
  ap(main, list);
  /* add your own */
  const f = el("form",{class:"card stack",onsubmit:(e)=>{ e.preventDefault(); const fd=new FormData(e.target); const w={word:String(fd.get("word")).trim(),pos:String(fd.get("pos")).trim(),meaning:String(fd.get("meaning")).trim(),example:String(fd.get("example")).trim()}; if(!w.word||!w.meaning){toast("Add the word and its meaning");return;} if(saveWord(w,"custom",2)) toast("Added "+w.word); else toast("Already in your list"); e.target.reset(); render(); }},
    el("h2",{text:"Add your own word"}),
    el("p",{class:"small muted",text:"Met a word somewhere else? Add it here so it joins your practice and tests."}),
    el("div",{class:"row"},
      el("div",{class:"field",style:"flex:2"}, el("label",{for:"nw-word",text:"Word"}), el("input",{id:"nw-word",name:"word",required:true,autocomplete:"off"})),
      el("div",{class:"field",style:"flex:1"}, el("label",{for:"nw-pos",text:"Type"}), el("select",{id:"nw-pos",name:"pos"}, ...["noun","verb","adjective","adverb","other"].map(o=>el("option",{value:o,text:o}))))),
    el("div",{class:"field"}, el("label",{for:"nw-meaning",text:"Meaning"}), el("input",{id:"nw-meaning",name:"meaning",required:true})),
    el("div",{class:"field"}, el("label",{for:"nw-example",text:"Example sentence"}), el("input",{id:"nw-example",name:"example"})),
    el("div",{}, el("button",{class:"btn primary",type:"submit"},"Add word")));
  ap(main, f);
}
function sourceLabel(w){
  if(!w.source) return "";
  if(w.source.startsWith("passage:")){ const p = PASSAGES.find(x=>x.id===w.source.slice(8)); return p?"From “"+p.title+"”":"From a passage"; }
  if(w.source.startsWith("bank:")) { const l=LIST_LABEL[w.source.slice(5)]; return (l?l+" words":"Weekly test")+", tier "+w.tier; }
  return "Added by you";
}

/* ---------- Practice (flashcards over My Words) ---------- */
function vPractice(main){
  if(!view.deck){
    let due = wordsDue().map(e=>e[0]);
    if(!due.length) due = Object.keys(state.words);
    view.deck = due.slice(0,12); view.i = 0; view.flipped=false; view.got=0;
  }
  ap(main, el("div",{class:"row between"}, el("button",{class:"btn ghost sm",onclick:()=>go("words")},"← My Words"), el("span",{class:"small muted num",text:Math.min(view.i+1,view.deck.length)+" / "+view.deck.length})));
  if(!view.deck.length){ ap(main, el("div",{class:"empty",text:"Nothing to practise yet."})); return; }
  if(view.i>=view.deck.length){
    ap(main, el("div",{class:"card stack",style:"text-align:center"},
      el("h1",{text:"Round done"}), el("p",{text:"You knew "+view.got+" of "+view.deck.length+". Words you missed come back first next time."}),
      el("div",{class:"row",style:"justify-content:center"}, el("button",{class:"btn primary",onclick:()=>go("practice")},"Another round"), el("button",{class:"btn",onclick:()=>go("words")},"Back to My Words"))));
    return;
  }
  const k = view.deck[view.i], w = state.words[k];
  if(!w){ view.i++; return render(); }
  ap(main, el("div",{class:"progress"}, el("i",{style:"width:"+(view.i/view.deck.length*100)+"%"})));
  const card = el("div",{class:"flash"},
    el("div",{class:"w",text:w.word}), el("div",{class:"pos",text:w.pos}), listen(w.word),
    view.flipped ? el("div",{class:"m",text:w.meaning}) : null,
    view.flipped && w.example ? el("div",{class:"e",text:"“"+w.example+"”"}) : null);
  ap(main, el("div",{class:"card"}, card,
    el("div",{class:"row",style:"margin-top:14px;justify-content:center"},
      view.flipped ? [
        el("button",{class:"btn danger",onclick:()=>{ bumpMastery(k,false); touch(); save(); view.i++; view.flipped=false; render(); }},"Still learning"),
        el("button",{class:"btn primary",onclick:()=>{ bumpMastery(k,true); view.got++; touch(); save(); view.i++; view.flipped=false; render(); }},"I knew it")
      ] : el("button",{class:"btn primary",onclick:()=>{view.flipped=true;render();}},"Show meaning"))));
}

/* ---------- Word Bank ---------- */
function vBank(main){
  const list = view.list || "SAT";
  const tier = view.tier || 0;
  const q = (view.q||"").toLowerCase();
  ap(main, el("h1",{text:"Word Bank"}), el("p",{class:"muted small",text:"Core words run from tier 1 (friendly) to tier 3. Challenge words run from tier 3 to tier 5 (fierce). Save any word to study it, or learn a batch of ten."}));
  const chips = el("div",{class:"chips"});
  ["SAT","GRE"].forEach(l=>ap(chips, el("button",{type:"button",class:"chip","aria-pressed":list===l?"true":"false",onclick:()=>{view.list=l;view.tier=0;render();}},LIST_LABEL[l]+" words")));
  ap(main, chips);
  const tiers = [...new Set(BANK.filter(w=>w.l===list).map(w=>w.t))].sort();
  const tchips = el("div",{class:"chips"});
  ap(tchips, el("button",{type:"button",class:"chip","aria-pressed":tier===0?"true":"false",onclick:()=>{view.tier=0;render();}},"All tiers"));
  tiers.forEach(t=>ap(tchips, el("button",{type:"button",class:"chip","aria-pressed":tier===t?"true":"false",onclick:()=>{view.tier=t;render();}},"Tier "+t)));
  ap(main, tchips);
  const pool = BANK.filter(w=>w.l===list && (!tier || w.t===tier));
  const unsavedPool = pool.filter(w=>!state.words[wordKey(w.w)]);
  ap(main, el("div",{class:"row between"},
    el("span",{class:"small muted num",text:pool.length+" words · "+(pool.length-unsavedPool.length)+" saved"}),
    el("button",{class:"btn primary sm",disabled:unsavedPool.length?null:true,onclick:()=>go("learn",{list,tier})},"Learn 10 new")));
  const search = el("input",{type:"search",id:"bsearch",placeholder:"Search words or meanings",value:view.q||"",oninput:(e)=>{view.q=e.target.value;draw();}});
  ap(main, search);
  const lst = el("div",{class:"vlist"});
  function draw(){
    lst.replaceChildren();
    const qq=(view.q||"").toLowerCase();
    const rows = pool.filter(w=>!qq || w.w.includes(qq) || w.m.toLowerCase().includes(qq));
    if(!rows.length){ ap(lst, el("div",{class:"empty",text:"No words match."})); return; }
    rows.forEach(w=>{
      const k=wordKey(w.w), saved=!!state.words[k];
      ap(lst, el("div",{class:"vitem"},
        el("div",{class:"body"},
          el("div",{}, el("span",{class:"w",text:w.w}), el("span",{class:"pos",text:w.p}), listen(w.w), " ", listTag(w.l), " ", tierTag(w.t), saved?masteryDots(state.words[k].mastery):null),
          el("div",{text:w.m}), el("div",{class:"ex",text:"“"+w.e+"”"})),
        el("button",{class:"btn sm "+(saved?"saved":""),onclick:()=>{ if(saved){removeWord(k);toast("Removed");} else {saveWord(w,"bank:"+w.l,w.t);toast("Saved to My Words");} render(); }}, saved?"✓ Saved":"+ Save")));
    });
  }
  draw(); ap(main, lst);
}
/* Learn 10: flashcards over unsaved bank words, then save the ones you want */
function vLearn(main){
  if(!view.deck && view.today){
    const plan = todayPlan(); view.deck = plan.words.slice(); view.i=0; view.flipped=false; view.keep=[]; view.list=plan.words[0]?plan.words[0].l:"SAT"; view.tier=0;
  }
  if(!view.deck){
    const pool = BANK.filter(w=>w.l===view.list && (!view.tier||w.t===view.tier) && !state.words[wordKey(w.w)]);
    const fresh = pool.filter(w=>!state.bankSeen[wordKey(w.w)]);
    view.deck = pick(fresh.length>=10?fresh:pool, 10).sort((a,b)=>a.t-b.t); view.i=0; view.flipped=false; view.keep=[];
  }
  ap(main, el("div",{class:"row between"}, el("button",{class:"btn ghost sm",onclick:()=>view.today?go("home"):go("bank",{list:view.list,tier:view.tier})}, view.today?"← Home":"← Word Bank"), el("span",{class:"small muted num",text:Math.min(view.i+1,view.deck.length)+" / "+view.deck.length})));
  if(view.i>=view.deck.length){
    if(view.today){ const d=state.daily[todayKey()]; if(d && !d.wordsDone){ d.wordsDone=true; touch(); save(); } }
    ap(main, el("div",{class:"card stack",style:"text-align:center"},
      el("h1",{text:view.today?"Today's words done":"Batch finished"}), el("p",{text:"You kept "+view.keep.length+" of "+view.deck.length+" words. They are in My Words now."}),
      el("div",{class:"row",style:"justify-content:center"}, view.today?el("button",{class:"btn primary",onclick:()=>go("home")},"Back to today's plan"):el("button",{class:"btn primary",onclick:()=>go("learn",{list:view.list,tier:view.tier})},"Another 10"), el("button",{class:"btn",onclick:()=>go("words")},"Go to My Words"))));
    return;
  }
  const w = view.deck[view.i];
  if(!w){ view.i++; return render(); }
  ap(main, el("div",{class:"progress"}, el("i",{style:"width:"+(view.i/view.deck.length*100)+"%"})));
  ap(main, el("div",{class:"card"},
    el("div",{class:"flash"},
      el("div",{class:"row",style:"justify-content:center"}, listTag(w.l), tierTag(w.t)),
      el("div",{class:"w",text:w.w}), el("div",{class:"pos",text:w.p}), listen(w.w),
      view.flipped?el("div",{class:"m",text:w.m}):null,
      view.flipped?el("div",{class:"e",text:"“"+w.e+"”"}):null),
    el("div",{class:"row",style:"margin-top:14px;justify-content:center"},
      view.flipped ? [
        el("button",{class:"btn",onclick:()=>{ state.bankSeen[wordKey(w.w)]=true; touch(); save(); view.i++; view.flipped=false; render(); }},"Skip"),
        el("button",{class:"btn primary",onclick:()=>{ saveWord(w,"bank:"+w.l,w.t); state.bankSeen[wordKey(w.w)]=true; view.keep.push(w.w); save(); view.i++; view.flipped=false; render(); }},"+ Save to My Words")
      ] : el("button",{class:"btn primary",onclick:()=>{view.flipped=true;render();}},"Show meaning"))));
}

/* ---------- Weekly adaptive test ---------- */
function testTakenThisWeek(){ const wk=weekKey(); return state.tests.some(t=>t.week===wk); }
function testPool(){
  const pool = BANK.map(w=>({key:wordKey(w.w), word:w.w, pos:w.p, meaning:w.m, example:w.e, tier:w.t, saved:!!state.words[wordKey(w.w)]}));
  const have = new Set(pool.map(p=>p.key));
  for(const [k,w] of Object.entries(state.words)){ if(!have.has(k) && w.meaning) pool.push({key:k, word:w.word, pos:w.pos, meaning:w.meaning, example:w.example, tier:w.tier||2, saved:true}); }
  return pool;
}
function makeItem(tier, used, pool){
  const near = (t)=>pool.filter(p=>p.tier===t && !used.has(p.key));
  let cands = near(tier); if(cands.length<4) cands = cands.concat(near(tier-1), near(tier+1));
  if(cands.length<4) cands = pool.filter(p=>!used.has(p.key));
  if(!cands.length) return null;
  /* prefer the learner's own saved words some of the time */
  const savedC = cands.filter(c=>c.saved);
  const target = (savedC.length && Math.random()<0.4) ? pick(savedC,1)[0] : pick(cands,1)[0];
  used.add(target.key);
  const dPool = pool.filter(p=>p.key!==target.key && Math.abs(p.tier-target.tier)<=1 && p.pos===target.pos);
  const distract = pick(dPool.length>=3?dPool:pool.filter(p=>p.key!==target.key), 3);
  const types = ["def2word","word2def"]; if(target.example && target.example.toLowerCase().includes(target.word.slice(0,Math.max(4,target.word.length-2)).toLowerCase())) types.push("blank");
  const type = pick(types,1)[0];
  let prompt, options, correct;
  if(type==="def2word"){ prompt = {pre:"Which word means: ", b:target.meaning, post:"?"}; options = shuffle([target,...distract]); correct = options.indexOf(target); options = options.map(o=>o.word); }
  else if(type==="word2def"){ prompt = {pre:"What does ", b:target.word, post:" mean?"}; options = shuffle([target,...distract]); correct = options.indexOf(target); options = options.map(o=>o.meaning); }
  else {
    const re = new RegExp("\\b"+target.word.slice(0,Math.max(4,target.word.length-2))+"\\w*","i");
    const sentence = target.example.replace(re,"______");
    prompt = {pre:"Fill the gap: ", b:sentence, post:""}; options = shuffle([target,...distract]); correct = options.indexOf(target); options = options.map(o=>o.word);
  }
  return {type, target, prompt, options, correct, tier:target.tier};
}
function vTest(main){
  const wk = weekKey();
  const thisWeek = state.tests.filter(t=>t.week===wk);
  const last = state.tests[state.tests.length-1];
  ap(main, el("h1",{text:"Weekly test"}), el("p",{class:"muted small",text:"A computer-adaptive vocabulary test: each right answer brings a harder word, each miss an easier one. "+TEST_LEN+" questions drawn from the Core and Challenge words and from your own saved words."}));
  ap(main, el("div",{class:"card"},
    el("div",{class:"row between"},
      el("div",{},
        el("div",{class:"eyebrow",text:"Week "+wk.slice(6)+" · "+wk.slice(0,4)}),
        el("h2",{text: thisWeek.length ? "Taken this week: level "+BANDS[thisWeek[thisWeek.length-1].band] : "Not taken yet this week"}),
        last?el("p",{class:"small muted",text:"The test will start around your last level, "+BANDS[last.band]+"."}):el("p",{class:"small muted",text:"Your first test starts at the middle and finds your level."})),
      el("button",{class:"btn primary",onclick:()=>go("testrun")}, thisWeek.length?"Take it again":"Start test"))));
  if(state.tests.length){
    const bars = el("div",{class:"bars"});
    state.tests.slice(-10).forEach((t,i,arr)=>{
      const pct = Math.round(t.score/t.total*100);
      ap(bars, el("div",{class:"bar"+(i===arr.length-1?" latest":"")}, el("span",{class:"v num",text:pct+"%"}), el("i",{style:"height:"+Math.max(3,pct*0.8)+"px"}), el("span",{class:"d",text:fmtDate(t.at)})));
    });
    const trend = el("div",{class:"stack",style:"margin-top:12px"});
    state.tests.slice().reverse().slice(0,8).forEach(t=>{
      ap(trend, el("div",{class:"row between small"}, el("span",{text:fmtDate(t.at)+" · week "+t.week.slice(6)}), el("span",{class:"num",text:t.score+"/"+t.total}), el("span",{class:"band",style:"padding:2px 10px",text:BANDS[t.band]})));
    });
    ap(main, el("div",{class:"card"}, el("h2",{text:"Your results"}), bars, trend));
    if(last && last.missed && last.missed.length){
      const mc = el("div",{class:"card"}, el("h2",{text:"Words missed last time"}), el("p",{class:"small muted",text:"Save them to practise before next week."}));
      const vl = el("div",{class:"vlist",style:"margin-top:10px"});
      last.missed.forEach(m=>ap(vl, vocabItem({word:m.word,pos:m.pos,meaning:m.meaning,example:m.example},"bank:test",m.tier)));
      ap(mc, vl); ap(main, mc);
    }
  }
}
function vTestRun(main){
  if(!view.t){
    const last = state.tests[state.tests.length-1];
    const startTier = last ? Math.max(1,Math.min(5, last.band+1)) : LEVEL_TIER[currentLevel()]+1;
    view.t = {tier:startTier, i:0, items:[], used:new Set(), answers:[], pool:testPool(), picked:null, locked:false};
    view.t.items.push(makeItem(view.t.tier, view.t.used, view.t.pool));
  }
  const t = view.t;
  if(t.i>=TEST_LEN){ return finishTest(main); }
  const item = t.items[t.i];
  if(!item){ t.i=TEST_LEN; return finishTest(main); }
  ap(main, el("div",{class:"row between"},
    el("button",{class:"btn ghost sm",onclick:()=>{ if(t.answers.length && !t.quit){ t.quit=true; render(); } else go("test"); }}, t.quit?"Really quit? Tap again":"✕ Quit"),
    el("div",{class:"row",style:"gap:12px"}, el("span",{class:"small muted num",text:"Question "+(t.i+1)+" of "+TEST_LEN}), tierInd(t.tier))));
  ap(main, el("div",{class:"progress"}, el("i",{style:"width:"+(t.i/TEST_LEN*100)+"%"})));
  const card = el("div",{class:"card"});
  ap(card, el("div",{class:"eyebrow",text:"Tier "+item.tier+(item.target.saved?" · from My Words":"")}));
  ap(card, el("div",{class:"test-q"}, item.prompt.pre, el("b",{text:item.prompt.b}), item.prompt.post, item.type==="word2def"?listen(item.target.word):null));
  const opts = el("div",{class:"opts"});
  item.options.forEach((o,oi)=>{
    let cls="opt";
    if(t.locked){ if(oi===item.correct) cls+=" right"; else if(t.picked===oi) cls+=" wrong"; }
    ap(opts, el("button",{type:"button",class:cls,role:"radio","aria-checked":t.picked===oi?"true":"false",disabled:t.locked?true:null,onclick:()=>{ if(t.locked) return; t.picked=oi; t.locked=true; answerTest(); }}, el("span",{class:"k",text:"ABCD"[oi]}), el("span",{text:o})));
  });
  ap(card, opts);
  if(t.locked){
    const ok = t.picked===item.correct;
    ap(card, el("div",{class:"explain"}, el("strong",{text:ok?"Correct. ":"Not this time. "}), el("span",{text:item.target.word+" ("+item.target.pos+"): "+item.target.meaning+" · “"+item.target.example+"”"}), listen(item.target.word)));
    ap(card, el("div",{class:"row",style:"margin-top:12px"}, el("button",{class:"btn primary",id:"nextq",onclick:nextTestQ}, t.i+1>=TEST_LEN?"See result":"Next →")));
    setTimeout(()=>{ const b=document.getElementById("nextq"); if(b) b.focus(); },0);
  }
  ap(main, card);
}
function tierInd(tier){ const d=el("div",{class:"tier-ind","aria-label":"difficulty "+tier+" of 5"}); for(let i=1;i<=5;i++) ap(d, el("i",{class:i<=tier?"on":""})); return d; }
function answerTest(){
  const t=view.t, item=t.items[t.i], ok = t.picked===item.correct;
  t.answers.push({key:item.target.key, word:item.target.word, pos:item.target.pos, meaning:item.target.meaning, example:item.target.example, tier:item.tier, ok});
  if(state.words[item.target.key]) bumpMastery(item.target.key, ok);
  t.tier = ok ? Math.min(5,t.tier+1) : Math.max(1,t.tier-1);
  render();
}
function nextTestQ(){
  const t=view.t; t.i++; t.picked=null; t.locked=false;
  if(t.i<TEST_LEN) t.items.push(makeItem(t.tier, t.used, t.pool));
  render();
}
function finishTest(main){
  const t = view.t;
  if(!t.done){
    const a = t.answers;
    const score = a.filter(x=>x.ok).length;
    /* ability: average of the difficulty you handled over the later two thirds of the test */
    const tail = a.slice(Math.floor(a.length/3));
    const est = tail.reduce((s,x)=>s+(x.ok?x.tier+0.5:x.tier-1),0)/Math.max(1,tail.length);
    const band = Math.max(0,Math.min(4, Math.round(est)-1));
    const rec = {at:Date.now(), week:weekKey(), score, total:a.length, band, est:+est.toFixed(2), missed:a.filter(x=>!x.ok).map(x=>({word:x.word,pos:x.pos,meaning:x.meaning,example:x.example,tier:x.tier}))};
    state.tests.push(rec); touch(); save();
    t.done = rec;
  }
  const r = t.done, pct=Math.round(r.score/r.total*100);
  ap(main, el("div",{class:"card stack"},
    el("div",{class:"result"},
      el("div",{class:"ring",style:"--pct:"+pct}, el("span",{text:r.score+"/"+r.total})),
      el("div",{class:"stack",style:"gap:6px"}, el("div",{class:"eyebrow",text:"Your level this week"}), el("div",{class:"band",text:BANDS[r.band]}), el("p",{class:"small muted",text:BAND_ADVICE[r.band]}))),
    el("div",{class:"row"}, el("button",{class:"btn primary",onclick:()=>go("test")},"Done"), el("button",{class:"btn",onclick:()=>go("home")},"Home"))));
  if(r.missed.length){
    const mc = el("div",{class:"card"}, el("h2",{text:"Words to learn ("+r.missed.length+")"}), el("p",{class:"small muted",text:"Save them and they will show up in practice."}));
    const vl = el("div",{class:"vlist",style:"margin-top:10px"});
    r.missed.forEach(m=>ap(vl, vocabItem({word:m.word,pos:m.pos,meaning:m.meaning,example:m.example},"bank:test",m.tier)));
    const unsaved = r.missed.filter(m=>!state.words[wordKey(m.word)]);
    if(unsaved.length) ap(mc, el("button",{class:"btn sm",style:"margin-top:10px",onclick:()=>{ unsaved.forEach(m=>saveWord({word:m.word,pos:m.pos,meaning:m.meaning,example:m.example},"bank:test",m.tier)); toast("Saved "+unsaved.length+" words"); render(); }},"Save all"));
    ap(mc, vl); ap(main, mc);
  }
}

/* ---------- Parent ---------- */
let parentOpen = false;
try{ parentOpen = sessionStorage.getItem("rq.parent")==="1"; }catch(e){}
async function hashCode(code){
  const txt = "reading-quest:"+code.trim();
  try{ const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(txt)); return [...new Uint8Array(buf)].map(b=>b.toString(16).padStart(2,"0")).join(""); }
  catch(e){ let h=5381; for(const ch of txt) h=((h<<5)+h+ch.charCodeAt(0))|0; return "x"+(h>>>0).toString(16); }
}
function vParent(main){
  ap(main, el("h1",{text:"Parent corner"}));
  if(!parentOpen){
    const first = !state.parentHash;
    const f = el("form",{class:"card stack",onsubmit:async(e)=>{ e.preventDefault(); const fd=new FormData(e.target); const code=String(fd.get("code")||""); if(code.trim().length<4){ toast("Use at least 4 characters"); return; }
        if(first){ if(code!==String(fd.get("code2")||"")){ toast("The two entries do not match"); return; } state.parentHash = await hashCode(code); touchSettings(); save(); parentOpen=true; try{sessionStorage.setItem("rq.parent","1");}catch(x){} toast("Passcode set"); render(); }
        else { if(await hashCode(code)===state.parentHash){ parentOpen=true; try{sessionStorage.setItem("rq.parent","1");}catch(x){} render(); } else { toast("Wrong passcode"); e.target.reset(); document.getElementById("pc-code").focus(); } } }},
      el("h2",{text: first?"Create a parent passcode":"Parents only"}),
      el("p",{class:"small muted",text: first?"Choose a passcode that only you know. It protects the settings on this page, including unlocking everything.":"Enter the parent passcode to open settings."}),
      el("div",{class:"field"}, el("label",{for:"pc-code",text:"Passcode"}), el("input",{id:"pc-code",name:"code",type:"password",autocomplete:"off",required:true,minlength:"4"})),
      first?el("div",{class:"field"}, el("label",{for:"pc-code2",text:"Type it again"}), el("input",{id:"pc-code2",name:"code2",type:"password",autocomplete:"off",required:true})):null,
      el("div",{class:"row"}, el("button",{class:"btn primary",type:"submit"}, first?"Set passcode":"Unlock"), el("button",{class:"btn ghost",type:"button",onclick:()=>go("home")},"Back")),
      first?null:el("p",{class:"tiny muted",text:"Forgotten it? Ask Claude in the project that built this app to clear it."}));
    ap(main, f); setTimeout(()=>{ const i=document.getElementById("pc-code"); if(i) i.focus(); },0);
    return;
  }
  ap(main, el("div",{class:"row between"}, el("p",{class:"muted small",text:"Settings, pacing, progress details, and linked devices."}), el("button",{class:"btn ghost sm",onclick:()=>{ parentOpen=false; try{sessionStorage.removeItem("rq.parent");}catch(x){} go("home"); }},"Lock parent corner")));
  /* pacing */
  const pace = el("div",{class:"card stack"}, el("h2",{text:"Daily pacing"}),
    el("div",{class:"switch"}, el("div",{}, el("strong",{text:"One day at a time"}), el("div",{class:"small muted",text:"Each day releases the next passage and a few new words. Finished passages stay open for re-reading."})), el("button",{type:"button",role:"switch",class:"tog","aria-checked":state.pacing?"true":"false",onclick:()=>{state.pacing=!state.pacing;touchSettings();save();render();}})),
    el("div",{class:"row",style:"gap:16px"},
      el("div",{class:"field",style:"flex:1"}, el("label",{for:"pace-p",text:"Passages per day"}), el("select",{id:"pace-p",onchange:(e)=>{state.pace.passages=+e.target.value; replanToday(); touchSettings(); save(); toast("Today's plan refreshed"); render();}}, ...[1,2,3].map(n=>el("option",{value:n,selected:state.pace.passages===n?true:null,text:String(n)})))),
      el("div",{class:"field",style:"flex:1"}, el("label",{for:"pace-w",text:"New words per day"}), el("select",{id:"pace-w",onchange:(e)=>{state.pace.words=+e.target.value; replanToday(); touchSettings(); save(); toast("Today's plan refreshed"); render();}}, ...[3,5,8,10].map(n=>el("option",{value:n,selected:state.pace.words===n?true:null,text:String(n)}))))),
    el("div",{class:"switch"}, el("div",{}, el("strong",{text:"Unlock everything"}), el("div",{class:"small muted",text:"Free play: every level and every passage, no daily limit."})), el("button",{type:"button",role:"switch",class:"tog","aria-checked":state.unlockAll?"true":"false",onclick:()=>{state.unlockAll=!state.unlockAll;touchSettings();save();render();}})));
  ap(main, pace);
  /* content meter */
  const totalP = PASSAGES.length, doneP = Object.keys(state.completed).filter(id=>PASSAGES.some(p=>p.id===id)).length;
  const lv = currentLevel(), lvTotal = PASSAGES.filter(p=>p.level===lv).length, lvDone = PASSAGES.filter(p=>p.level===lv && state.completed[p.id]).length;
  const bankUsed = BANK.filter(w=>state.words[wordKey(w.w)] || state.bankSeen[wordKey(w.w)]).length;
  const pctLv = lvTotal? lvDone/lvTotal : 0;
  const meter = el("div",{class:"card stack"}, el("h2",{text:"Content used"}),
    el("div",{class:"stack",style:"gap:4px"}, el("div",{class:"row between small"}, el("span",{text:LEVEL_LABEL[lv]+" passages (current level)"}), el("span",{class:"num",text:lvDone+" of "+lvTotal})), el("div",{class:"progress "+(pctLv>=0.7?"amber":"")}, el("i",{style:"width:"+(pctLv*100)+"%"}))),
    el("div",{class:"stack",style:"gap:4px"}, el("div",{class:"row between small"}, el("span",{text:"All passages"}), el("span",{class:"num",text:doneP+" of "+totalP})), el("div",{class:"progress"}, el("i",{style:"width:"+(totalP?doneP/totalP*100:0)+"%"}))),
    el("div",{class:"stack",style:"gap:4px"}, el("div",{class:"row between small"}, el("span",{text:"Word Bank words seen or saved"}), el("span",{class:"num",text:bankUsed+" of "+BANK.length})), el("div",{class:"progress"}, el("i",{style:"width:"+(BANK.length?bankUsed/BANK.length*100:0)+"%"}))),
    el("p",{class:"small "+(pctLv>=0.7?"":"muted"),text: pctLv>=0.7 ? "He has used more than 70% of the "+LEVEL_LABEL[lv]+" passages. The weekly check adds new ones by itself." : "When a level passes 70%, the weekly check adds new passages and words by itself. Finished passages never come back in the daily plan."}));
  ap(main, meter);
  const nameF = el("div",{class:"card stack"},
    el("div",{class:"field"}, el("label",{for:"learner-name",text:"Learner's first name"}), el("input",{id:"learner-name",value:state.name,placeholder:"Shown on the home screen",onchange:(e)=>{state.name=e.target.value.trim();touchSettings();save();toast("Saved");}})),
    el("div",{class:"switch"}, el("div",{}, el("strong",{text:"Reading text size"}), el("div",{class:"small muted",text:"Also adjustable inside each passage."})), el("div",{class:"fs-ctl"}, el("button",{type:"button","aria-label":"Smaller",onclick:()=>{state.fontScale=Math.max(.85,+(state.fontScale-0.1).toFixed(2));touchSettings();save();render();}},"A−"), el("button",{type:"button","aria-label":"Larger",onclick:()=>{state.fontScale=Math.min(1.6,+(state.fontScale+0.1).toFixed(2));touchSettings();save();render();}},"A+"))));
  if(canSpeak) ap(nameF, el("div",{class:"row between"}, el("div",{class:"field",style:"flex:1"}, el("label",{for:"accent",text:"Voice for hearing words"}), el("select",{id:"accent",onchange:(e)=>{ state.accent=e.target.value; touchSettings(); save(); speak("pronunciation"); }}, ...ACCENTS.map(([v,l])=>el("option",{value:v,selected:state.accent===v?true:null,text:l})))), el("div",{}, el("div",{class:"small muted",text:"Try it"}), listen("pronunciation"))));
  ap(main, nameF);
  /* progress detail */
  const det = el("div",{class:"card stack"}, el("h2",{text:"Progress detail"}));
  const rows = PASSAGES.filter(p=>state.completed[p.id]).sort((a,b)=>state.completed[b.id].at-state.completed[a.id].at);
  if(!rows.length) ap(det, el("p",{class:"small muted",text:"No passages completed yet."}));
  rows.forEach(p=>{ const c=state.completed[p.id]; ap(det, el("div",{class:"row between small"}, el("span",{text:p.title}), el("span",{class:"muted",text:LEVEL_LABEL[p.level]}), el("span",{class:"num",text:"best "+c.best+"/"+c.total+" · "+c.attempts+(c.attempts===1?" try":" tries")+" · "+fmtDate(c.at)}))); });
  ap(main, det);
  ap(main, linkCard(), dockCard());
  const data = el("div",{class:"card stack"}, el("h2",{text:"Backup and reset"}),
    el("div",{class:"row"},
      el("button",{class:"btn",onclick:()=>{ navigator.clipboard.writeText(JSON.stringify(state)).then(()=>toast("Copied progress to clipboard")).catch(()=>toast("Copy failed; select the text below")); const ta=document.getElementById("backup"); ta.value=JSON.stringify(state); ta.hidden=false; }},"Copy backup"),
      el("button",{class:"btn",onclick:()=>{ const ta=document.getElementById("backup"); ta.hidden=false; ta.value=""; ta.placeholder="Paste a backup here, then press Restore"; document.getElementById("restore").hidden=false; ta.focus(); }},"Restore from backup"),
      el("button",{class:"btn danger",onclick:(e)=>{ if(e.target.dataset.arm){ const h=state.parentHash; state=freshState(); state.parentHash=h; touchSettings(); state.resetAt=state.updatedAt; save(); toast("Progress reset"); render(); } else { e.target.dataset.arm="1"; e.target.textContent="Tap again to erase everything"; } }},"Reset all progress")),
    el("textarea",{id:"backup",hidden:true,"aria-label":"Backup data"}),
    el("button",{id:"restore",class:"btn primary",hidden:true,onclick:()=>{ try{ const s=JSON.parse(document.getElementById("backup").value); if(s&&s.v===1){ state=normalize(s); state.resetAt=0; state.removed={}; touchSettings(); save(); toast("Restored"); render(); } else toast("That is not a Reading Quest backup"); }catch(err){ toast("Could not read that backup"); } }},"Restore"));
  ap(main, data);
  updateSync();
}

/* ---------- linking devices ---------- */
function appUrl(){ return location.origin+location.pathname.replace(/index\.html$/,""); }
function makeLink(l){ return appUrl()+"#link="+b64(JSON.stringify(l)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,""); }
/* accepts a device link copied from another device, or a GitHub access key */
function parseLink(text){
  text = String(text||"").trim();
  const m = text.match(/#link=([\w-]+)/);
  if(m){ try{ const l = JSON.parse(unb64(m[1].replace(/-/g,"+").replace(/_/g,"/"))); if(/^[\w.-]+\/[\w.-]+$/.test(l.repo) && l.token) return {repo:l.repo, token:String(l.token)}; }catch(e){} return null; }
  return /^(github_pat_|ghp_)\w+$/.test(text) && config.progressRepo ? {repo:config.progressRepo, token:text} : null;
}
async function connectWith(text){
  const l = parseLink(text); if(!l) return "That is not a device link or access key";
  let r; try{ r = await gh(l,""); }catch(e){ return "No internet. Try again when connected"; }
  if(!r.ok) return "GitHub did not accept that key";
  try{ await loadContent(l); }catch(e){ return e.message; }
  if(syncing) await syncing;
  link = l; meta = {sha:null, dirty:meta.dirty, at:0};
  try{ localStorage.setItem(LINK_KEY, JSON.stringify(l)); }catch(e){}
  state.settingsAt = -1;                /* the shared settings and passcode win over whatever this new device had */
  writeMeta(); await syncNow();
  if(!(state.settingsAt>0)){ state.settingsAt = 1; save(); }
  return syncError && syncError!=="offline" ? syncError : "";
}
async function unlink(){
  await syncNow();
  if(meta.dirty || syncError){ toast("Progress is not synced yet. Connect to the internet first"); return; }
  link = null; parentOpen = false; clearTimeout(pushTimer);
  try{ for(const k of [LINK_KEY, META_KEY, LS_KEY, CONTENT_KEY]) localStorage.removeItem(k); await caches.delete(AUDIO_CACHE); sessionStorage.removeItem("rq.parent"); }catch(e){}
  location.reload();
}
/* first open: nothing is shown until this device has the key */
function lockScreen(msg){
  document.getElementById("nav").replaceChildren();
  document.getElementById("app").replaceChildren(el("div",{class:"card stack"}, el("h1",{text:"Enter the key"}),
    el("p",{class:"small muted",text:"Reading Quest is private. Paste the device link or access key once, and this device will remember it."}),
    el("form",{class:"stack",onsubmit:async(e)=>{ e.preventDefault(); const f=e.target, b=f.querySelector("button"); b.disabled=true; const err=await connectWith(new FormData(f).get("link")); b.disabled=false; if(err){ toast(err); return; } document.activeElement.blur(); toast("This device is linked"); run(); }},
      el("div",{class:"field"}, el("label",{for:"link-in",text:"Device link or access key"}), el("input",{id:"link-in",name:"link",type:"password",autocomplete:"off",required:true})),
      el("div",{}, el("button",{class:"btn primary",type:"submit"},"Open Reading Quest")))));
  if(msg) toast(msg);
}
function linkCard(){
  const c = el("div",{class:"card stack"}, el("h2",{text:"Linked devices"}));
  ap(c, el("p",{class:"small muted",text:"Progress is shared between every linked device, so you can open this page on your phone or laptop to see how he is doing. Copy the device link and open it there, or paste it into the app in the Dock. Keep the link private: it lets anyone who has it see and change his progress."}),
    el("span",{id:"sync",class:"sync"}),
    el("div",{class:"row"},
      el("button",{class:"btn primary",id:"copy-link",onclick:()=>{ const u=makeLink(link), b=document.getElementById("link-out"); b.value=u; b.hidden=false; b.select(); navigator.clipboard.writeText(u).then(()=>toast("Device link copied")).catch(()=>toast("Copy the link below")); }},"Copy device link"),
      el("button",{class:"btn",onclick:async()=>{ await syncNow(); toast(syncError?syncText():"Up to date"); }},"Sync now"),
      el("button",{class:"btn danger",onclick:(e)=>{ if(!e.target.dataset.arm){ e.target.dataset.arm="1"; e.target.textContent="Tap again to unlink"; return; } unlink(); }},"Unlink this device")),
    el("input",{id:"link-out",hidden:true,readonly:true,"aria-label":"Device link"}));
  return c;
}
function dockCard(){
  const app = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
  return el("div",{class:"card stack"}, el("h2",{text:"Reading Quest in the Dock"}),
    el("p",{class:"small muted",text: app ? "This is the installed app. To add it for another Mac user, log in as that user, open the address below in Safari and choose File, then Add to Dock." : "On the Mac, open the address below in Safari and choose File, then Add to Dock. Then open it from the Dock and paste the device link in its Parent tab. Repeat for each Mac user who needs it."}),
    el("p",{class:"small",text:appUrl()}));
}

/* ---------- boot ---------- */
const LOGO_SVG = '<svg viewBox="0 0 64 64" aria-hidden="true"><rect x="8" y="12" width="48" height="40" rx="6" fill="var(--accent-soft)"/><path d="M32 18c-5-4-12-4-18-2v30c6-2 13-2 18 2 5-4 12-4 18-2V16c-6-2-13-2-18 2z" fill="var(--accent)"/><path d="M32 18v30" stroke="var(--accent-ink)" stroke-width="2"/><circle cx="46" cy="14" r="6" fill="var(--amber)"/></svg>';
/* ---------- content: passages and words live in the private repository and are kept here for offline use ---------- */
const CONTENT_KEY = "readingQuest.content";
let content = null, appCode = null, lastCheck = 0, running = false;
function useContent(c){ const p = JSON.parse(c.p), w = JSON.parse(c.w); if(!Array.isArray(p) || !p.length || !Array.isArray(w)) throw new Error("The passages could not be read"); PASSAGES = p; BANK = w; content = c; }
async function loadContent(l){
  const get = async f=>{
    let r; try{ r = await gh(l, "/contents/data/"+f, {}, "application/vnd.github.raw+json"); }catch(e){ throw new Error("No internet. Try again when connected"); }
    if(!r.ok) throw new Error(r.status===401||r.status===403||r.status===404 ? "That key cannot read the passages" : "GitHub answered "+r.status); return r.text(); };
  const [p,w] = await Promise.all([get("passages.json"), get("words.json")]);
  const had = content; if(had && had.p===p && had.w===w) return;
  useContent({p,w}); try{ localStorage.setItem(CONTENT_KEY, JSON.stringify(content)); }catch(e){}
  if(had && running){ toast("New passages and words have arrived"); refreshView(); }
}
async function checkApp(){
  const r = await fetch("app.js",{cache:"no-cache"}); if(!r.ok) return; const code = await r.text();
  if(appCode===null) appCode = code;
  else if(code!==appCode && idle()){ if(meta.dirty) await syncNow(); location.reload(); }
}
function refreshAll(){ lastCheck = Date.now(); checkApp().catch(()=>{}); if(link) loadPacks(link); return link ? loadContent(link).catch(()=>{}) : Promise.resolve(); }
function wake(){
  if(!link || document.visibilityState!=="visible") return;
  syncNow();
  if(Date.now()-lastCheck>10*60000) refreshAll();
  if(view.name==="home") refreshView();         /* a new day may have started while the app stayed open */
}
function run(){
  if(link) loadPacks(link);
  render(); if(running) return; running = true;
  document.addEventListener("visibilitychange", ()=>{ if(document.visibilityState==="hidden") flush(); else wake(); });
  window.addEventListener("focus", wake); window.addEventListener("online", syncNow);
  setInterval(wake, 60000);
}
async function start(){
  loadLocal(); readLink();
  if("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(()=>{});
  try{ if(navigator.storage && navigator.storage.persist) navigator.storage.persist(); }catch(e){}
  try{ config = await fetch("config.json").then(r=>r.json()); }catch(e){}
  if(location.hash.startsWith("#link=")){
    const h = location.hash; history.replaceState(null,"",location.pathname);
    const err = await connectWith(h); if(err && !link) return lockScreen(err);
    toast(err || "This device is linked");
  }
  if(!link) return lockScreen();
  if(!content) try{ useContent(JSON.parse(localStorage.getItem(CONTENT_KEY))); }catch(e){}
  /* read the shared progress before planning today, so every device shows the same plan */
  const wait = p=>Promise.race([p, new Promise(r=>setTimeout(r,5000))]);
  await wait(Promise.all([syncNow(), refreshAll()]));
  if(!content) try{ await loadContent(link); }catch(e){ return lockScreen(e.message); }
  run();
}
document.addEventListener("DOMContentLoaded", start);
})();
