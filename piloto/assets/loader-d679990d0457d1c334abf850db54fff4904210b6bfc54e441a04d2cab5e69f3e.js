'use strict';
// URLs e integridade são preenchidas pelo gerador do pacote, sem destinos externos.
(() => {
  const bundle="assets/app-3e49e18939a0d124043b385bb37aa81e058bd1437b4f26b2135cfdc9953831e6.js?v=3e49e18939a0d124",integrity="sha256-PknhiTmg0SQEOzhbs3qoHgWL0UN7TyayE1z9yZU4MeY=";
  const panel=document.querySelector('#release-recovery');
  const message=panel.querySelector('[data-release-message]');
  const retry=panel.querySelector('[data-release-retry]');
  let script=null,phase='loading',executing=false,reloadRequired=false;
  function fail(needsReload=false){
    reloadRequired ||= needsReload;phase='error';panel.hidden=false;retry.hidden=false;
    retry.textContent=reloadRequired?'Recarregar versão':'Tentar novamente';
    message.textContent='Não foi possível carregar uma versão completa do IASDPI. Seus registros e rascunhos não foram apagados. Verifique a conexão e tente novamente.';
  }
  async function reload(){
    try{await window.IASDPIDrafts?.flush();}
    catch(_){message.textContent='Não foi possível preservar o rascunho. Mantenha esta aba aberta e tente salvar antes de recarregar.';return;}
    const url=new URL(location.href);url.searchParams.set('iasdpi-update',String(Date.now()));location.assign(url.href);
  }
  function load(){
    if(reloadRequired){void reload();return;}
    if(script&&phase==='loading')return;
    phase='loading';retry.hidden=true;panel.hidden=false;executing=false;
    message.textContent='Carregando uma versão completa do IASDPI…';
    script?.remove();script=document.createElement('script');
    script.src=bundle;script.integrity=integrity;script.crossOrigin='anonymous';
    script.onload=()=>{if(phase!=='error'){phase='ready';panel.hidden=true;}};
    script.onerror=()=>fail(executing);document.head.append(script);
  }
  window.IASDPIRelease=Object.freeze({executing(){executing=true;},status:()=>phase});
  window.addEventListener('error',event=>{
    if(event.target===window&&executing&&phase==='loading')fail(true);
    if(event.target?.matches?.('[data-release-style]'))fail(true);
  },true);
  // A falha do CSS pode preceder o carregamento deste script defer.
  window.addEventListener('load',()=>{if(getComputedStyle(document.documentElement).getPropertyValue('--iasdpi-release-style').trim()!=='ready'||!window.IASDPIAgendaData)fail(true);},{once:true});
  retry.addEventListener('click',load);
  panel.querySelector('[data-release-reload]').addEventListener('click',event=>{event.preventDefault();void reload();});
  load();
})();
