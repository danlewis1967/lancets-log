/* Designed by Claude: the look switch shared by every app on Dan's AI Lab.
   "As found" = the app exactly as it was before the redesign. "Designed by Claude" = the new look.
   The choice is remembered on this device. Add ?look=claude or ?look=orig to a web address to force one.
   This file only sets a flag on the page and adds the switch and the brand badge. It never touches the app's own code or data. */
(function(){
  var K='dbc-look',root=document.documentElement;
  function read(){try{return localStorage.getItem(K)}catch(e){return null}}
  function save(v){try{localStorage.setItem(K,v)}catch(e){}}
  var m=/[?&]look=(claude|orig)\b/.exec(location.search);
  if(m)save(m[1]);
  var look=(m&&m[1])||read();
  if(look!=='claude'&&look!=='orig')look=(window.DBC_DEFAULT==='claude')?'claude':'orig';
  root.setAttribute('data-look',look);
  /* works out phone or computer by itself (only if the app hasn't already), and again if the window is resized */
  function dev(){var fine=matchMedia('(hover:hover) and (pointer:fine)').matches,mob=/Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent),ipad=navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1;root.dataset.device=(fine&&!mob&&!ipad&&innerWidth>=820)?'desktop':'phone'}
  if(!root.hasAttribute('data-device')){dev();addEventListener('resize',dev)}
  function set(v){
    look=v;save(v);root.setAttribute('data-look',v);
    var b=document.querySelectorAll('.dbc-strip button');
    for(var i=0;i<b.length;i++)b[i].setAttribute('aria-pressed',b[i].getAttribute('data-look')===v?'true':'false');
    var l=document.getElementById('dbcLive');if(l)l.textContent=v==='claude'?'Showing the Designed by Claude look.':'Showing the app as found.';
  }
  function build(){
    if(document.querySelector('.dbc-strip'))return;
    var s=document.createElement('div');s.className='dbc-strip';s.setAttribute('role','group');s.setAttribute('aria-label','Choose the look of this app');
    s.innerHTML='<span class="dbc-lab">Look</span>'+
      '<button type="button" data-look="orig" aria-pressed="'+(look==='orig')+'">As found</button>'+
      '<button type="button" data-look="claude" aria-pressed="'+(look==='claude')+'"><span aria-hidden="true">\u2726</span> Designed by Claude</button>'+
      '<span id="dbcLive" class="dbc-sr" role="status"></span>';
    s.addEventListener('click',function(e){var b=e.target.closest('button[data-look]');if(b)set(b.getAttribute('data-look'))});
    document.body.insertBefore(s,document.body.firstChild);
    var f=document.createElement('footer');f.className='dbc-foot';
    f.innerHTML='<span class="dbc-star" aria-hidden="true">\u2726</span><span><b>Designed by Claude</b><small>An independent redesign for Dan\u2019s AI Lab. Same app, same data, a calmer and clearer look.</small></span>';
    var host=window.DBC_FOOT_HOST&&document.querySelector(window.DBC_FOOT_HOST);(host||document.body).appendChild(f);
    var h=document.querySelector('header');
    if(h){var p=document.createElement('span');p.className='dbc-badge';p.innerHTML='<span aria-hidden="true">\u2726</span> Designed by Claude';
      var a=h.querySelector('.acct');a?h.insertBefore(p,a):h.appendChild(p)}
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',build);else build();
})();
