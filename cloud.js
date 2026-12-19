const WOD_CLOUD_URL = "https://dddexhvfznujswnptmha.supabase.co";
const WOD_CLOUD_KEY = "sb_publishable_uupAyjhotytiMUNNczobaw_PpRtsOx6";
"use strict";
// The publishable key is intentionally public. Every record is protected by RLS.
(() => {
const SESSION="wod-cloud-session-v1", CACHE="wod-cloud-cache-v1:";
const RECOVERY_URL="https://damaari-arch.github.io/wod-trainer/";
const clone=x=>JSON.parse(JSON.stringify(x));
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==="object"?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const eq=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
const get=(k,fallback)=>{try{return JSON.parse(localStorage.getItem(k))??fallback}catch{return fallback}};
const set=(k,v)=>{try{if(v===null)localStorage.removeItem(k);else localStorage.setItem(k,JSON.stringify(v));return true}catch{return false}};
const fresh=()=>({workouts:clone(seed),history:[],favs:[],active:null,sound:true,audioMode:"mix",audioVolume:50,wod300Added:true});
const snapshot=s=>({workouts:clone(s.workouts),history:clone(s.history),favs:clone(s.favs),audioMode:s.audioMode,audioVolume:s.audioVolume,wod300Added:true});
const defaults=snapshot(fresh());
const valid=s=>s&&Array.isArray(s.workouts)&&Array.isArray(s.history)&&Array.isArray(s.favs)&&s.workouts.every(x=>x&&typeof x.id==="string"&&Array.isArray(x.moves))&&s.history.every(x=>x&&typeof x.id==="string"&&x.w&&Array.isArray(x.w.moves))&&["mix","duck","silent"].includes(s.audioMode)&&Number.isFinite(s.audioVolume);
let session=get(SESSION,null),account=null,base=null,revision=null,busy=false,timer=null,paused=false,conflict=null,notice="Local mode · sign in for sync",retryAt=0,refreshPromise=null,recovery=null;
function status(t){notice=t;updateUI()}
function updateUI(){
 const btn=$("cloudAccount");if(btn){btn.textContent=account?"Account ✓":"Account";btn.title=notice;btn.setAttribute("aria-label",notice)}
 const foot=document.querySelector(".sidefoot");if(foot)foot.textContent="V1.3 · "+(account?(paused?"Sync paused":busy?"Syncing":notice.startsWith("Synced")?"Cloud synced":"Local cache"):"Local history");
 const el=$("cloudStatus");if(el)el.textContent=notice;
 const signed=$("cloudSigned");if(signed)signed.textContent=account?session?.user?.email||"Signed in":"Not signed in";
 for(const id of ["cloudSignIn","cloudSignOut","cloudSync","cloudUseRemote","cloudKeepLocal","cloudForgot"]){const b=$(id);if(b)b.disabled=busy||!!state.active}
 const reset=$("cloudReset");if(reset)reset.disabled=busy;
}
function saveCache(){if(!account)return false;const ok=set(CACHE+account,{local:state,base,revision});if(!ok)status("Local storage unavailable. Keep this tab open and export a backup.");return ok}
function persist(){if(!account)return false;saveCache();queue();return true}
function queue(){if(!account||!session||paused)return;clearTimeout(timer);timer=setTimeout(sync,700)}
function loadAccount(s,importGuest){
 const id=s.user?.id;if(!id)throw Error("Invalid sign-in response");
 const guest=clone(state),saved=get(CACHE+id,null);
 account=id;session=s;base=saved&&valid(saved.base)?ensure300(saved.base):clone(defaults);revision=saved?.revision??null;
 state=saved&&valid(saved.local)?ensure300(saved.local):fresh();
 if(importGuest&&!saved&&valid(guest)&&!eq(snapshot(guest),defaults)){
   // A device's guest data stays independently recoverable.
   if(confirm("Import this browser's local workouts, results and settings into your WOD account? Your guest data will also be retained."))state={...clone(guest),active:null};
 }
 page=state.active?"active":"library";saveCache();render();if(state.active?.running||state.active?.countdownUntil)keepAwake();
}
function switchGuest(){account=null;base=null;revision=null;paused=false;conflict=null;state=get(key,fresh());if(!valid(state))state=fresh();ensure300(state);page=state.active?"active":"library";render();if(state.active?.running||state.active?.countdownUntil)keepAwake();status("Signed out · local guest history")}
async function request(path,method="GET",body,token,prefer){
 const headers={apikey:WOD_CLOUD_KEY,"Content-Type":"application/json"};if(token)headers.Authorization="Bearer "+token;if(prefer)headers.Prefer=prefer;
 const r=await fetch(WOD_CLOUD_URL+path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})});
 const raw=await r.text();let data;try{data=JSON.parse(raw)}catch{data=raw}
 if(!r.ok){const e=Error(data?.msg||data?.message||data?.error_description||"Request failed ("+r.status+")");e.status=r.status;throw e}return data;
}
function saveSession(s){session=s;set(SESSION,s)}
async function token(){
 if(!session)throw Error("Sign in again.");
 if(session.expires_at*1000>Date.now()+60000)return session.access_token;
 if(!refreshPromise)refreshPromise=(async()=>{
  const refresh=async()=>{const current=get(SESSION,null);if(current?.user?.id===account&&current.expires_at*1000>Date.now()+60000){session=current;return current.access_token}
   if(current?.user?.id===account)session=current;
   const s=await request("/auth/v1/token?grant_type=refresh_token","POST",{refresh_token:session.refresh_token});
   if(s.user?.id!==account)throw Error("Account changed. Sign in again.");
   saveSession(s);return s.access_token};
  try{return navigator.locks?await navigator.locks.request("wod-cloud-refresh",refresh):await refresh()}
  catch(e){if([400,401,403].includes(e.status)){saveCache();saveSession(null);paused=true;status("Session expired. Sign in again to resume; this device's account cache is retained.");}throw e}
  finally{refreshPromise=null}
 })();return refreshPromise;
}
async function fetchRow(){const t=await token();const rows=await request("/rest/v1/wod_user_state?user_id=eq."+encodeURIComponent(account)+"&select=state,revision","GET",undefined,t);return rows[0]??null}
async function writeRow(s,expected){const t=await token();let result;const id=account;
 if(expected===null){try{result=await request("/rest/v1/wod_user_state","POST",{user_id:id,state:s,revision:1},t,"return=representation")}catch(e){if(e.status===409)return null;throw e}}
 else result=await request("/rest/v1/wod_user_state?user_id=eq."+encodeURIComponent(id)+"&revision=eq."+expected,"PATCH",{state:s,revision:expected+1,updated_at:new Date().toISOString()},t,"return=representation");
 return result?.[0]??null;
}
// Three-way merge: independent changes combine; concurrent edits to the same item require a choice.
function merge3(b,l,r,prefer){
 const conflicts=[];
 function value(bv,lv,rv,label){if(eq(lv,bv))return rv;if(eq(rv,bv)||eq(lv,rv))return lv;conflicts.push(label);return prefer==="local"?lv:rv}
 function list(name){
  const bm=new Map(b[name].map(x=>[x.id,x])),lm=new Map(l[name].map(x=>[x.id,x])),rm=new Map(r[name].map(x=>[x.id,x]));
  const ids=[...new Set([...l[name].map(x=>x.id),...r[name].map(x=>x.id),...b[name].map(x=>x.id)])], out=[];
  for(const id of ids){const v=value(bm.get(id),lm.get(id),rm.get(id),name+": "+(lm.get(id)?.name||rm.get(id)?.name||lm.get(id)?.w?.name||rm.get(id)?.w?.name||id));if(v!==undefined)out.push(v)}
  if(name==="history")out.sort((a,b)=>String(b.date).localeCompare(String(a.date)));
  else if(eq(l[name],b[name]))out.sort((a,b)=>r[name].findIndex(x=>x.id===a.id)-r[name].findIndex(x=>x.id===b.id));
  return out
 }
 const favs=[...new Set([...b.favs,...l.favs,...r.favs])].filter(id=>value(b.favs.includes(id),l.favs.includes(id),r.favs.includes(id),"favorite "+id));
 const result={workouts:list("workouts"),history:list("history"),favs,audioMode:value(b.audioMode,l.audioMode,r.audioMode,"alert mode"),audioVolume:value(b.audioVolume,l.audioVolume,r.audioVolume,"alert volume"),wod300Added:true};
 result.favs=result.favs.filter(id=>result.workouts.some(w=>w.id===id));return {result,conflicts};
}
function accept(s,rev){const changed=!eq(snapshot(state),s);state={...state,...clone(s),sound:s.audioMode!=="silent"};base=clone(s);revision=rev;saveCache();if(changed&&!state.active)render();}
async function sync(choice){
 if(!account||!session||busy||state.active||(!choice&&paused)||Date.now()<retryAt)return;if(!navigator.onLine){status("Offline · local data retained");return;}
 busy=true;updateUI();status("Synchronizing…");
 try{
  for(let attempt=0;attempt<3;attempt++){
   const row=await fetchRow();if(state.active)return;
   const local=snapshot(state);
   if(row&&!valid(row.state))throw Error("Cloud data format is invalid. Local data preserved.");
   if(!row&&revision!==null)throw Error("The cloud record is missing. Local data preserved; please contact support.");
   const remote=row?ensure300(clone(row.state)):clone(defaults);
   const {result,conflicts}=merge3(base||defaults,local,remote,choice);
   if(conflicts.length&&!choice){paused=true;conflict=conflicts;status("Sync paused: both devices changed "+conflicts.join(", ")+". Open Account to resolve.");return}
   // If account creates an active timer or mutates state during the network request,
   // keep its latest changes and merge them on the next sync.
   let saved=row;
   if(!row||!eq(result,row.state)){saved=await writeRow(result,row?.revision??null);if(!saved)continue}
   const latest=snapshot(state);
   if(!eq(latest,local)){
    const delta=merge3(local,latest,result,"local").result;
    state={...state,...clone(delta),sound:delta.audioMode!=="silent"};base=clone(result);revision=saved.revision;saveCache();paused=false;conflict=null;queue();status("Saved; syncing latest edits…");return
   }
   accept(result,saved.revision);paused=false;conflict=null;status("Synced · "+new Date().toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"}));return
  } throw Error("Another device saved repeatedly. Try Sync now.");
 }catch(e){retryAt=Date.now()+5000;status("Sync unavailable: "+e.message+" · local data retained")}
 finally{busy=false;updateUI();if($("cloudStatus"))drawAccount()}
}
async function signIn(e){
 e?.preventDefault();if(busy||state.active||recovery)return;
 const email=$("cloudEmail").value.trim(),password=$("cloudPassword").value;if(!email||!password)return;
 busy=true;updateUI();status("Signing in…");
 try{const s=await request("/auth/v1/token?grant_type=password","POST",{email,password});if(!s.access_token||!s.user?.id)throw Error("Sign in did not return an account.");
  if(account&&account!==s.user.id){saveCache();switchGuest()}
  saveSession(s);if(account!==s.user.id)loadAccount(s,true);paused=false;conflict=null;retryAt=0;status("Signed in · connecting…");
 }catch(e){status("Sign-in failed: "+e.message)}
 finally{busy=false;if($("cloudPassword"))$("cloudPassword").value="";drawAccount()}
 if(account&&session)sync();
}
async function forgotPassword(){
 if(busy||session||recovery)return;
 const email=$("cloudEmail").value.trim();
 if(!email||!$("cloudEmail").checkValidity()){status("Enter your registered email address first.");$("cloudEmail").focus();return}
 busy=true;updateUI();status("Requesting password recovery…");
 try{
  await request("/auth/v1/recover?redirect_to="+encodeURIComponent(RECOVERY_URL),"POST",{email});
  status("If the account is eligible, a recovery email will arrive shortly. Check your spam folder.");
 }catch(e){status("Password recovery request failed: "+e.message)}
 finally{busy=false;updateUI()}
}
async function resetPassword(e){
 e.preventDefault();if(busy||!recovery)return;
 const password=$("cloudNewPassword").value,confirmPassword=$("cloudConfirmPassword").value;
 if(password.length<8||password!==confirmPassword){status("Use at least 8 characters and enter the same password twice.");return}
 busy=true;updateUI();status("Updating password…");
 try{
  await request("/auth/v1/user","PUT",{password},recovery.access_token);
  try{await request("/auth/v1/logout?scope=local","POST",undefined,recovery.access_token)}catch{}
  recovery=null;saveSession(null);status("Password updated. Sign in with your new password in either app.");drawAccount();
 }catch(e){status("Password update failed: "+e.message)}
 finally{busy=false;for(const id of ["cloudNewPassword","cloudConfirmPassword"])if($(id))$(id).value="";updateUI()}
}
function drawRecovery(){
 $("cloudPanel").innerHTML='<h2>Reset password</h2><p class="small" id="cloudRecoveryEmail"></p><div class="cloud-status" id="cloudStatus" role="status"></div><form id="cloudResetForm"><label for="cloudNewPassword">New password</label><input type="password" autocomplete="new-password" id="cloudNewPassword" minlength="8" required><label for="cloudConfirmPassword">Confirm password</label><input type="password" autocomplete="new-password" id="cloudConfirmPassword" minlength="8" required><div class="cloud-buttons"><button class="primary" id="cloudReset" type="submit">Update password</button><button class="secondary" id="cloudCancelReset" type="button">Cancel</button></div></form><p class="small">This changes the shared login for WOD Trainer and HIIT Timer. Your workout data is not changed.</p>';
 $("cloudRecoveryEmail").textContent=recovery.email||"Verified recovery account";
 $("cloudResetForm").addEventListener("submit",resetPassword);
 $("cloudCancelReset").addEventListener("click",()=>{if(busy)return;recovery=null;status("Password recovery canceled. Request a new link if needed.");drawAccount()});
 updateUI()
}
async function initializeAuth(){
 const hash=new URLSearchParams(location.hash.slice(1)),query=new URLSearchParams(location.search);
 const access=hash.get("access_token"),type=hash.get("type");
 if(access||type==="recovery"||hash.has("error")||query.has("error")){
  history.replaceState(null,"",location.pathname);
  saveSession(null);
  if(type==="recovery"&&access&&!hash.has("error")&&!query.has("error")){
   busy=true;status("Verifying password recovery link…");openAccount();
   try{const user=await request("/auth/v1/user","GET",undefined,access);if(!user?.id)throw Error("Invalid recovery user");recovery={access_token:access,email:user.email};status("Enter and confirm your new password.")}
   catch{status("Recovery link is invalid or expired. Request a new link.")}
   finally{busy=false;drawAccount()}
   return;
  }
  status("Email recovery link is invalid or expired. Request a new link.");openAccount();return
 }
 if(session?.user?.id){try{loadAccount(session,false);status("Connecting to cloud…");sync()}catch{saveSession(null);switchGuest()}}
}
async function signOut(){
 if(busy||state.active)return;
 if(!confirm("Sign out? Your synced data and this device's account cache will be retained; guest mode uses a separate local library."))return;
 busy=true;clearTimeout(timer);saveCache();try{if(session)await request("/auth/v1/logout?scope=local","POST",undefined,await token())}catch{}
 saveSession(null);switchGuest();busy=false;drawAccount()
}
function drawAccount(){
 if(!$("cloudPanel"))return;if(recovery){drawRecovery();return}
 $("cloudPanel").innerHTML='<h2>Cloud account</h2><div class="cloud-status" id="cloudSigned"></div><div class="cloud-status" id="cloudStatus" role="status"></div>'+
 (account&&session?'<div class="cloud-buttons"><button class="primary" id="cloudSync">Sync now</button><button class="secondary" id="cloudSignOut">Sign out</button></div>':
 '<form id="cloudForm"><label for="cloudEmail">Email</label><input id="cloudEmail" type="email" autocomplete="username" required><label for="cloudPassword">Password</label><input id="cloudPassword" type="password" autocomplete="current-password" required><div class="cloud-buttons"><button class="primary" id="cloudSignIn" type="submit">Sign in</button><button class="secondary" id="cloudForgot" type="button">Forgot password</button>'+(account?'<button class="secondary" id="cloudSignOut" type="button">Sign out locally</button>':'')+'</div></form><p class="small">Use your existing HIIT Timer email and password. A password reset applies to both apps.</p>')+
 (conflict?'<p class="small">Resolve overlapping changes only. Nonconflicting changes will be merged.</p><div class="cloud-buttons"><button class="secondary" id="cloudUseRemote">Use cloud changes</button><button class="secondary" id="cloudKeepLocal">Use this device changes</button></div>':'')+
 '<p class="small">Templates, favorites, results and alert preferences sync. The active timer remains on this device. '+(state.active?'Finish or discard the active session before syncing or switching accounts.':'')+'</p><div class="modalfooter"><button class="secondary" data-cancel>Close</button></div>';
 $("cloudForm")?.addEventListener("submit",signIn);
 $("cloudForgot")?.addEventListener("click",forgotPassword);
 $("cloudSignOut")?.addEventListener("click",signOut);
 $("cloudSync")?.addEventListener("click",()=>{retryAt=0;if(!conflict){paused=false;sync()}else status("Select how to resolve the conflicting changes.")});
 $("cloudUseRemote")?.addEventListener("click",()=>{if(confirm("Use cloud changes for conflicting items? Independent local changes are retained.")){set(CACHE+account+":backup",state);retryAt=0;sync("remote")}});
 $("cloudKeepLocal")?.addEventListener("click",()=>{if(confirm("Use this device's changes for conflicting items? Independent cloud changes are retained.")){set(CACHE+account+":backup",state);retryAt=0;sync("local")}});
 updateUI()
}
function openAccount(){if($("modal").open)return;$("modalContent").innerHTML='<section class="cloud-panel" id="cloudPanel"></section>';drawAccount();$("modal").showModal()}
$("cloudAccount").addEventListener("click",openAccount);
window.wodCloud={persist};
initializeAuth();
window.addEventListener("online",()=>{retryAt=0;sync()});
document.addEventListener("visibilitychange",()=>{if(!document.hidden){retryAt=0;sync()}});
window.addEventListener("focus",()=>{if(!$("modal").open)sync()});
setInterval(()=>{if(!document.hidden)sync()},30000);
})();
