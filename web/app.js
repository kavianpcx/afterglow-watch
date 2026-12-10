'use strict';
const $=id=>document.getElementById(id);
const video=$('video'), seek=$('seek'), input=$('message'), stage=$('stage');
const codePattern=/^[A-Z2-7]{13}$/;
const roomKey='afterglow-room', nameKey='afterglow-name', volumeKey='afterglow-volume';
let session=null, snapshot=null, mediaVersion=null, offset=0, sampled=false, timer, epoch=0;
let upload=null, flight=null, sending=false, scrub=false, blocked=false, playPending=false, controlBusy=false;
let mediaActionBusy=false, removeVersion=null;
let seenProposal=null, toastTimer=null, finishReport=null;
const skipButtons=[$('skipBack'),$('skipForward')];
let skipDeltas=[],skipping=false;
let messageIDs='', memberIDs='', dragDepth=0, lastRevision=null;
const locationParams=new URL(location.href).searchParams;
const rawInvite=(locationParams.get('room')||'').trim().toUpperCase();
const linkedCode=codePattern.test(rawInvite)?rawInvite:'';
const nativeEntry=locationParams.get('connect')==='1';
const directTypes=new Set(['mp4','webm']);
let config={mode:'checking',directAllowed:false,serverURL:null,extensions:['mp4','webm'],conversion:false,maxUploadBytes:null};
let entering=false, initializing=false;
function lanHost(host){
  if(host==='localhost'||host==='[::1]'||/^\[(?:fc|fd)[0-9a-f]{2}:/.test(host))return true;
  const octets=host.split('.').map(Number);
  if(octets.length!==4||octets.some(x=>!Number.isInteger(x)||x<0||x>255))return false;
  return [10,127].includes(octets[0])||octets[0]===192&&octets[1]===168||octets[0]===172&&octets[1]>=16&&octets[1]<=31;
}
function safeServerURL(raw){
  const u=new URL(raw);
  if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.search||u.hash||u.pathname!=='/')throw Error('Use an HTTP or HTTPS server address without login details or a page path.');
  if(u.protocol==='http:'&&!lanHost(u.hostname))throw Error('Use HTTPS outside your local network.');
  return new URL('/',u.origin);
}
function lobbyURL(room=''){
  const u=new URL('/',location.origin);
  if(nativeEntry)u.searchParams.set('connect','1');
  if(room)u.searchParams.set('room',room);
  return u;
}
function sessionRecord(){
  const {code,id,name,host,defaultRoom,serverURL}=session;
  return {code,id,name,host,defaultRoom,serverURL};
}
function bytesTitle(bytes){
  if(bytes<2**20)return Math.max(1,Math.ceil(bytes/2**10))+' KiB';
  if(bytes>=2**30)return (bytes/2**30).toLocaleString(undefined,{maximumFractionDigits:2})+' GiB';
  return Math.round(bytes/2**20)+' MiB';
}
function paintFormats(){
  $('file').accept=config.extensions.map(ext=>'.'+ext).join(',');
  $('formatPanel').hidden=!canOfferVideo();
  $('optimizeWrap').hidden=!config.conversion;
  const types=config.extensions.map(ext=>ext.toUpperCase()).join(', ');
  $('formatHint').textContent='Supported files: '+types+(config.maxUploadBytes?' · up to '+bytesTitle(config.maxUploadBytes):'')+'.'+(config.conversion?' Other formats on this list are converted automatically.':'');
  if(session?.host)$('emptyText').textContent='Drop a video here or choose a supported file.';
}
async function loadConfig(){
  const result=await request('/api/config');
  const mode=result.roomMode==='shared'?'shared':result.roomMode==='direct'||result.roomMode==null&&result.directRoom===true?'direct':null;
  if(!mode)throw Error('This address did not report an Lanowatch room mode. Confirm the server URL.');
  config.mode=mode;config.directAllowed=mode==='direct'&&result.directRoom===true;
  config.serverURL=typeof result.serverURL==='string'?result.serverURL:null;
  const extensions=Array.isArray(result.extensions)?result.extensions.filter(ext=>typeof ext==='string'&&/^[a-z0-9]{2,6}$/.test(ext)).slice(0,35):[];
  if(extensions.length)config.extensions=[...new Set(extensions)];
  config.conversion=result.conversion===true;
  config.maxUploadBytes=Number.isSafeInteger(result.maxUploadBytes)&&result.maxUploadBytes>0?result.maxUploadBytes:null;
  paintFormats();
}
function renderLobby(){
  const shared=config.mode==='shared',direct=config.mode==='direct',available=shared||config.directAllowed;
  document.documentElement.toggleAttribute('data-native-shared',nativeEntry&&shared);
  $('roomForm').hidden=!available;
  $('sharedEntry').hidden=!shared;
  $('enter').hidden=!direct;
  $('enter').disabled=entering||initializing||!config.directAllowed;
  $('retryConfig').hidden=config.mode!=='failed'&&!(direct&&!config.directAllowed);
  if(shared){
    $('joinTitle').textContent='Choose a screening room';
    $('joinHint').textContent='Create a private room, or enter a code from a friend on this server.';
  }else if(direct&&config.directAllowed){
    $('joinTitle').textContent='Join the screening';
    $('joinHint').textContent='Enter this server’s screening with an optional display name.';
  }else{
    $('joinTitle').textContent='Connect to the screening';
    $('joinHint').textContent=initializing?'Checking how this Lanowatch server welcomes guests.':'Confirm the server address and try again.';
  }
}
async function initialize({autoConnect=nativeEntry}={}){
  if(initializing||session||entering)return;
  initializing=true;config.mode='checking';config.directAllowed=false;notice('');status('Checking server…','retry');renderLobby();
  try{await loadConfig();}
  catch(err){config.mode='failed';config.directAllowed=false;notice(errorText(err));}
  finally{initializing=false;renderLobby();}
  if(config.mode==='failed'){status('Not connected','offline');return;}
  if(config.mode==='direct'){
    // A code-bearing link is never an alternate way into a Direct server.
    $('joinCode').value='';$('codeHelp').hidden=true;
    history.replaceState(null,'',lobbyURL());
  }else if(linkedCode&&!$('joinCode').value){
    $('joinCode').value=linkedCode;
    $('codeHelp').textContent='This link filled in the room code. Confirm the code and select Join room.';
    $('codeHelp').hidden=false;
  }
  try{
    const prior=JSON.parse(stored(roomKey));
    if(prior&&(config.mode==='shared'?linkedCode&&prior.code===linkedCode&&!prior.defaultRoom:config.directAllowed&&prior.defaultRoom===true))applyMembership(prior);
  }catch{save(roomKey,null);}
  if(session)return;
  if(config.mode==='direct'&&!config.directAllowed){
    status('Address unavailable','offline');
    notice('This address is not enabled for Direct joining. Ask your host for their exact CONNECT URL.');
    return;
  }
  status('Self-hosted');
  if(config.mode==='shared'&&rawInvite&&!linkedCode)notice('This invite has an invalid code. Enter a valid code or create a room.');
  if(autoConnect&&config.directAllowed)enterRoom('/api/connect',true);
}
const stored=(key)=>{try{return sessionStorage.getItem(key);}catch{return null;}};
const save=(key,value)=>{try{if(value==null)sessionStorage.removeItem(key);else sessionStorage.setItem(key,value);}catch{}};
const status=(text,kind='')=>{$('connection').textContent=text;$('connectionDot').className=kind;};
const notice=(text)=>{(session?$('roomNotice'):$('lobbyNotice')).textContent=text;};
const path=()=>'/api/rooms/'+encodeURIComponent(session.code);
const format=t=>!Number.isFinite(t)?'0:00':(t>=3600?Math.floor(t/3600)+':':'')+String(Math.floor(t/60)%60).padStart(t>=3600?2:1,'0')+':'+String(Math.floor(t)%60).padStart(2,'0');
const errorText=e=>(e instanceof TypeError||e.name==='TimeoutError'||e.name==='AbortError')?'Could not reach this server. Check your connection.':e.message;

async function request(url,method='GET',body,signal){
  const res=await fetch(url,{method,signal:signal||AbortSignal.timeout(7000),credentials:'same-origin',cache:'no-store',headers:body!==undefined?{'Content-Type':'application/json'}:{},body:body===undefined?undefined:JSON.stringify(body)});
  const payload=await res.json().catch(()=>({}));
  if(!res.ok){const e=new Error(typeof payload.error==='string'&&payload.error?payload.error:'Server request failed ('+res.status+').');e.status=res.status;throw e;}
  return payload;
}
function applyMembership(joined){
  if(!joined||!codePattern.test(joined.code)||typeof joined.name!=='string'||(joined.defaultRoom?config.mode!=='direct':config.mode!=='shared'))throw Error('This server returned a room that does not match its configured mode.');
  epoch++; session=joined; snapshot=null; mediaVersion=null; sampled=false; lastRevision=null; blocked=false; messageIDs=''; memberIDs='';
  save(roomKey,JSON.stringify(sessionRecord()));save(nameKey,joined.name);
  $('lobby').hidden=true;$('room').hidden=false;$('roomMode').textContent=joined.defaultRoom?'SERVER ROOM':'PRIVATE ROOM';$('userLabel').textContent=joined.name+(joined.defaultRoom?' · Room access':joined.host?' · Host':'');
  $('inviteFallback').hidden=true;$('inviteValue').value='';
  $('roomShare').hidden=joined.defaultRoom;
  $('actualRoomCode').value=joined.defaultRoom?'':joined.code;
  input.value='';emojiOpen(false);
  $('optimize').checked=false;paintFormats();paintMediaTools(null);
  $('pickHero').hidden=!joined.host;$('pick').hidden=true;$('placeholder').hidden=false;$('controls').hidden=true;
  $('emptyTitle').textContent=joined.host?'Bring a film to the room':'Nothing on screen yet';
  $('emptyText').textContent=joined.host?'Drop a video here or choose a supported file.':'The host will add a video when they’re ready.';
  document.title='The screening room • Lanowatch';notice(''); status('Joining room…','retry');
  history.replaceState(null,'',lobbyURL(joined.defaultRoom?'':joined.code));
  poll(epoch);
}
function depart(message=''){
  const previousUpload=upload;epoch++;clearTimeout(timer);flight?.abort();flight=null;session=null;snapshot=null;mediaVersion=null;blocked=false;playPending=false;controlBusy=false;sending=false;scrub=false;dragDepth=0;
  previousUpload?.abort();upload=null;mediaActionBusy=false;removeVersion=null;resetMediaTools();skipDeltas=[];skipping=false;skipButtons.forEach(b=>b.disabled=true);stage.classList.remove('drag');save(roomKey,null);
  video.pause();video.removeAttribute('src');video.load();
  $('autoplay').hidden=true;$('uploadBox').hidden=true;$('room').hidden=true;$('lobby').hidden=false;
  $('roomNotice').textContent='';$('lobbyNotice').textContent=message;
  input.value='';emojiOpen(false);$('inviteValue').value='';$('actualRoomCode').value='';
  $('memberCount').textContent='0';$('members').replaceChildren();$('chatLog').replaceChildren();
  $('mediaTitle').textContent='No film queued';$('playStatus').textContent='Waiting for video';$('sceneHint').textContent='Invite your friends while you get settled.';
  document.title='Lanowatch • Watch together';$('name').value=stored(nameKey)||'';
  history.replaceState(null,'',lobbyURL());status('Self-hosted');$('name').focus();
  if(config.mode==='shared'){$('joinCode').value='';$('codeHelp').hidden=true;$('joinCode').removeAttribute('aria-invalid');}
}
async function poll(which){
  if(which!==epoch||!session)return;
  const controller=new AbortController();flight=controller;
  const timeout=setTimeout(()=>controller.abort(),6500);
  let delay=700;
  try{
    const before=Date.now(), next=await request(path()+'/state','GET',undefined,controller.signal);
    if(which!==epoch||flight!==controller)return false;
    const midpoint=(before+Date.now())/2;
    if(Number.isFinite(next.serverTime)){
      const sample=next.serverTime-midpoint;
      offset=(!sampled||Math.abs(sample-offset)>1500)?sample:offset*.8+sample*.2; sampled=true;
    }
    const own=next.members?.find(m=>m.id===session.id);
    if(!own){depart('This session no longer matches the room. Join again to reconnect.');return;}
    if(session.host!==own.host){
      session.host=own.host;
      save(roomKey,JSON.stringify(sessionRecord()));
      $('userLabel').textContent=session.name+(session.defaultRoom?' · Room access':session.host?' · Host':'');
      $('pickHero').hidden=!session.host;
      $('pick').hidden=!session.host||!next.media;
      $('emptyTitle').textContent=session.host?'Bring a film to the room':'Nothing on screen yet';
      $('emptyText').textContent=session.host?'Drop a video here or choose a supported file.':'The host will add a video when they’re ready.';
      paintFormats();

    }
    snapshot=next;applySnapshot(next);
    status('Connected');return true;
  }catch(e){
    if(which!==epoch||flight!==controller)return false;
    if(e.status===401||e.status===403||e.status===404||e.status===410){depart('Your room session ended or you were removed. Join again to reconnect.');return false;}
    status('Reconnecting…','retry');delay=1700;return false;
  }finally{
    clearTimeout(timeout);
    if(flight===controller){
      flight=null;
      if(which===epoch&&session)timer=setTimeout(()=>poll(which),delay);
    }
  }
}
function applySnapshot(state){
  const media=state.media;
  if(media&&media.version!==mediaVersion){
    const src=new URL(media.url,location.origin);
    if(src.origin!==location.origin||src.pathname!==path()+'/media')throw Error('Invalid video source.');
    mediaVersion=media.version;lastRevision=null;blocked=false;skipDeltas=[];skipButtons.forEach(b=>b.disabled=true);
    $('autoplay').hidden=true;video.pause();video.src=src.href;
    $('placeholder').hidden=true;$('controls').hidden=false;$('pick').hidden=!session.host;
    $('mediaTitle').textContent=media.title||'Untitled film';
    $('sceneHint').textContent='Play, pause and seeking are shared. Volume is just yours.';
  }else if(!media&&mediaVersion!==null){
    mediaVersion=null;skipDeltas=[];skipButtons.forEach(b=>b.disabled=true);video.pause();video.removeAttribute('src');video.load();
    $('controls').hidden=true;$('autoplay').hidden=true;$('placeholder').hidden=false;$('pick').hidden=true;
    $('mediaTitle').textContent='No film queued';
    $('playStatus').textContent='Waiting for video';
    $('sceneHint').textContent='Invite your friends while you get settled.';
  }
  paintMediaTools(state);
  synchronize();
  renderMembers(state.members||[]);renderMessages(state.messages||[]);
}
function canOfferVideo(state=snapshot){return !!session&&(state?.mediaPermissions?.offer??(session.defaultRoom||session.host));}
function setText(node,value){if(node.textContent!==value)node.textContent=value;}
function closeRemoval(){removeVersion=null;$('removeConfirm').hidden=true;}
function resetMediaTools(){
  closeRemoval();$('linkForm').reset();
  seenProposal=null;finishReport=null;hideProposalToast();
  $('pendingNotice').hidden=true;setText($('pendingHeading'),'');setText($('pendingDetails'),'');
}
function paintMediaTools(state){
  const media=state?.media, permissions=state?.mediaPermissions||{}, p=state?.mediaPending;
  if(p&&p.id!==seenProposal){
    seenProposal=p.id;
    if(media&&document.fullscreenElement===stage&&!permissions.cancel)showProposalToast(p);
  }
  const offer=canOfferVideo(state), blocked=!!p||!!upload;
  $('formatPanel').hidden=!offer;
  if(!media){
    setText($('emptyTitle'),offer?'Bring a film to the room':'Nothing on screen yet');
    const hostLeft=!!state&&!session?.defaultRoom&&!state.members?.some(member=>member.host);
    setText($('emptyText'),offer?'Drop a video here or choose a supported file.':hostLeft?'The host left. Create a new room to add the first film.':'The host will add a video when they’re ready.');
  }
  $('pickHero').hidden=!offer||!!media;
  $('pickHero').disabled=blocked;
  $('pick').hidden=!offer||!media;$('pick').disabled=blocked;
  setText($('pickLabel'),permissions.remove?'Change video':'Suggest a file');
  $('pick').title=permissions.remove?'The current video plays until the new one is ready':'The current sharer must approve your suggestion';
  $('linkPanel').hidden=!offer||!permissions.links;
  $('linkDisabled').hidden=!offer||permissions.links||!state;
  $('roomSubtitleTools').hidden=!offer||!media||!document.getElementById('captions');
  $('roomCaptionLink').disabled=!permissions.links;
  $('roomCaptionLink').title=permissions.links?'':'Ask the server administrator to enable link import.';
  document.dispatchEvent(new CustomEvent('lanowatch-subtitle-access',{detail:{share:offer&&!!media,links:permissions.links===true}}));
  $('loadLink').disabled=blocked;
  setText($('linkHint'),media&&(permissions.remove||offer)
    ?(permissions.remove?'The current video stays until your new video is ready.':'The current video stays until the sharer approves your suggestion.')
    :'Use a direct video file from a server-approved host, not a web page. The server prepares it once for all viewers.');
  $('removeVideo').hidden=!permissions.remove;
  if(!permissions.remove||media?.version!==removeVersion)closeRemoval();
  $('confirmRemove').disabled=mediaActionBusy;
  $('pendingNotice').hidden=!p;
  if(!p){setText($('pendingHeading'),'');setText($('pendingDetails'),'');return;}
  const queued=p.status==='queued', ready=p.status==='ready', waiting=!queued&&!ready;
  const phase=p.phase==='fetching'?'Fetching video':p.phase==='uploading'?'Uploading video':p.phase==='converting'?'Converting video':'Preparing video';
  const percent=Number.isInteger(p.progress)&&p.progress>=0&&p.progress<=100?p.progress:null;
  setText($('pendingHeading'),queued?'Queued next':ready?'Video suggestion':phase+(percent===null?'…':' · '+percent+'%'));
  const label=p.kind==='link'?'link':'file';
  setText($('pendingDetails'),p.pushedBy+' shared '+p.title+' ('+label+').'+(media?(queued?' It loads paused when this film ends. You can load it sooner.':ready?' The current video stays until approved.':' The current video keeps playing.'):''));
  const bar=$('roomVideoProgress');bar.hidden=!waiting;
  if(percent===null)bar.removeAttribute('value');else bar.value=percent;
  $('approveVideo').hidden=!permissions.decide||!media||waiting&&permissions.cancel;
  $('approveVideo').disabled=waiting||mediaActionBusy;
  setText($('approveVideoLabel'),queued?'Load queued video':'Replace and play');
  $('queueVideo').hidden=!permissions.decide||!media||queued||waiting&&permissions.cancel;
  $('queueVideo').disabled=!ready||mediaActionBusy;
  $('rejectVideo').hidden=!permissions.decide||!media||permissions.cancel;
  $('rejectVideo').disabled=mediaActionBusy;
  $('cancelProposal').hidden=!permissions.cancel;
  $('cancelProposal').disabled=mediaActionBusy;
}
async function mediaDecision(action,id){
  if(!session||!Number.isSafeInteger(id)||mediaActionBusy)return;
  const which=epoch;mediaActionBusy=true;paintMediaTools(snapshot);
  try{
    await request(path()+'/media-decision','POST',{action,id});
    if(which!==epoch)return;
    const finished={queue:'Video queued. It will load paused when this film ends.',approve:'Replacement ready for everyone.',reject:'Suggestion declined. The current video is unchanged.',cancel:'Video preparation canceled.',remove:'The room video was removed.'};
    closeRemoval();notice(finished[action]);clearTimeout(timer);flight?.abort();poll(which);
  }catch(e){if(which===epoch)notice(errorText(e));}
  finally{if(which===epoch){mediaActionBusy=false;paintMediaTools(snapshot);}}
}
$('approveVideo').addEventListener('click',()=>mediaDecision('approve',snapshot?.mediaPending?.id));
$('queueVideo').addEventListener('click',()=>mediaDecision('queue',snapshot?.mediaPending?.id));
$('rejectVideo').addEventListener('click',()=>mediaDecision('reject',snapshot?.mediaPending?.id));
$('cancelProposal').addEventListener('click',()=>mediaDecision('cancel',snapshot?.mediaPending?.id));
$('removeVideo').addEventListener('click',()=>{
  if(!snapshot?.mediaPermissions?.remove)return;
  removeVersion=snapshot.media?.version;$('removeConfirm').hidden=false;$('confirmRemove').focus();
});
$('keepVideo').addEventListener('click',()=>{closeRemoval();$('removeVideo').focus();});
$('confirmRemove').addEventListener('click',()=>mediaDecision('remove',removeVersion));
function hideProposalToast(){
  clearTimeout(toastTimer);toastTimer=null;$('proposalToast').hidden=true;setText($('proposalToastText'),'');
}
function showProposalToast(p){
  hideProposalToast();setText($('proposalToastText'),p.pushedBy+' suggested '+p.title);
  $('proposalToast').hidden=false;toastTimer=setTimeout(hideProposalToast,3200);
}
document.addEventListener('fullscreenchange',()=>{
  const full=document.fullscreenElement===stage;
  document.documentElement.toggleAttribute('data-afg-player-fullscreen',full);
  if(!full)hideProposalToast();
});
function mayAutoLoad(state=snapshot){
  return Boolean(session&&state?.media?.version===mediaVersion&&state.mediaPending?.status==='queued'&&
    state.mediaPermissions?.decide&&state.mediaPermissions?.remove&&state.playback?.playing);
}
function reportEnded(event){
  if(!event.isTrusted||!mayAutoLoad()||!video.ended||video.seeking||!Number.isFinite(video.duration)||
     video.duration<=0||Math.abs(video.duration-video.currentTime)>.35)return;
  const source=new URL(snapshot.media.url,location.origin).href;
  if(video.currentSrc!==source)return;
  const report={epoch,source,version:mediaVersion,revision:snapshot.playback.revision,id:snapshot.mediaPending.id,
    position:video.currentTime,duration:video.duration};
  if(finishReport?.epoch===report.epoch&&finishReport.version===report.version&&finishReport.revision===report.revision&&finishReport.id===report.id)return;
  finishReport=report;sendEndReport(report,0);
}
function sameEndReport(report){
  return finishReport===report&&epoch===report.epoch&&mayAutoLoad()&&
    snapshot.playback.revision===report.revision&&mediaVersion===report.version&&
    snapshot.mediaPending.id===report.id&&video.ended&&video.currentSrc===report.source;
}
async function sendEndReport(report,attempt){
  if(!sameEndReport(report))return;
  try{
    await request(path()+'/media-decision','POST',{action:'finished',id:report.id,version:report.version,
      revision:report.revision,position:report.position,duration:report.duration});
    if(epoch===report.epoch){clearTimeout(timer);flight?.abort();poll(report.epoch);}
  }catch(e){
    // A lost response may have applied the command already. Refresh state
    // and only retry the same ended event if its complete fence still holds.
    if(!sameEndReport(report))return;
    if(epoch===report.epoch){clearTimeout(timer);flight?.abort();await poll(report.epoch);}
    if(attempt<2&&sameEndReport(report)&&(!e.status||e.status===409||e.status>=500)){
      setTimeout(()=>sendEndReport(report,attempt+1),500*(attempt+1));
    }
  }
}
video.addEventListener('ended',reportEnded);
function wantTime(){
  const p=snapshot?.playback;if(!p)return 0;
  const elapsed=p.playing?Math.max(0,(Date.now()+offset-p.updatedAt)/1000):0;
  const position=Math.max(0,(Number(p.position)||0)+elapsed);
  return Number.isFinite(video.duration)?Math.min(position,video.duration):position;
}
function tryPlay(){
  if(playPending||blocked)return;
  playPending=true;const which=epoch,version=mediaVersion;
  video.play().then(()=>{if(which===epoch&&version===mediaVersion)$('autoplay').hidden=true;}).catch(e=>{
    if(which!==epoch||version!==mediaVersion)return;
    if(e.name==='NotAllowedError'){blocked=true;$('autoplay').hidden=false;}
  }).finally(()=>{if(which===epoch)playPending=false;});
}
function synchronize(){
  if(!snapshot?.media||!snapshot?.playback)return;
  const p=snapshot.playback, wanted=wantTime();
  const near=Number.isFinite(video.duration)&&wanted>=video.duration-.50;
  // Don't clamp/seek/pause past the end while an authorized client is
  // waiting for its actual ended event. Other clients can still show Ended.
  const natural=near&&mayAutoLoad()&&!video.ended;
  const ending=near&&(video.ended||!natural&&wanted>=video.duration-.075);
  const on=p.playing&&!ending;
  $('playIcon').setAttribute('href',on?'#pause':'#play');
  $('toggle').setAttribute('aria-label',on?'Pause for everyone':'Play for everyone');
  $('playStatus').textContent=ending?'Film ended':on?(video.readyState<3?'Buffering…':'Playing together'):'Paused together';
  if(!on){$('autoplay').hidden=true;if(!video.paused)video.pause();}
  if(video.readyState<1){if(on&&video.paused)tryPlay();return;}
  if(!video.seeking&&!scrub){
    const drift=wanted-video.currentTime, changed=lastRevision!==p.revision;
    if(!natural&&Math.abs(drift)>((changed||!on)?0.18:0.65))video.currentTime=wanted;
    video.playbackRate=(!on||natural||Math.abs(drift)<.09||Math.abs(drift)>.65)?1:drift>0?1.06:.94;
    lastRevision=p.revision;
  }
  if(on&&video.paused){if(blocked)$('autoplay').hidden=false;else tryPlay();}
  updateTime();
}
function updateTime(){
  if(!scrub){seek.max=Number.isFinite(video.duration)?video.duration:1;seek.value=video.currentTime||0;}
  const t=scrub?Number(seek.value):video.currentTime;
  const now=format(t), total=' / '+format(video.duration);
  $('timeCurrent').textContent=now;$('timeTotal').textContent=total;seek.setAttribute('aria-valuetext',now+total);
  const ready=canSkip();skipButtons.forEach(b=>b.disabled=!ready);
}
function renderMembers(members){
  const manageable=config.mode==='shared'&&session.host;
  const id=JSON.stringify([manageable,members.map(m=>[m.id,m.name,m.host,m.canAddMedia])]);
  if(id===memberIDs)return;
  memberIDs=id;$('memberCount').textContent=String(members.length);
  $('members').replaceChildren(...members.map(m=>{
    const row=document.createElement('li'), label=document.createElement('span');
    const role=session.defaultRoom?'Room access':m.host?'Host':m.canAddMedia?'Contributor':'Observer';
    label.textContent=m.name+' · '+role+(m.id===session.id?' (you)':'');
    row.append(label);
    if(!manageable||m.host||m.id===session.id)return row;

    const actions=document.createElement('details'), menu=document.createElement('summary');
    actions.className='memberActions';
    menu.textContent='⋯'; menu.setAttribute('aria-label','Manage '+m.name);menu.title='Manage '+m.name;
    const permissions=document.createElement('button'), kick=document.createElement('button');
    permissions.className=kick.className='btn neutral';
    permissions.type=kick.type='button';
    permissions.setAttribute('aria-pressed',String(m.canAddMedia===true));
    permissions.textContent=m.canAddMedia?'Revoke media access':'Allow video and subtitles';
    kick.textContent='Kick out';
    permissions.addEventListener('click',()=>update(m.canAddMedia?'revoke':'grant'));
    kick.addEventListener('click',()=>{
      if(kick.dataset.confirm==='true')update('kick');
      else {kick.textContent='Confirm kick';kick.dataset.confirm='true';}
    });
    actions.addEventListener('toggle',()=>{
      if(!actions.open){kick.textContent='Kick out';delete kick.dataset.confirm;}
    });
    async function update(action){
      permissions.disabled=kick.disabled=true;
      const which=epoch;
      try{
        await request(path()+'/member','POST',{memberId:m.id,action});
        if(which!==epoch)return;
        actions.open=false;
        notice(action==='kick'?m.name+' was removed. They can rejoin with the code.':m.name+(action==='grant'?' can now add video and subtitles.':' can no longer add media.'));
        poll(which);
      }catch(e){if(which===epoch)notice(errorText(e));}
      finally{permissions.disabled=kick.disabled=false;}
    }
    actions.append(menu,permissions,kick);row.append(actions);return row;
  }));
}
function renderMessages(messages){
  const ids=JSON.stringify(messages.map(m=>m.id));if(ids===messageIDs)return;messageIDs=ids;
  const log=$('chatLog'), atBottom=log.scrollHeight-log.scrollTop-log.clientHeight<45;
  if(!messages.length){const empty=document.createElement('p');empty.className='quiet';empty.textContent='Say hi while you settle in.';log.replaceChildren(empty);return;}
  const existing=new Map(Array.from(log.children).map(el=>[el.dataset.message,el]));
  const allowed=new Set(messages.map(msg=>String(msg.id)));
  for(const [id,el] of existing)if(!allowed.has(id))el.remove();
  for(const msg of messages){
    const id=String(msg.id);if(existing.has(id))continue;
    const box=document.createElement('article'), b=document.createElement('b'), time=document.createElement('time'), p=document.createElement('p');
    box.className='msg';box.dataset.message=id;b.textContent=msg.name;
    const date=new Date(msg.at);if(!Number.isNaN(date.getTime())){time.dateTime=date.toISOString();time.textContent=date.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});}
    p.textContent=msg.text;box.append(b,time,p);log.append(box);
  }
  if(atBottom)log.scrollTop=log.scrollHeight;
}
async function control(action,position){
  if(!snapshot?.media||!session||controlBusy)return false;
  const which=epoch;controlBusy=true;
  try{
    await request(path()+'/control','POST',{action,position,version:mediaVersion});
    if(which!==epoch)return false;
    // A GET started before the command can contain the old timeline; replace
    // it and settle on server time before committing another relative seek.
    flight?.abort();clearTimeout(timer);
    return await poll(which);
  }catch(e){if(which===epoch){notice(errorText(e));synchronize();}return false;}
  finally{if(which===epoch){controlBusy=false;queueMicrotask(flushSkips);}}
}
function canSkip(){
  return Boolean(session&&snapshot?.media&&snapshot.media.version===mediaVersion&&video.readyState>=1&&Number.isFinite(video.duration)&&video.duration>0);
}
function skipBy(delta){
  if(!canSkip())return;
  if(skipDeltas.length>=24){notice('The player is catching up. Wait a moment before skipping again.');return;}
  skipDeltas.push(delta);flushSkips();
}
async function flushSkips(){
  if(skipping||controlBusy||!skipDeltas.length)return;
  const deltas=skipDeltas;skipDeltas=[];
  if(!canSkip())return;
  const which=epoch,start=wantTime(),end=video.duration;
  const position=deltas.reduce((pos,delta)=>Math.max(0,Math.min(end,pos+delta)),start);
  if(Math.abs(position-start)<1e-5)return;
  skipping=true;
  try{if(!await control('seek',position)&&which===epoch)skipDeltas=[];}
  finally{if(which===epoch){skipping=false;queueMicrotask(flushSkips);}}
}
async function enterRoom(endpoint,defaultRoom,codeField=null){
  if(entering||session||initializing||(defaultRoom?!config.directAllowed:config.mode!=='shared'))return;
  entering=true;let refreshMode=false;
  const buttons=['enter','joinShared','createShared'].map($);
  buttons.forEach(button=>button.disabled=true);notice('Connecting…');
  try{
    const result=await request(endpoint,'POST',{name:$('name').value.trim()});
    applyMembership({...result,defaultRoom});$('invite').focus();
  }catch(err){
    refreshMode=err.status===409;
    if(codeField&&[400,404,410].includes(err.status)){
      codeField.setAttribute('aria-invalid','true');codeField.focus();
    }
    notice(errorText(err));
  }finally{entering=false;buttons.forEach(button=>button.disabled=false);renderLobby();}
  if(refreshMode)await initialize({autoConnect:false});
}
$('roomForm').addEventListener('submit',e=>{
  e.preventDefault();
  if(config.mode==='direct'){enterRoom('/api/connect',true);return;}
  if(config.mode!=='shared')return;
  const field=$('joinCode'),code=field.value.trim().toUpperCase();
  if(!codePattern.test(code)){
    field.setAttribute('aria-invalid','true');notice('Enter the 13-character room code your friend shared.');field.focus();return;
  }
  field.value=code;field.removeAttribute('aria-invalid');
  enterRoom('/api/rooms/'+encodeURIComponent(code)+'/join',false,field);
});
$('joinCode').addEventListener('input',()=>{$('joinCode').removeAttribute('aria-invalid');$('codeHelp').hidden=true;});
for(const id of ['joinCode','name'])$(id).addEventListener('keydown',e=>{
  if(config.mode!=='shared'||e.key!=='Enter'||e.isComposing)return;
  e.preventDefault();if($('joinShared').disabled)return;
  if(id==='name'&&!$('joinCode').value.trim())$('joinCode').focus();
  else $('roomForm').requestSubmit($('joinShared'));
});
$('createShared').addEventListener('click',()=>enterRoom('/api/rooms',false));
$('retryConfig').addEventListener('click',()=>initialize());
$('serverURL').addEventListener('input',()=>{$('serverURL').removeAttribute('aria-invalid');});
$('serverForm').addEventListener('submit',async e=>{
  e.preventDefault();
  try{
    const u=safeServerURL($('serverURL').value.trim());$('serverURL').removeAttribute('aria-invalid');
    if(u.origin!==location.origin)location.assign(u.href);
    else {await initialize({autoConnect:false});if(!$('roomForm').hidden)$('name').focus();}
  }catch(err){
    $('serverURL').setAttribute('aria-invalid','true');$('serverURL').focus();
    notice(err instanceof TypeError?'Enter a valid server address such as https://watch.example.com.':err.message);
  }
});
function canonicalURL(){
  const named=session?.serverURL||config.serverURL;
  if(named)try{const canonical=safeServerURL(named);if(location.protocol!=='https:'||canonical.protocol==='https:')return canonical;}catch{}
  return new URL('/',location.origin);
}
async function copyShare(value,feedback,fallbackLabel){
  const which=epoch;
  try{await navigator.clipboard.writeText(value);if(which===epoch){$('inviteFallback').hidden=true;notice(feedback);}}
  catch{if(which===epoch){
    $('inviteFallbackLabel').textContent=fallbackLabel;$('inviteValue').value=value;
    $('inviteFallback').hidden=false;$('inviteValue').focus();$('inviteValue').select();notice('');
  }}
}
$('invite').addEventListener('click',()=>{
  if(!session)return;
  copyShare(canonicalURL().href,'Server URL copied.','Copy this server URL');
});
$('copyCode').addEventListener('click',()=>{
  if(session&&config.mode==='shared'&&!session.defaultRoom)copyShare(session.code,'Room code copied.','Copy this room code');
});
$('leave').addEventListener('click',async ()=>{
  if(!session)return;const which=epoch;$('leave').disabled=true;
  try{await request(path()+'/leave','POST');}
  catch(e){if(which===epoch&&![401,403,404,410].includes(e.status)){notice('Could not leave the room yet. Check your connection and try again.');return;}}
  finally{$('leave').disabled=false;}
  if(which===epoch)depart();
});
$('toggle').addEventListener('click',()=>{
  if(controlBusy)return;
  const playing=snapshot?.playback?.playing,wanted=wantTime(),ended=Number.isFinite(video.duration)&&wanted>=video.duration-.075;
  if(!playing||ended){blocked=false;tryPlay();control('play',ended?0:wanted);}
  else control('pause',wanted);
});
$('skipBack').addEventListener('click',()=>skipBy(-10));
$('skipForward').addEventListener('click',()=>skipBy(10));
$('enableSound').addEventListener('click',()=>{blocked=false;synchronize();tryPlay();});
seek.addEventListener('input',()=>{scrub=true;updateTime();});
seek.addEventListener('change',()=>{const t=Number(seek.value);scrub=false;control('seek',t);});
seek.addEventListener('blur',()=>{scrub=false;});
const volume=$('volume'), previousVolume=stored(volumeKey), mute=$('mute');
let adjustable=false;
try{
  const original=video.volume, test=original===.42?.57:.42;
  video.volume=test;adjustable=Math.abs(video.volume-test)<.01;video.volume=original;
  if(adjustable&&previousVolume!==null&&Number.isFinite(Number(previousVolume)))video.volume=Math.max(0,Math.min(1,Number(previousVolume)));
}catch{}
volume.hidden=!adjustable;$('deviceVolume').hidden=adjustable;volume.value=String(video.volume);
video.muted=stored('afterglow-muted')==='true';
function updateVolume(){
  const silent=video.muted||video.volume===0;
  $('volumeIcon').setAttribute('href',silent?'#muted':'#speaker');
  const label=silent?'Unmute your video':'Mute your video';mute.setAttribute('aria-label',label);mute.title=label;
}
updateVolume();video.addEventListener('volumechange',updateVolume);
const setVolume=()=>{video.volume=Number(volume.value);if(video.volume>0)video.muted=false;save(volumeKey,volume.value);save('afterglow-muted',String(video.muted));};
volume.addEventListener('input',setVolume);
volume.addEventListener('change',setVolume);
mute.addEventListener('click',()=>{
  if(adjustable&&video.volume===0){video.volume=.5;volume.value=String(video.volume);video.muted=false;save(volumeKey,volume.value);}
  else video.muted=!video.muted;
  save('afterglow-muted',String(video.muted));updateVolume();
});
$('fullscreen').addEventListener('click',async ()=>{
  try{if(document.fullscreenElement)await document.exitFullscreen();else if(stage.requestFullscreen)await stage.requestFullscreen();else if(video.webkitEnterFullscreen)video.webkitEnterFullscreen();else throw Error();}
  catch{notice('Fullscreen is not available on this device.');}
});
stage.addEventListener('keydown',e=>{
  if(e.target!==stage||e.repeat||e.isComposing||e.altKey||e.ctrlKey||e.metaKey||!snapshot?.media)return;
  if((e.key==='ArrowLeft'||e.key==='ArrowRight')&&canSkip()){
    e.preventDefault();skipBy(e.key==='ArrowLeft'?-10:10);
  }
  if(e.key===' '){e.preventDefault();$('toggle').click();}
  if(e.key.toLowerCase()==='f'){e.preventDefault();$('fullscreen').click();}
});
for(const event of ['timeupdate','durationchange'])video.addEventListener(event,updateTime);
for(const event of ['loadedmetadata','canplay','waiting','ended'])video.addEventListener(event,synchronize);
video.addEventListener('error',()=>{if(mediaVersion!==null)notice(config.conversion?'This device could not play the video. Ask the host to try again with Optimize enabled.':'This device could not play the video. Try H.264/AAC MP4 or VP8/VP9 WebM.');});
$('pickHero').addEventListener('click',()=>canOfferVideo()&&$('file').click());
$('pick').addEventListener('click',()=>canOfferVideo()&&$('file').click());
$('file').addEventListener('change',e=>{const f=e.currentTarget.files[0];e.currentTarget.value='';if(f)sendFile(f);});
function carriesFile(e){return Array.from(e.dataTransfer?.types||[]).includes('Files');}
window.addEventListener('dragover',e=>{if(session&&carriesFile(e))e.preventDefault();});
window.addEventListener('drop',e=>{if(session&&carriesFile(e))e.preventDefault();});
stage.addEventListener('dragenter',e=>{if(canOfferVideo()&&!snapshot?.mediaPending&&carriesFile(e)){e.preventDefault();dragDepth++;stage.classList.add('drag');}});
stage.addEventListener('dragleave',()=>{if(--dragDepth<=0){dragDepth=0;stage.classList.remove('drag');}});
stage.addEventListener('drop',e=>{
  if(!canOfferVideo()||!carriesFile(e))return;e.preventDefault();dragDepth=0;stage.classList.remove('drag');
  const files=e.dataTransfer.files;if(files.length!==1){notice('Drop one video file at a time.');return;}sendFile(files[0]);
});
function sendFile(file){
  if(!canOfferVideo())return;if(upload||snapshot?.mediaPending){notice('A video is already being prepared or awaiting a decision.');return;}
  const ext=file.name.toLowerCase().split('.').pop();
  const type=ext==='mp4'?'video/mp4':ext==='webm'?'video/webm':'application/octet-stream';
  if(!file.size){notice('Choose a nonempty video file.');return;}
  if(!config.extensions.includes(ext)){notice('This server accepts: '+config.extensions.map(x=>x.toUpperCase()).join(', ')+'.');return;}
  if(config.maxUploadBytes&&file.size>config.maxUploadBytes){notice('That video exceeds this server’s '+bytesTitle(config.maxUploadBytes)+' upload limit.');return;}
  const normalize=config.conversion&&directTypes.has(ext)&&($('optimize').checked||video.canPlayType(type)==='');
  const preparing=normalize||!directTypes.has(ext)?'Converting video on the server…':'Preparing the room video…';
  sendVideo({method:'PUT',route:'/media',body:file,label:'Uploading '+file.name,preparing,headers:{
    'Content-Type':type,'X-File-Name':encodeURIComponent(file.name),...(normalize?{'X-Normalize':'true'}:{})
  }});
}
$('linkForm').addEventListener('submit',e=>{
  e.preventDefault();
  if(!canOfferVideo()||!snapshot?.mediaPermissions?.links||upload||snapshot?.mediaPending)return;
  const url=$('videoURL').value.trim(), title=$('videoLinkTitle').value.trim();
  let parsed;try{parsed=new URL(url);}catch{notice('Enter a direct HTTPS video URL.');return;}
  if(parsed.protocol!=='https:'||parsed.username||parsed.password||parsed.hash){notice('Use a direct HTTPS URL without credentials or a fragment.');return;}
  sendVideo({method:'POST',route:'/source',body:JSON.stringify({url,title}),label:'Preparing the linked video…',preparing:'Preparing the linked video…',headers:{'Content-Type':'application/json'},isLink:true});
});
function sendVideo({method,route,body,label,preparing,headers,isLink=false}){
  notice('');const xhr=new XMLHttpRequest(), which=epoch;upload=xhr;
  $('uploadBox').hidden=false;$('uploadLabel').textContent=label;
  if(isLink)$('uploadProgress').removeAttribute('value');else $('uploadProgress').value=0;
  paintMediaTools(snapshot);
  xhr.open(method,path()+route);xhr.timeout=90*60*1000;
  Object.entries(headers).forEach(([name,value])=>xhr.setRequestHeader(name,value));
  if(!isLink)xhr.upload.addEventListener('progress',e=>{if(which===epoch&&e.lengthComputable)$('uploadProgress').value=100*e.loaded/e.total;});
  xhr.upload.addEventListener('load',()=>{if(which===epoch){$('uploadProgress').removeAttribute('value');$('uploadLabel').textContent=preparing;}});
  xhr.addEventListener('load',()=>{
    if(which!==epoch)return;
    let payload={};try{payload=JSON.parse(xhr.responseText);}catch{}
    if(xhr.status===201||xhr.status===202){
      if(isLink){$('linkForm').reset();}
      notice(xhr.status===202?'Suggestion is ready. The current video sharer can approve it now or later.':'Video ready for everyone.');
      clearTimeout(timer);flight?.abort();poll(which);
    }else{
      notice(payload.error||'Video preparation failed ('+xhr.status+').');
    }
  });
  xhr.addEventListener('error',()=>{if(which===epoch)notice('Transfer interrupted. Check your connection and try again.');});
  xhr.addEventListener('timeout',()=>{if(which===epoch)notice('The server did not finish in time. Try a smaller video or a compatible MP4.');});
  xhr.addEventListener('abort',()=>{if(which===epoch)notice('Video preparation canceled.');});
  xhr.addEventListener('loadend',()=>{if(upload===xhr){upload=null;$('uploadBox').hidden=true;paintMediaTools(snapshot);}});
  xhr.send(body);
}
$('cancelUpload').addEventListener('click',()=>upload?.abort());
$('chatForm').addEventListener('submit',async e=>{
  e.preventDefault();const text=input.value.trim(),which=epoch;if(!session||!text||sending)return;
  sending=true;
  try{await request(path()+'/chat','POST',{text});if(which===epoch&&input.value.trim()===text)input.value='';}
  catch(e){if(which===epoch)notice(errorText(e));}finally{if(which===epoch)sending=false;}
});
const panel=$('emojiPanel'), emoji=$('emoji');
function emojiOpen(open){panel.hidden=!open;emoji.setAttribute('aria-expanded',String(open));}
for(const symbol of ['😂','❤️','🍿','👏','😮','🔥','😭','🎬','🙌','👀']){
  const b=document.createElement('button');b.type='button';b.className='icon';b.textContent=symbol;
  b.addEventListener('click',()=>{const a=input.selectionStart,b=input.selectionEnd;if(input.value.length-(b-a)+symbol.length<=400)input.setRangeText(symbol,a,b,'end');emojiOpen(false);input.focus();});panel.append(b);
}
emoji.addEventListener('click',()=>{emojiOpen(panel.hidden);if(!panel.hidden)panel.querySelector('button').focus();});
$('chatForm').addEventListener('keydown',e=>{if(e.key==='Escape'&&!panel.hidden){emojiOpen(false);emoji.focus();}});
document.addEventListener('pointerdown',e=>{if(!panel.hidden&&!panel.contains(e.target)&&!emoji.contains(e.target))emojiOpen(false);});
$('name').value=stored(nameKey)||'';
if(nativeEntry){
  const supplied=(new URLSearchParams(location.hash.slice(1)).get('name')||'').trim();
  if(supplied&&supplied.length<=24&&!/[\u0000-\u001f\u007f-\u009f]/.test(supplied))$('name').value=supplied;
  if(location.hash){const current=new URL(location.href);current.hash='';history.replaceState(null,'',current);}
}
$('serverBadge').textContent=location.host;
$('serverSwitch').hidden=nativeEntry;
initialize();

$('updates').addEventListener('click',()=>window.dispatchEvent(new Event('afterglow:updates')));
