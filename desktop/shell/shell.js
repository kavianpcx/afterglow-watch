'use strict';
const ui=id=>document.getElementById(id);
const app=window.afterglowDesktop;
const form=ui('form'), address=ui('address'), submit=ui('submit');
const max=document.querySelector('[data-window=maximize]');
let mode='entry';
function paint(state) {
  if(!state)return;
  const before=mode;mode=state.mode;
  ui('entry').hidden=mode==='connected';
  ui('server').hidden=mode!=='connected';
  ui('host').textContent=state.origin||'';
  submit.disabled=mode==='loading';
  address.disabled=mode==='loading';
  ui('nickname').disabled=mode==='loading';
  if(mode==='entry' && state.origin && before==='connected') address.value=state.origin;
  ui('status').textContent=state.error||(mode==='loading'?'Opening the screening room…':'');
  if(mode==='entry' && before!=='entry') address.focus();
  max.setAttribute('aria-label',state.maximized?'Restore window':'Maximize');
  max.title=state.maximized?'Restore window':'Maximize';
  ui('maximize-icon').setAttribute('d',state.maximized?'M9 8V5h10v10h-3M5 9h10v10H5z':'M7 7h10v10H7z');
}
form.addEventListener('submit',async e=>{e.preventDefault();ui('status').textContent='';try{await app.connect(address.value,ui('nickname').value);}catch{ui('status').textContent='Could not open this address.';}});
ui('disconnect').addEventListener('click',()=>app.disconnect());
document.querySelectorAll('[data-window]').forEach(button=>button.addEventListener('click',()=>app.window(button.dataset.window)));
app.onStatus(paint);
app.state().then(paint);
