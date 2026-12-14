'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };
  const btn = (cls, text, fn) => {
    const node = el('button', cls, text);
    node.onclick = fn;
    return node;
  };
  const uniq = items => [...new Set(items)];
  const fit = s => s.normalize('NFKC').toLowerCase().replace(/[\s\-_·]/g,'');
  const image = (url, alt) => {
    const im = el('img');
    im.alt = alt;
    if (/^\/kanhuo\/img\/[td]\d\.webp$|^\/api\/kanhuo\?image=[a-f0-9-]{36}\.(?:jpg|png|webp)$/.test(url)) im.src = url;
    return im;
  };
  const displayPrice = (p, suffix) => {
    const tag = el('span','price');
    tag.append(el('span','','¥'),String(p));
    if (suffix) tag.append(el('small','','起'));
    return tag;
  };
  const chip = (text, current, choose) => {
    const control = btn('chip',text || '全部',() => choose(text));
    control.setAttribute('aria-pressed',String(text === current));
    return control;
  };
  let data, brand = '', model = '', models = [], previous, loading = false, serialized = '';
  const reset = () => {
    $('query').value = '';
    brand = model = '';
    filters();
    render();
  };
  function filters() {
    const brands = uniq(data.products.flatMap(p => Object.keys(p.models)));
    if (!brands.includes(brand)) brand = '';
    models = uniq(data.products.flatMap(p => Object.hasOwn(p.models,brand) ? p.models[brand] : []));
    if (!models.includes(model)) model = '';
    $('filter').hidden = !brands.length;
    $('brands').replaceChildren(...['',...brands].map(b => chip(b,brand,v => {
      brand = v;
      model = '';
      filters();
      render();
    })));
    $('line').hidden = !brand;
    $('picker').hidden = models.length <= 6;
    const choices = model ? [model,...models.filter(m=>m!==model)] : models;
    $('models').replaceChildren(...['',...choices].map(m => chip(m,model,pick)));
    $('models').scrollLeft = 0;
    const active = $('brands').querySelector('[aria-pressed=true]');
    if (active) $('brands').scrollLeft = active.offsetLeft - $('brands').offsetLeft - 90;
  }
  function pick(value) {
    model = value;
    if (!$('shade').hidden) close();
    filters();
    render();
  }
  function render(scroll = true) {
    if (!data) return;
    if (scroll) window.scrollTo(0,0);
    const q = $('query').value.trim();
    const terms = q.split(/\s+/).map(fit);
    const results = data.products.filter(p => {
      if (brand && !Object.hasOwn(p.models, brand)) return false;
      if (model && !p.models[brand].includes(model)) return false;
      const all = [p.name,p.code,...Object.entries(p.models).flatMap(([b,ms])=>[b,...ms]),
        ...p.tiers.flatMap(t=>[t.name,...t.colors])].map(fit).join('/');
      return terms.every(term=>all.includes(term));
    });
    $('clear').hidden = !$('query').value;
    $('total').textContent = '共 '+results.length+' 款';
    $('searchResult').hidden = !q;
    $('searchResult').textContent = '“'+q+'” 的搜索结果 · '+results.length+' 款';
    $('empty').hidden = !!results.length;
    if (!results.length) {
      $('empty').replaceChildren(el('span','',data.products.length?'没有找到匹配的商品':'暂无在售商品'));
      if (data.products.length) $('empty').append(btn('secondary','清空搜索和筛选',reset));
    }
    const frag=document.createDocumentFragment();
    results.forEach((p,index) => {
      const item = btn('product','',() => details(p));
      const cover = el('div','cover');
      const im = image(p.photos[0].thumb,'');
      im.loading = index < 4 ? 'eager' : 'lazy';
      im.width = im.height = 380;
      im.onerror = () => cover.append(el('span','retry','点开查看商品详情'));
      cover.append(im);
      const age = Date.parse(data.today) - Date.parse(p.date);
      if (age>=0 && age<604800000) cover.append(el('span','new','新'));
      const names = Object.keys(p.models), ms = p.models[brand || names[0]];
      let summary = names.slice(0,names.length>3?2:3).join(' / ')+(names.length>3?' 等 '+names.length+' 个品牌':'');
      if (brand || names.length === 1) summary = ms[0]+(ms.length>1?' 等 '+ms.length+' 款':'');
      if (model) summary = brand+' · '+model;
      if (q) {
        const colors = uniq(p.tiers.flatMap(t=>t.colors).filter(c=>fit(c).includes(fit(q))));
        if (colors.length) summary = colors.join(' / ');
      }
      const prices=p.tiers.map(t=>t.price);
      item.append(cover,el('div','pname',p.name),el('div','info',summary),displayPrice(Math.min(...prices),new Set(prices).size>1));
      frag.append(item);
    });
    $('products').replaceChildren(frag);
  }
  function open(title,kind,content) {
    previous = document.activeElement;
    $('heading').textContent = title;
    $('shade').className = 'shade '+kind;
    $('shade').hidden = false;
    $('body').replaceChildren(content);
    document.body.classList.add('lock');
    $('sheet').scrollTop = 0;
    $('store').inert = true;
    $('sheet').focus({preventScroll:true});
    history.pushState({catalogPanel:true},'',location.href);
  }
  function dismiss() {
    if ($('shade').hidden) return;
    document.body.classList.remove('lock');
    $('shade').hidden = true;
    $('store').inert = false;
    $('body').replaceChildren();
    if (previous) previous.focus({preventScroll:true});
  }
  function close() {
    dismiss();
    if (history.state?.catalogPanel) history.back();
  }
  $('close').onclick = close;
  $('shade').onclick = e => {if(e.target===$('shade')) close();};
  window.addEventListener('popstate',dismiss);
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('shade').hidden) close();});
  function details(p) {
    const wrap=el('div','detailwrap'), gallery=el('div','gallery'), slider=el('div','slider');
    p.photos.forEach((photo,i) => {
      const im = image(photo.src, p.name+' '+(i+1));
      if(i) im.loading='lazy';
      im.onerror = () => {im.onerror=null;im.src=image(photo.thumb,'').src;};
      slider.append(im);
    });
    gallery.append(slider);
    if(p.photos.length>1) {
      const move = direction=>slider.scrollBy({left:direction*slider.clientWidth,behavior:'smooth'});
      const left = btn('prev','‹',()=>move(-1)), right=btn('next','›',()=>move(1)), count=el('span','count');
      left.setAttribute('aria-label','上一张');
      right.setAttribute('aria-label','下一张');
      gallery.append(left,right,count);
      slider.onscroll = () => {
        const current = Math.round(slider.scrollLeft / (slider.clientWidth || 1));
        count.textContent = (current+1)+' / '+p.photos.length;
        left.disabled = !current;
        right.disabled = current>=p.photos.length-1;
      };
      slider.onscroll();
    }
    const spec = el('section','spec'), tiers = el('div','tiers');
    p.tiers.forEach(t => {
      const section=el('section'), colors=el('div','colors');
      colors.append(...t.colors.map(c=>el('span','',c)));
      section.append(el('h3','',t.name),displayPrice(t.price,false),colors);
      tiers.append(section);
    });
    spec.append(el('h2','',p.name),el('div','info',p.code+(data.demo?'　示例报价，仅供体验':'')),tiers,el('h3','compat','适用机型'));
    Object.entries(p.models).sort(([a],[b])=>Number(b===brand)-Number(a===brand)).forEach(([b,list])=>{
      const row = el('div','brandgroup'), items=el('div','modelnames');
      items.append(...list.map(m=>el('span',m===model&&b===brand?'highlight':'',m)));
      row.append(el('b','',b),items);
      spec.append(row);
    });
    wrap.append(gallery,spec);
    open('商品详情','detail',wrap);
  }
  $('picker').onclick = ()=>{
    const panel = el('div','picker'), search = $('search').cloneNode(true);
    for(const node of [search,...search.querySelectorAll('[id]')]) node.removeAttribute('id');
    const input = search.querySelector('input'), clear = search.querySelector('button');
    input.value = '';
    input.placeholder='搜索机型';
    input.setAttribute('aria-label',input.placeholder);
    const list = el('div');
    function draw(){
      list.replaceChildren();
      clear.hidden = !input.value;
      const groups = new Map();
      const first=el('div','group');
      first.append(chip('',model,pick));
      list.append(first);
      models.filter(m=>fit(m).includes(fit(input.value))).forEach(m=>{
        const prefix=m.match(/^iPhone\s*(\d+|Air|SE)|^[a-zA-Z\u4E00-\u9FFF]+(?:\s+[a-zA-Z]+)?/i)?.[0];
        const name=prefix?prefix+' 系列':'其他机型';
        if (!groups.has(name)) groups.set(name,[]);
        groups.get(name).push(m);
      });
      groups.forEach((values,title)=>{
        const row=el('section'), group=el('div','group');
        group.append(...values.map(m=>chip(m,model,pick)));
        row.append(el('h3','',title),group);
        list.append(row);
      });
      if(!groups.size) list.append(el('p','hint','没有匹配的机型'));
      panel.scrollTop=0;
    }
    clear.onclick=()=>{input.value='';draw();};
    input.oninput=draw;
    panel.append(search,list);
    draw();
    open(brand+' · 全部机型','modelpanel',panel);
  };
  for(const type of ['phone','wechat','qq']) $(type).onclick = ()=>{
    const title=$(type).title, value=data?.shop[type], box=el('div','contactbody');
    if(!value){
      const icon=el('div','unfilled');
      icon.append($(type).querySelector('svg').cloneNode(true));
      box.append(icon,el('h3','',data?'暂未提供'+title:'暂时无法获取联系方式'),
        el('p','hint',data?.demo?'样品展示中，暂无实际交易。':'请稍后重试或通过其他方式联系店主。'));
    } else if(type==='phone') {
      const tel=el('a','number',value), call=el('a','primary','拨打电话'), buttons=el('div','buttons');
      tel.href=call.href='tel:'+value.replace(/[^+\d]/g,'');
      const copy=btn('secondary','复制号码',async()=>{
        try{await navigator.clipboard.writeText(value);copy.textContent='已复制';}
        catch {window.prompt('长按复制电话号码',value);}
      });
      buttons.append(call,copy);
      box.append(tel,buttons);
    } else {
      const im = image(value,title);
      im.className='qr';
      box.append(im,el('p','hint',type==='wechat'?'微信内长按识别二维码，添加店主':'保存二维码后，用 QQ 扫一扫加入群聊'));
    }
    open(title,'',box);
  };
  $('query').oninput=()=>render();
  $('query').onkeydown=e=>{if(e.key==='Enter') e.target.blur();};
  $('clear').onclick=()=>{$('query').value='';render();};
  async function refresh() {
    if (loading || document.hidden) return;
    loading=true;
    const ctl=new AbortController();
    const timer=setTimeout(()=>ctl.abort(),12000);
    try{
      const response=await fetch('/api/kanhuo',{cache:'no-store',credentials:'omit',signal:ctl.signal});
      if (!response.ok) throw Error('unavailable');
      const updated=await response.text();
      $('notice').hidden = true;
      if(updated===serialized) return;
      const incoming=JSON.parse(updated);
      if(!incoming.shop || !Array.isArray(incoming.products)) throw Error('invalid');
      if (!$('shade').hidden) close();
      data=incoming;
      $('title').textContent=data.shop.title;
      document.title=data.shop.title+(data.demo?' · 示例报价':' · 商品报价');
      $('demo').hidden=$('note').hidden=!data.demo;
      filters();
      render(false);
      serialized=updated;
    } catch {
      if (data) {
        $('notice').hidden=false;
        $('notice').replaceChildren('暂时无法更新，当前显示上次报价。',btn('','重新获取',refresh));
      } else {
        $('empty').replaceChildren(el('span','','暂时无法加载商品，请检查网络。'),btn('secondary','重新加载',refresh));
      }
    } finally {
      loading=false;
      clearTimeout(timer);
    }
  }
  refresh();
  setInterval(refresh,60000);
  document.addEventListener('visibilitychange',refresh);
  window.addEventListener('pageshow',e=>{if(e.persisted) refresh();});
})();
