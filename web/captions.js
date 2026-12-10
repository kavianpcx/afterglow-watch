(() => {
  'use strict';
  const video = document.getElementById('video');
  const fullscreen = document.getElementById('fullscreen');
  if (!video?.textTracks || !fullscreen || typeof VTTCue !== 'function') return;

  const make = (name, attrs = {}, text = '') => {
    const node = document.createElement(name);
    Object.entries(attrs).forEach(([key, value]) => node.setAttribute(key, value));
    node.textContent = text;
    return node;
  };
  const button = make('button', {
    id: 'captions', class: 'icon captionsToggle', type: 'button', 'aria-label': 'Subtitles (CC)',
    title: 'Subtitles (CC)', 'aria-expanded': 'false', 'aria-controls': 'captionsPanel',
  }, 'CC');
  fullscreen.before(button);

  const panel = make('section', {id: 'captionsPanel', class: 'captionsPanel', 'aria-labelledby': 'captionsTitle', hidden: ''});
  const select = make('select', {id: 'captionTrack'});
  const picker = make('input', {id: 'captionFile', type: 'file', accept: '.srt,.vtt', hidden: ''});
  const pick = make('button', {class: 'btn neutral', type: 'button'}, 'Open subtitle file');
  const status = make('p', {class: 'captionsStatus', role: 'status'});
  const help = make('p', {class: 'captionsHelp'}, 'Open a local .srt or .vtt file, or choose an available track. Hardcoded text is part of the picture.');
  const settings = make('details', {class:'captionsSettings'});
  settings.append(make('summary', {}, 'Your subtitle settings'));
  const size = make('select', {id:'captionsSize'});
  const color = make('select', {id:'captionsColor'});
  for (const [v,t] of [['small','Small'],['normal','Normal'],['large','Large']]) size.append(make('option',{value:v},t));
  for (const [v,t] of [['white','White'],['yellow','Yellow'],['cyan','Cyan']]) color.append(make('option',{value:v},t));
  const offset = make('input',{id:'captionsOffset',type:'number',min:'-600',max:'600',step:'.1'});
  const speed = make('input',{id:'captionsSpeed',type:'number',min:'.5',max:'2',step:'.05'});
  for (const [control,label] of [[size,'Text size'],[color,'Text color'],[offset,'Timing offset (seconds)'],[speed,'Subtitle speed (×)']]) {
    const row=make('label',{class:'captionSetting'},label);
    row.append(control); settings.append(row);
  }
  settings.append(make('p',{},'Positive offset shows subtitles later. Offset and speed affect local and room subtitle files, not the film.'));
  const share = make('details',{class:'captionsSettings',hidden:''});
  const shareTitle=make('input',{id:'captionShareTitle',maxlength:'96',placeholder:'Subtitle name'});
  const shareLanguage=make('input',{id:'captionShareLanguage',maxlength:'24',placeholder:'e.g. fa or en'});
  const shareButton=make('button',{class:'btn neutral',type:'button'},'Share with room');
  share.append(make('summary',{},'Share this subtitle file…'),
    make('p',{},'This sends the selected subtitle file to this room. It will be optional for each viewer.'),
    make('label',{for:'captionShareTitle'},'Title for the room'),shareTitle,
    make('label',{for:'captionShareLanguage'},'Language code (optional)'),shareLanguage,shareButton);
  const link = make('details',{class:'captionsSettings',hidden:''});
  const linkForm = make('form',{id:'captionLinkForm','aria-describedby':'captionLinkHint'});
  const linkURL = make('input',{id:'captionLinkURL',type:'url',inputmode:'url',maxlength:'4096',
    required:'',autocomplete:'off',spellcheck:'false',placeholder:'https://media.example.com/subtitles.vtt'});
  const linkTitle = make('input',{id:'captionLinkTitle',maxlength:'96',autocomplete:'off',placeholder:'Subtitle name'});
  const linkLanguage = make('input',{id:'captionLinkLanguage',maxlength:'24',autocomplete:'off',placeholder:'e.g. fa or en'});
  const linkType = make('select',{id:'captionLinkType'});
  for(const [value,title] of [['','Auto-detect'],['srt','SRT'],['vtt','WebVTT']]) linkType.append(make('option',{value},title));
  const linkButton = make('button',{class:'btn neutral',type:'submit'},'Import for room');
  const linkStatus = make('p',{class:'captionsStatus',role:'status'});
  linkForm.append(
    make('p',{id:'captionLinkHint'},'Use a direct HTTPS SRT or WebVTT file from a server-approved host. The server imports it for this room; the link stays private from other viewers.'),
    make('label',{for:'captionLinkURL'},'Subtitle file URL'),linkURL,
    make('label',{for:'captionLinkTitle'},'Title (optional)'),linkTitle,
    make('label',{for:'captionLinkLanguage'},'Language code (optional)'),linkLanguage,
    make('label',{for:'captionLinkType'},'File format'),linkType,linkButton);
  link.append(make('summary',{},'Add subtitle by link'),linkForm,linkStatus);
  panel.append(make('strong', {id: 'captionsTitle'}, 'Subtitles'), make('label', {for: 'captionTrack'}, 'Subtitle track'),
    select, pick, picker, link, help, settings, share, status);
  fullscreen.closest('.stage').append(panel);

  const getSetting=(key,fallback)=>{try{return localStorage.getItem('afterglow-caption-'+key) ?? fallback;}catch{return fallback;}};
  const saveSetting=(key,value)=>{try{localStorage.setItem('afterglow-caption-'+key,String(value));}catch{}};
  const clamp=(n,lo,hi,fallback)=>Number.isFinite(n)?Math.min(hi,Math.max(lo,n)):fallback;
  size.value=['small','normal','large'].includes(getSetting('size','normal'))?getSetting('size','normal'):'normal';
  color.value=['white','yellow','cyan'].includes(getSetting('color','white'))?getSetting('color','white'):'white';
  offset.value=clamp(Number(getSetting('offset',0)),-600,600,0);
  speed.value=clamp(Number(getSetting('speed',1)),.5,2,1);

  const storageKey = 'afterglow-caption-language';
  const readPreference = () => {
    try { return localStorage.getItem(storageKey) || 'off'; } catch { return 'off'; }
  };
  const savePreference = value => {
    try { localStorage.setItem(storageKey, value); } catch {}
  };
  let local = null, room = null;
  let localName = '', localText = '', localType = 'vtt', localCues = [], roomCues = [];
  let roomList = [], roomID = null, listTimer = 0, selectionEpoch = 0;
  let requestingList = false, importRequest = null;
  let source = video.getAttribute('src') || '';
  let canShare=false, canImport=false, shareOnPick=false;
  let chosen = null;
  let generation = 0;
  let selectedForThisSource = false;
  const nativeTracks = () => Array.from(video.textTracks).filter(track =>
    track !== local && track !== room && ['captions', 'subtitles'].includes(track.kind));
  const languageKey = track => 'track:' + (track.language || '').toLowerCase() + ':' + track.label;
  const languageMatch = (track, preference) => Boolean(track.language) &&
    preference.startsWith('track:' + track.language.toLowerCase() + ':');

  function updateSource() {
    const nextSource = video.getAttribute('src') || '';
    if (source === nextSource) return false;
    source = nextSource;
    generation++;
    picker.value = '';
    chosen = null;
    selectedForThisSource = false;
    selectionEpoch++;
    clearTrack(local);
    clearTrack(room);
    localName=''; localText=''; localCues=[]; roomList=[]; roomCues=[]; roomID=null;
    share.hidden=true; share.open=false;
    if(importRequest) { importRequest.abort(); importRequest=null; }
    link.open=false; linkForm.reset(); linkStatus.textContent='';
    linkForm.removeAttribute('aria-busy'); linkButton.disabled=false;
    if (!panel.hidden) queueRefresh(0);
    status.textContent = '';
    return true;
  }

  function syncTracks() {
    updateSource();
    link.hidden=!subtitleEndpoint()||!canShare||!canImport;
    share.hidden=!subtitleEndpoint()||!canShare||!localText;
    const available = nativeTracks();
    if (chosen && chosen !== local && chosen !== room && !available.includes(chosen)) chosen = null;
    if (!selectedForThisSource) {
      const preference = readPreference();
      chosen = available.find(t => languageKey(t) === preference)
        || available.find(t => languageMatch(t, preference)) || null;
    }
    available.forEach(track => { track.mode = track === chosen ? 'showing' : 'disabled'; });
    if (local) local.mode = local === chosen ? 'showing' : 'disabled';

    if (room) room.mode = room === chosen ? 'showing' : 'disabled';

    select.replaceChildren(make('option', {value: 'off'}, 'Off'));
    available.forEach((track, i) => select.append(make('option', {value: 'native-' + i},
      [track.label, track.language && track.language.toUpperCase()].filter(Boolean).join(' · ') || 'Track ' + (i + 1))));
    if (localName) select.append(make('option', {value: 'local'}, localName));
    roomList.forEach(track => select.append(make('option', {value:'room-'+track.id},
      'Room · ' + track.title + (track.language ? ' (' + track.language + ')' : ''))));
    select.value = local && chosen === local ? 'local' : room && chosen === room
      ? 'room-' + roomID : chosen ? 'native-' + available.indexOf(chosen) : 'off';
    button.classList.toggle('captionsOn', !!chosen);
  }

  function showPanel(open, restore = false) {
    panel.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    clearTimeout(listTimer);
    if (open) { syncTracks(); select.focus(); queueRefresh(0); }
    else if (restore) button.focus();
  }

  const time = stamp => {
    const pieces = stamp.split(/[:,.]/).map(Number);
    const ms = pieces.pop(), seconds = pieces.pop(), minutes = pieces.pop(), hours = pieces.pop() || 0;
    if (minutes > 59 || seconds > 59 || hours > 999) throw Error('A subtitle time is out of range.');
    return hours * 3600 + minutes * 60 + seconds + ms / 1000;
  };
  // Interpret only timestamps and plain, escaped text. Never accept WebVTT
  // style/region blocks or subtitle markup as HTML.
  function parse(raw, vtt) {
    const data = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
    if (vtt && !/^WEBVTT(?:[ \t]|\n|$)/.test(data)) throw Error('This file is missing its WEBVTT header.');
    const groups = data.split(/\n(?:[ \t]*\n)+/);
    if (vtt) groups.shift();
    const pattern = /^\s*((?:\d{2,3}:)?\d{2}:\d{2}[.,]\d{3})\s+-->\s+((?:\d{2,3}:)?\d{2}:\d{2}[.,]\d{3})(?:\s.*)?$/;
    const cues = [];
    for (const group of groups) {
      if (/^(?:NOTE|STYLE|REGION)(?:\s|$)/.test(group.trimStart())) continue;
      const lines = group.split('\n'), index = lines[0].includes('-->') ? 0 : 1;
      const match = lines[index]?.match(pattern);
      if (!match) continue;
      const start = time(match[1]), end = time(match[2]);
      const words = lines.slice(index + 1).join('\n').replace(/[\x00-\x09\x0B-\x1F\x7F]/g, '').slice(0, 4000);
      if (end <= start || !words.trim()) continue;
      if (cues.length >= 10000) throw Error('This file has too many subtitle cues.');
      const escaped = words.replace(/[&<>]/g, char => ({'&': '&amp;', '<': '&lt;', '>': '&gt;'})[char]);
      cues.push({start,end,text:escaped});
    }
    if (!cues.length) throw Error('No readable subtitle cues were found.');
    return cues;
  }

  button.addEventListener('click', () => showPanel(panel.hidden, !panel.hidden));
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); showPanel(false, true); }
  });
  document.addEventListener('pointerdown', event => {
    if (!panel.hidden && !panel.contains(event.target) && !button.contains(event.target)) showPanel(false);
  });
  document.addEventListener('fullscreenchange', () => showPanel(false));
  function clearTrack(textTrack) {
    if (!textTrack) return;
    textTrack.mode='hidden';
    for (const cue of Array.from(textTrack.cues || [])) textTrack.removeCue(cue);
    textTrack.mode='disabled';
  }
  function applyPreferences() {
    const lag=clamp(offset.valueAsNumber,-600,600,0), rate=clamp(speed.valueAsNumber,.5,2,1);
    video.dataset.captionSize=size.value;
    video.dataset.captionColor=color.value;
    for (const [key,value] of [['size',size.value],['color',color.value],['offset',lag],['speed',rate]]) saveSetting(key,value);
    const replace=(active,cues)=>{
      if (!active) return;
      clearTrack(active);
      active.mode='hidden';
      for(const cue of cues) {
        const start=Math.max(0,cue.start/rate+lag), end=Math.max(0,cue.end/rate+lag);
        if(end>start) active.addCue(new VTTCue(start,end,cue.text));
      }
      active.mode=active===chosen?'showing':'disabled';
    };
    replace(local,localCues); replace(room,roomCues);
  }
  for(const control of [size,color,offset,speed]) control.addEventListener('change',()=>{
    offset.value=clamp(offset.valueAsNumber,-600,600,0);
    speed.value=clamp(speed.valueAsNumber,.5,2,1);
    applyPreferences();
  });
  function subtitleEndpoint() {
    if (!source) return null;
    const url=new URL(source,location.origin);
    const version=Number(url.searchParams.get('v'));
    if(url.origin!==location.origin || !/^\/api\/rooms\/[A-Z2-7]{13}\/media$/.test(url.pathname)
       || !Number.isSafeInteger(version) || version<=0) return null;
    return {path:url.pathname.replace(/\/media$/,'/subtitles'), version};
  }
  function queueRefresh(delay=2200) {
    clearTimeout(listTimer);
    if (!panel.hidden) listTimer=setTimeout(refreshRoom,delay);
  }
  async function refreshRoom() {
    const endpoint=subtitleEndpoint(), current=generation;
    if (!endpoint || requestingList) { queueRefresh(); return; }
    requestingList=true;
    try {
      const response=await fetch(endpoint.path,{cache:'no-store',signal:AbortSignal.timeout(6000)});
      if(!response.ok) return;
      const data=await response.json();
      updateSource();
      if(current!==generation || data.version!==endpoint.version || !Array.isArray(data.tracks)) return;
      const list=data.tracks.filter(t=>Number.isSafeInteger(t.id)&&typeof t.title==='string'&&typeof t.language==='string').slice(0,6);
      if(JSON.stringify(list)!==JSON.stringify(roomList)) { roomList=list; syncTracks(); }
    } catch {} finally { requestingList=false; queueRefresh(); }
  }
  select.addEventListener('change', async () => {
    updateSource();
    const value=select.value;
    const turn=++selectionEpoch;
    selectedForThisSource = true;
    if(/^room-\d+$/.test(value)) {
      const endpoint=subtitleEndpoint(), current=generation;
      if(!endpoint) return;
      const id=Number(value.slice(5));
      status.textContent='Loading room subtitles…';
      try {
        const reply=await fetch(endpoint.path+'?id='+id+'&version='+endpoint.version,{cache:'no-store',signal:AbortSignal.timeout(6000)});
        if(!reply.ok) throw Error('This room subtitle is no longer available.');
        const item=await reply.json();
        updateSource();
        if(current!==generation || turn!==selectionEpoch || item.id!==id) return;
        roomCues=parse(item.text,item.type==='vtt');
        room ||= video.addTextTrack('subtitles','Room subtitles');
        chosen=room; roomID=id;
        applyPreferences();
        status.textContent='Room subtitles on for you only.';
        syncTracks();
      } catch(error) {
        if(current===generation&&turn===selectionEpoch) { status.textContent=error.message; syncTracks(); }
      }
      return;
    }
    chosen = value === 'local' ? local : /^native-\d+$/.test(value) ? nativeTracks()[Number(value.slice(7))] : null;
    savePreference(chosen && chosen !== local ? languageKey(chosen) : 'off');
    status.textContent='';
    syncTracks();
  });
  shareButton.addEventListener('click',async()=>{
    updateSource();
    const endpoint=subtitleEndpoint(), current=generation;
    if(!endpoint||!localText||!canShare||shareButton.disabled) return;
    if(new TextEncoder().encode(localText).length > 512*1024) {status.textContent='Room subtitle files must be 512 KB or smaller.';return;}
    shareButton.disabled=true;
    try {
      const response=await fetch(endpoint.path,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({version:endpoint.version,title:shareTitle.value.trim()||localName,
          language:shareLanguage.value.trim(),type:localType,text:localText}),signal:AbortSignal.timeout(10000)});
      const reply=await response.json();
      if(current!==generation) return;
      if(!response.ok) throw Error(reply.error || 'The room subtitle could not be shared.');
      share.open=false;
      status.textContent='Shared with this room. Each viewer can turn it on individually.';
      queueRefresh(0);
    } catch(error) {
      if(current===generation) status.textContent=error.message || 'The room subtitle could not be shared.';
    } finally { shareButton.disabled=false; }
  });
  linkForm.addEventListener('submit',async event=>{
    event.preventDefault();
    updateSource();
    const endpoint=subtitleEndpoint(), current=generation;
    if(!endpoint||!canShare||!canImport||importRequest) return;
    const url=linkURL.value.trim();
    let parsed;
    try { parsed=new URL(url); } catch {}
    if(!parsed || parsed.protocol!=='https:' || parsed.username || parsed.password || parsed.hash) {
      linkStatus.textContent='Enter a direct HTTPS subtitle file URL without credentials or a fragment.';
      linkURL.focus();
      return;
    }

    const controller=new AbortController();
    importRequest=controller;
    const timeout=setTimeout(()=>controller.abort(),30000);
    linkButton.disabled=true;
    linkForm.setAttribute('aria-busy','true');
    linkStatus.textContent='Importing subtitles for this room…';
    try {
      const response=await fetch(endpoint.path,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({version:endpoint.version,url,title:linkTitle.value.trim(),
          language:linkLanguage.value.trim(),type:linkType.value}),signal:controller.signal});
      const result=await response.json();
      updateSource();
      if(current!==generation) return;
      if(!response.ok) throw Error(result.error||'The subtitle link could not be imported.');
      linkForm.reset();
      linkStatus.textContent='Imported for this room. Each viewer can choose to turn it on.';
      queueRefresh(0);
    } catch (error) {
      if(current===generation) linkStatus.textContent=error.name==='AbortError'
        ? 'The import took too long. Check the room list before trying again.'
        : error.message||'The subtitle link could not be imported.';
    } finally {
      clearTimeout(timeout);
      if(importRequest===controller) {
        importRequest=null;
        linkForm.removeAttribute('aria-busy');
        linkButton.disabled=false;
      }
    }
  });
  document.addEventListener('lanowatch-subtitle-access',({detail})=>{
    if(detail.share===canShare&&detail.links===canImport)return;
    canShare=detail.share; canImport=detail.links;
    syncTracks();
  });
  document.getElementById('roomCaptionFile')?.addEventListener('click',()=>{
    if(!canShare)return;
    shareOnPick=true;
    picker.click();
  });
  document.getElementById('roomCaptionLink')?.addEventListener('click',()=>{
    if(!canShare||!canImport)return;
    showPanel(true);
    link.open=true;
    linkURL.focus();
  });
  pick.addEventListener('click', () => {shareOnPick=false;picker.click();});
  picker.addEventListener('change', async () => {
    updateSource();
    const file = picker.files?.[0];
    const current = generation, roomFile=shareOnPick;
    shareOnPick=false;picker.value = '';
    if (!file || !source) return;
    try {
      if (!/\.(srt|vtt)$/i.test(file.name)) throw Error('Choose a .srt or .vtt subtitle file.');
      if (roomFile&&file.size>512*1024) throw Error('Room subtitle files must be 512 KB or smaller.');
      if (file.size > 2 * 1024 * 1024) throw Error('Subtitle files must be 2 MB or smaller.');
      const raw=await file.text();
      const type=/\.vtt$/i.test(file.name)?'vtt':'srt';
      const cues=parse(raw,type==='vtt');
      updateSource();
      if (current !== generation) return;
      local ||= video.addTextTrack('subtitles', 'Local subtitles');
      localName = file.name.replace(/[\x00-\x1F\x7F]/g, '').slice(0, 96);
      localText=raw;
      localType=type;
      localCues=cues;
      share.hidden=!subtitleEndpoint();
      shareTitle.value=localName.replace(/\.(srt|vtt)$/i,'');
      shareLanguage.value='';
      chosen = local;
      selectedForThisSource = true;
      applyPreferences();
      status.textContent = 'Local subtitles on. Other viewers are unchanged.';
      syncTracks();
      if(roomFile&&canShare) {showPanel(true);shareButton.click();}
    } catch (error) {
      if (current === generation) {if(roomFile)showPanel(true);status.textContent = error.message || 'This subtitle file could not be opened.';}
    }
  });

  for (const event of ['emptied', 'loadedmetadata']) video.addEventListener(event, syncTracks);
  for (const event of ['addtrack', 'removetrack']) video.textTracks.addEventListener(event, syncTracks);
  new MutationObserver(syncTracks).observe(video, {attributes: true, attributeFilter: ['src']});
  applyPreferences();
  syncTracks();
})();
