'use strict';
(function(){
  const BASE_HEADERS=['Date','Type','Order / purchase ID','Supplier','Item','Item details','Order comment','Quantity','Assigned unit price (EGP)','Assigned item total (EGP)','Order actual paid (EGP)','Item picture URLs','Order picture URLs'];
  const SALE_HEADER='selling price/sampler,stick';
  const SALE_BASIS_HEADER='selling price basis';
  const REVENUE_HEADER='total price per item';
  const PROFIT_HEADER='profit per item';
  const PIECE_PROFIT_HEADER='profit per piece';
  const CALC_HEADERS=[SALE_HEADER,SALE_BASIS_HEADER,REVENUE_HEADER,PROFIT_HEADER,PIECE_PROFIT_HEADER];
  const money=v=>Number(v||0).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2});
  const num=v=>{const n=Number(String(v??'').replace(/,/g,'').replace(/[^0-9.-]/g,''));return Number.isFinite(n)?n:0};
  const esc=v=>String(v??'').replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
  const normalized=v=>String(v??'').toLowerCase().trim().replace(/\s+/g,' ');
  const comparableCigarName=v=>normalized(v).replace(/\s+-\s+sampler$/,'').trim();
  const sampler=x=>!!x?.is_sampler||x?.allocation_mode==='sampler';
  const stamp=()=>new Date().toISOString().slice(0,10);
  let loadedKey='',state={entries:{},extraHeaders:[],headerOrder:[],footerRows:[],customColumns:[],manualRows:[]},lines=[],selectedOnly=false,cloudLoadedUser='',cloudLoadingUser='',cloudSaveTimer=0,customerSalesCache=[],customerSalesLoadedUser='',customerSalesLoadingUser='';

  function storageKey(){return 'cigarSalesTrackingV1:'+(window.user?.id||'local')}
  function readState(key){try{return JSON.parse(localStorage.getItem(key)||'{}')}catch(e){return{}}}
  function loadState(){const k=storageKey();if(k===loadedKey)return;loadedKey=k;const current=readState(k),local=window.user?readState('cigarSalesTrackingV1:local'):{};state={...local,...current,entries:{...(local.entries||{}),...(current.entries||{})},extraHeaders:current.extraHeaders?.length?current.extraHeaders:(local.extraHeaders||[]),headerOrder:current.headerOrder?.length?current.headerOrder:(local.headerOrder||[]),footerRows:current.footerRows?.length?current.footerRows:(local.footerRows||[]),customColumns:[...(local.customColumns||[]),...(current.customColumns||[])].filter((x,i,a)=>a.findIndex(y=>y.id===x.id||normalized(y.header)===normalized(x.header))===i),manualRows:[...(local.manualRows||[]),...(current.manualRows||[])].filter((x,i,a)=>a.findIndex(y=>y.id===x.id)===i)};state.entries=state.entries||{};state.extraHeaders=Array.isArray(state.extraHeaders)?state.extraHeaders:[];state.headerOrder=Array.isArray(state.headerOrder)?state.headerOrder:[];state.footerRows=Array.isArray(state.footerRows)?state.footerRows:[];state.customColumns=Array.isArray(state.customColumns)?state.customColumns:[];state.manualRows=Array.isArray(state.manualRows)?state.manualRows:[];if(window.user&&Object.keys(local.entries||{}).length)localStorage.setItem(k,JSON.stringify(state))}
  window.saveCigarSellingPrice=async(name,price,basis='')=>{loadState();const amount=Number(price);if(!String(name||'').trim()||!Number.isFinite(amount)||amount<0)throw new Error('Enter a valid selling price.');const displayName=String(name).trim(),key='cigar-database|Cigar|'+normalized(displayName),entry={...(state.entries[key]||{}),salePrice:String(amount),salePriceBasis:basis||''};if(window.user&&window.sb?.from){const{error}=await window.sb.from('sales_tracking_entries').upsert({user_id:window.user.id,entry_key:key,item_type:'Cigar',item_name:displayName,sale_price:amount,sale_price_basis:basis||null,entry_data:entry},{onConflict:'user_id,entry_key'});if(error)throw error}else if(window.user)throw new Error('Database connection is not ready. Please try again.');state.entries[key]=entry;localStorage.setItem(loadedKey,JSON.stringify(state));await window.refreshCigarSellingPrices?.();const priceKey=displayName.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,' ').trim().replace(/\s+sampler$/,'');window.salesTrackingPrices=window.salesTrackingPrices||{};window.salesTrackingPrices[priceKey]={price:amount,basis,updatedAt:new Date().toISOString()};window.renderDB?.();window.renderSalesTracking?.();return entry};
  function saveState(){loadState();localStorage.setItem(loadedKey,JSON.stringify(state));scheduleCloudSave()}
  function scheduleCloudSave(){if(!window.user||!window.sb?.from)return;clearTimeout(cloudSaveTimer);cloudSaveTimer=setTimeout(async()=>{const uid=window.user?.id;if(!uid)return;const rows=Object.entries(state.entries||{}).map(([entry_key,entry])=>{const parts=entry_key.split('|'),price=entry?.salePrice==null||String(entry.salePrice).trim()===''?null:Number(entry.salePrice);return{user_id:uid,entry_key,item_type:parts[1]||'Cigar',item_name:parts[2]||entry_key,sale_price:Number.isFinite(price)?price:null,sale_price_basis:entry?.salePriceBasis||null,entry_data:entry||{}}});if(!rows.length)return;const{error}=await window.sb.from('sales_tracking_entries').upsert(rows,{onConflict:'user_id,entry_key'});if(error){console.error('Could not sync sales tracking prices:',error);return}await window.refreshCigarSellingPrices?.();const status=document.getElementById('salesTrackingStatus');if(status)status.textContent='Selling prices are saved to your account and sync across devices.'},450)}
  async function loadCloudEntries(){const uid=window.user?.id;if(!uid||!window.sb?.from||cloudLoadedUser===uid||cloudLoadingUser===uid)return;cloudLoadingUser=uid;try{const{data,error}=await window.sb.from('sales_tracking_entries').select('entry_key,entry_data').eq('user_id',uid);if(error)throw error;if(window.user?.id!==uid)return;loadState();const merged={};(data||[]).forEach(row=>{merged[row.entry_key]=row.entry_data||{}});state.entries={...merged,...(state.entries||{})};cloudLoadedUser=uid;saveState();render()}catch(error){console.error('Could not load saved selling prices:',error);const status=document.getElementById('salesTrackingStatus');if(status)status.textContent='Could not sync selling prices: '+error.message}finally{if(cloudLoadingUser===uid)cloudLoadingUser=''}}
  function itemName(x){const n=x?.cigar_name_snapshot||x?.cigar||x?.name||x?.label||'Unnamed item';return sampler(x)?n+' - Sampler':n}
  function savedEntry(key,type,item){const direct=state.entries[key]||{},canonical=type==='Cigar'?state.entries['cigar-database|Cigar|'+comparableCigarName(item)]:null;if(canonical&&canonical.salePrice!=null&&String(canonical.salePrice).trim()!==''){const merged={...direct,...canonical};delete merged.legacy;delete merged.legacyRevenue;delete merged.legacyProfit;delete merged.legacyPerPiece;state.entries[key]=merged;return merged}if(state.entries[key])return state.entries[key];const wanted=normalized(item),matches=Object.entries(state.entries).filter(([oldKey,value])=>{const parts=oldKey.split('|');return parts[1]===type&&parts[2]===wanted&&value&&value.salePrice!=null&&String(value.salePrice).trim()!==''});if(matches.length){const recovered={...matches[0][1]};state.entries[key]=recovered;return recovered}return{}}
  function syncSharedCigarPrice(name,entry){const wanted=comparableCigarName(name);if(!wanted)return;const priceKey='cigar-database|Cigar|'+wanted,shared={...(state.entries[priceKey]||{}),salePrice:entry.salePrice,salePriceBasis:entry.salePriceBasis||''};delete shared.legacy;delete shared.legacyRevenue;delete shared.legacyProfit;delete shared.legacyPerPiece;state.entries[priceKey]=shared;Object.entries(state.entries).forEach(([key,value])=>{if(key===priceKey||!value)return;const parts=key.split('|');if(parts[1]==='Cigar'&&comparableCigarName(parts[2])===wanted){value.salePrice=entry.salePrice;value.salePriceBasis=entry.salePriceBasis||'';delete value.legacy;delete value.legacyRevenue;delete value.legacyProfit;delete value.legacyPerPiece}});lines.filter(x=>!x.isCustomerSale&&x.type==='Cigar'&&comparableCigarName(x.name)===wanted).forEach(line=>{line.entry.salePrice=entry.salePrice;line.entry.salePriceBasis=entry.salePriceBasis||'';delete line.entry.legacy;delete line.entry.legacyRevenue;delete line.entry.legacyProfit;delete line.entry.legacyPerPiece;state.entries[line.key]=line.entry;const input=document.querySelector('[data-sale-price="'+CSS.escape(line.key)+'"]');if(input)input.value=entry.salePrice;const basis=document.querySelector('[data-sale-basis="'+CSS.escape(line.key)+'"]');if(basis)basis.value=entry.salePriceBasis||'total_samplers';refreshRow(line)})}
  function orderPictures(o){return Array.from(new Set([...(Array.isArray(o?.order_image_urls)?o.order_image_urls:[]),o?.order_image_url].filter(Boolean)))}
  function itemPictures(x){return Array.from(new Set([...(Array.isArray(x?.image_urls)?x.image_urls:[]),x?.image_url].filter(Boolean)))}
  function detailsFor(o,x){
    if(sampler(x)){const out=[Number(x.sampler_count||x.quantity||1)+' samplers × '+Number(x.cigars_per_sampler||1)+' cigars/sampler'];if(x.sampler_price_mode)out.push('Sampler price: '+(x.sampler_price_mode==='total_order'?'total for all samplers':'per sampler'));if(x.sampler_unit_price_usd!=null)out.push('$'+Number(x.sampler_unit_price_usd||0).toFixed(2)+'/sampler');if(x.sampler_total_price_usd!=null)out.push('$'+Number(x.sampler_total_price_usd||0).toFixed(2)+' sampler total');if(x.sampler_contents)out.push('Contains: '+String(x.sampler_contents).replace(/\r?\n/g,' | '));return out.join(' · ')}
    if(o.is_accessory)return [x.vitola_snapshot,'Accessory units'].filter(Boolean).join(' · ');
    return x.vitola_snapshot||x.vitola||'';
  }
  function loadCustomerSales(){
    const uid=window.user?.id||'local';
    if(uid===customerSalesLoadedUser||uid===customerSalesLoadingUser)return;
    if(uid==='local'){
      try{customerSalesCache=JSON.parse(localStorage.getItem('cigarCustomerSalesV1')||'{"sales":[]}').sales||[]}catch{customerSalesCache=[]}
      customerSalesLoadedUser=uid;return;
    }
    if(!window.sb?.from)return;
    customerSalesLoadingUser=uid;
    window.sb.from('sales_orders').select('*,sales_order_items(*)').eq('user_id',uid).order('created_at',{ascending:false}).then(({data,error})=>{
      if(error)throw error;
      if((window.user?.id||'local')!==uid)return;
      customerSalesCache=(data||[]).map(o=>({...o,items:o.sales_order_items||[]}));
      customerSalesLoadedUser=uid;
    }).catch(error=>console.error('Could not load customer sales into profit tracking:',error)).finally(()=>{
      if(customerSalesLoadingUser===uid)customerSalesLoadingUser='';
      if((window.user?.id||'local')===uid){customerSalesLoadedUser=uid;render()}
    });
  }
  window.setCustomerSalesOrdersForTracking=orders=>{
    customerSalesCache=Array.isArray(orders)?orders:[];
    customerSalesLoadedUser=window.user?.id||'local';
    customerSalesLoadingUser='';
    if(window.salesTrackingIsVisible?.())render();
  };
  function allOrders(){
    let cigarOrders=window.user?(window.cloudOrders||[]):(window.local?.orders||[]);
    const accessoryOrders=window.user?(window.cloudAccessories||[]).map(x=>{const quantity=Number(x.quantity||0),paid=Number(x.total_paid_egp||0);return{id:'accessory-'+x.id,is_accessory:true,created_at:x.purchased_at,total_egp:paid,actual_total_egp:paid,supplier:x.supplier||'',order_image_url:x.image_url||null,items:[{id:x.id,cigar_name_snapshot:x.name||'Accessory',vitola_snapshot:[x.category,x.brand,x.model,x.color].filter(Boolean).join(' · ')||'Accessory',quantity,price_per_stick_egp:quantity?paid/quantity:0,image_url:x.image_url||null}]}}):[];
    let orders=[...cigarOrders,...accessoryOrders];
    if(selectedOnly){const selected=window.getSelectedHistoryOrderIds?.()||new Set();orders=orders.filter(o=>selected.has(String(o.id||'')))}
    return orders;
  }
  function makeLines(){
    loadState();loadCustomerSales();const out=[],seen=new Map();
    for(const o of allOrders()){
      const its=Array.isArray(o.items)?o.items:[],items=its.length?its:[{cigar_name_snapshot:'Unspecified items',quantity:Number(o.total_cigars||0),price_per_stick_egp:0}];
      items.forEach(x=>{
        const isSampler=!o.is_accessory&&sampler(x),quantity=o.is_accessory?num(x.quantity??x.qty):isSampler?num(x.sampler_count??x.quantity??1)*num(x.cigars_per_sampler??1):num(x.quantity??x.qty);
        const item=itemName(x),details=detailsFor(o,x),type=o.is_accessory?'Accessory':'Cigar',orderId=String(o.id||''),orderKey=orderId||String(o.created_at||o.purchased_at||o.date||'')+'|'+String(o.supplier||''),baseKey=[orderKey,type,normalized(item),normalized(details)].join('|'),occ=seen.get(baseKey)||0;seen.set(baseKey,occ+1);
        const key=baseKey+'|'+occ,unitCost=num(x.price_per_stick_egp??x.price??(quantity?num(o.actual_total_egp??o.total_egp)/quantity:0)),lineCost=unitCost*quantity,entry=savedEntry(key,type,item);
        out.push({key,order:o,item:x,type,orderId,orderKey,date:o.created_at||o.purchased_at||o.date||'',supplier:o.supplier||'',name:o.is_accessory?(x.cigar_name_snapshot||x.name||'Accessory'):item,details,quantity,saleUnits:isSampler?num(x.sampler_count??x.quantity??1):quantity,saleUnitLabel:isSampler?'sampler':o.is_accessory?'accessory unit':'cigar stick',unitCost,lineCost,paid:num(o.actual_total_egp??o.total_egp??o.total),itemPics:itemPictures(x).join(' | '),orderPics:orderPictures(o).join(' | '),entry,isSampler,isAccessory:!!o.is_accessory,sourceLabel:o.is_accessory?'Accessory purchase':'Cigar purchase',isCustomerSale:false,comment:''});
      });
    }
    customerSalesCache.forEach(o=>{
      const items=Array.isArray(o.items)?o.items:[],grossTotal=items.reduce((n,i)=>n+num(i.quantity)*num(i.unit_price_egp),0),orderDiscount=num(o.order_discount_egp),netRows=items.map(i=>Math.max(0,num(i.quantity)*num(i.unit_price_egp)-num(i.item_discount_egp)-(grossTotal?orderDiscount*(num(i.quantity)*num(i.unit_price_egp)/grossTotal):0))),weights=netRows.map((n,i)=>n>0?n:(grossTotal?num(items[i].quantity)*num(items[i].unit_price_egp):0)),weightTotal=weights.reduce((a,b)=>a+b,0),actualPaid=num(o.total_paid_egp);
      let distributed=0;
      items.forEach((i,index)=>{
        const saleUnits=Math.max(0,num(i.quantity)),multiplier=Math.max(1,num(i.stock_multiplier)||1),type=i.item_type==='Accessory'?'Accessory':'Cigar',isSampler=type==='Cigar'&&(multiplier>1||(Array.isArray(i.components_snapshot)&&i.components_snapshot.length>0)),quantity=type==='Accessory'?saleUnits:saleUnits*multiplier,unitCost=num(i.unit_cost_egp)/multiplier,lineCost=unitCost*quantity;
        const actualRevenue=index===items.length-1?Math.round((actualPaid-distributed)*100)/100:Math.round((actualPaid*(weightTotal?weights[index]/weightTotal:(items.length?1/items.length:0)))*100)/100;
        distributed+=actualRevenue;
        const orderKey='customer-sale-'+String(o.id||o.submission_token||o.created_at||''),orderId=String(o.id||o.submission_token||''),key=orderKey+'|item-'+String(i.id||index),itemNameSnapshot=i.item_name_snapshot||'Unnamed item',comment=String(o.comment||''),details=[i.item_details_snapshot,o.payment_method?('Payment: '+o.payment_method):'',comment?('Order comment: '+comment):'',o.notes?('Notes: '+o.notes):''].filter(Boolean).join(' · '),salePrice=saleUnits?actualRevenue/saleUnits:0,entry={...(state.entries[key]||{}),salePrice:String(salePrice),salePriceBasis:isSampler?'per_sampler':''};
        out.push({key,order:o,item:i,type,orderId,orderKey,date:o.sale_date||o.created_at||'',supplier:'Customer: '+String(o.customer_name_snapshot||'Walk-in'),name:itemNameSnapshot,details,quantity,saleUnits,saleUnitLabel:isSampler?'sampler':type==='Accessory'?'accessory unit':'cigar stick',unitCost,lineCost,paid:actualPaid,itemPics:'',orderPics:'',entry,isSampler,isAccessory:type==='Accessory',sourceLabel:'Customer sale · '+type,isCustomerSale:true,actualRevenue,actualProfit:actualRevenue-lineCost,comment});
      });
    });
    if(!selectedOnly)state.manualRows.forEach(row=>{const key='manual-'+row.id,entry=state.entries[key]||{salePrice:''},quantity=Math.max(0,num(row.quantity)),unitCost=num(row.unitCost);state.entries[key]=entry;out.push({key,order:{id:key},item:row,type:row.type||'Cigar',orderId:key,orderKey:key,date:row.date||stamp(),supplier:row.supplier||'',name:row.name||'New item',details:row.details||'',quantity,saleUnits:quantity,saleUnitLabel:row.unitLabel||'unit',unitCost,lineCost:unitCost*quantity,paid:unitCost*quantity,itemPics:'',orderPics:'',entry,isSampler:false,isAccessory:row.type==='Accessory',isManual:true,isCustomerSale:false,sourceLabel:'Manual item',comment:'',manualRow:row})});
    return out.sort((a,b)=>new Date(a.date||0)-new Date(b.date||0)||a.orderId.localeCompare(b.orderId));
  }
  function saleMath(line){
    if(line.isCustomerSale)return{revenue:line.actualRevenue,profit:line.actualProfit,perPiece:line.quantity?line.actualProfit/line.quantity:0,hasPrice:true};
    const e=line.entry;
    if(e.legacy&&e.salePrice!=='')return{revenue:num(e.legacyRevenue),profit:num(e.legacyProfit),perPiece:num(e.legacyPerPiece),hasPrice:true};
    if(e.salePrice==null||String(e.salePrice).trim()==='')return{revenue:null,profit:null,perPiece:null,hasPrice:false};
    const sale=num(e.salePrice),revenue=line.isSampler?(e.salePriceBasis==='per_sampler'?sale*line.saleUnits:sale):sale*line.saleUnits,profit=revenue-line.lineCost;
    return{revenue,profit,perPiece:line.quantity?profit/line.quantity:0,hasPrice:true};
  }
  function summary(){
    const purchased=lines.filter(x=>!x.isCustomerSale),sold=lines.filter(x=>x.isCustomerSale),cigars=purchased.filter(x=>!x.isAccessory).reduce((n,x)=>n+x.quantity,0),accessories=purchased.filter(x=>x.isAccessory).reduce((n,x)=>n+x.quantity,0),supplierPaidOrders=new Map(),customerPaidOrders=new Map();
    purchased.forEach(x=>{if(!supplierPaidOrders.has(x.orderKey))supplierPaidOrders.set(x.orderKey,x.paid)});
    sold.forEach(x=>{if(!customerPaidOrders.has(x.orderKey))customerPaidOrders.set(x.orderKey,x.paid)});
    const supplierPaid=[...supplierPaidOrders.values()].reduce((a,b)=>a+b,0),customerReceipts=[...customerPaidOrders.values()].reduce((a,b)=>a+b,0),cost=purchased.reduce((n,x)=>n+x.lineCost,0),potential=purchased.map(saleMath),realized=sold.map(saleMath),potentialRevenue=potential.reduce((n,x)=>n+(x.revenue??0),0),potentialProfit=potential.reduce((n,x)=>n+(x.profit??0),0),realizedProfit=realized.reduce((n,x)=>n+x.profit,0),missing=potential.filter(x=>!x.hasPrice).length;
    const cards=[['Cigars purchased (samplers counted)',cigars],['Accessory units purchased',accessories],['Supplier actual paid',money(supplierPaid)+' EGP'],['Customer receipts',money(customerReceipts)+' EGP'],['Purchased item cost',money(cost)+' EGP'],['Potential sale total',money(potentialRevenue)+' EGP'],['Potential profit',money(potentialProfit)+' EGP'],['Realized profit',money(realizedProfit)+' EGP'],['Prices to enter',missing]];
    const el=document.getElementById('salesTrackingSummary');if(el)el.innerHTML=cards.map(([label,value])=>'<div class="stat"><span>'+label+'</span><b>'+value+'</b></div>').join('');
  }
  function customColumns(){
    const imported=state.extraHeaders.map((header,index)=>({id:'csv-'+index,header,imported:true}));
    const custom=state.customColumns.map(column=>({id:column.id,header:column.header,imported:false}));
    return [...imported,...custom.filter(col=>!imported.some(x=>normalized(x.header)===normalized(col.header)))];
  }
  function refreshRow(line){
    const row=document.querySelector('[data-track-key="'+CSS.escape(line.key)+'"]');if(!row)return;
    const m=saleMath(line),revenue=row.querySelector('[data-label="Total sale (EGP)"]'),profit=row.querySelector('[data-label="Profit (EGP)"]'),piece=row.querySelector('[data-label="Profit / cigar or unit (EGP)"]');
    revenue.textContent=m.revenue==null?'—':money(m.revenue)+' EGP';profit.textContent=m.profit==null?'—':money(m.profit)+' EGP';piece.textContent=m.perPiece==null?'—':money(m.perPiece)+' EGP';
  }
  function render(){
    const panel=document.getElementById('salesTracking');if(!panel)return;loadState();if(window.user&&cloudLoadedUser!==window.user.id)void loadCloudEntries();lines=makeLines();
    const columns=customColumns(),headers=['Item','Quantity','Cost / unit (EGP)','Item cost (EGP)','Selling price','Total sale (EGP)','Profit (EGP)','Profit / cigar or unit (EGP)',...columns.map(x=>x.header),'Actions'];
    const rows=lines.map(line=>{const m=saleMath(line),search=normalized([line.date,line.type,line.supplier,line.name,line.details,line.orderId].join(' ')),pics=(line.itemPics||line.orderPics).split(' | ').filter(Boolean),photo=pics[0]?'<button type="button" class="trackThumbButton" data-track-photo="'+esc(line.key)+'" aria-label="View picture of '+esc(line.name)+'"><img class="trackThumb" src="'+esc(pics[0])+'" alt="" loading="lazy"></button>':'<span class="trackThumbPlaceholder" aria-hidden="true">'+(line.isAccessory?'🧰':'🚬')+'</span>',itemContent=line.isManual?'<input class="trackManualName" data-manual-field="name" data-track-key-ref="'+esc(line.key)+'" value="'+esc(line.manualRow.name)+'" placeholder="Item name">':'<b>'+esc(line.name)+'</b>',qty=line.isManual?'<input type="number" min="0" step="1" data-manual-field="quantity" data-track-key-ref="'+esc(line.key)+'" value="'+esc(line.quantity)+'">':String(line.quantity)+(line.isSampler?' <small>cigars</small><span class="trackCellNote">'+line.saleUnits+' sampler(s)</span>':'');
      const unitCost=line.isManual?'<input type="number" min="0" step=".01" data-manual-field="unitCost" data-track-key-ref="'+esc(line.key)+'" value="'+esc(line.unitCost)+'">':money(line.unitCost);
      const custom=columns.map(col=>{const value=col.imported?(line.entry.extra?.[col.header]||''):(line.entry.customCells?.[col.id]||'');return '<td data-label="'+esc(col.header)+'"><input type="text" class="trackCustomInput" data-custom-cell="'+esc(col.id)+'" data-track-key-ref="'+esc(line.key)+'" value="'+esc(value)+'" aria-label="'+esc(col.header)+' for '+esc(line.name)+'"></td>'}).join('');
      const manualType=line.isManual?'<select data-manual-field="type" data-track-key-ref="'+esc(line.key)+'"><option '+(line.isAccessory?'':'selected')+'>Cigar</option><option '+(line.isAccessory?'selected':'')+'>Accessory</option></select>':'';
      const basis=line.entry.salePriceBasis||'total_samplers',basisSelect=line.isSampler&&!line.isCustomerSale?'<select data-sale-basis="'+esc(line.key)+'" aria-label="Sampler selling price basis"><option value="total_samplers" '+(basis==='total_samplers'?'selected':'')+'>Total for all samplers</option><option value="per_sampler" '+(basis==='per_sampler'?'selected':'')+'>Per sampler × '+line.saleUnits+'</option></select>':'';
      const action=line.isManual?'<button type="button" class="btn small del" data-delete-manual="'+esc(line.key)+'" aria-label="Remove '+esc(line.name)+'">×</button>':'—';
      return '<tr data-track-search="'+esc(search)+'" data-track-key="'+esc(line.key)+'"><td class="trackItemCell" data-label="Item">'+photo+'<div class="trackItemText">'+itemContent+'<div class="trackMeta">'+esc(new Date(line.date||0).toLocaleDateString())+' · '+esc(line.sourceLabel||line.type)+' · '+esc(line.supplier||'Unknown supplier')+'</div>'+manualType+'<div class="trackDetails">'+esc(line.details)+'</div></div></td><td data-label="Quantity">'+qty+'</td><td data-label="Cost / unit (EGP)">'+unitCost+'</td><td data-label="Item cost (EGP)" title="Cost per unit × quantity">'+money(line.lineCost)+'</td><td data-label="Selling price / '+esc(line.saleUnitLabel)+'">'+basisSelect+'<input type="number" min="0" step=".01" value="'+esc(line.isCustomerSale?(line.saleUnits?line.actualRevenue/line.saleUnits:''):line.entry.salePrice??'')+'" '+(line.isCustomerSale?'readonly title="Allocated from the customer order amount paid"':'')+' data-sale-price="'+esc(line.key)+'" aria-label="Selling price per '+esc(line.saleUnitLabel)+' for '+esc(line.name)+'" placeholder="'+(line.isSampler&&basis==='total_samplers'?'Total for all':'Enter price')+'"></td><td data-label="Total sale (EGP)" title="Selling price × sale units">'+(m.revenue==null?'—':money(m.revenue))+'</td><td data-label="Profit (EGP)" title="Total sale − item cost">'+(m.profit==null?'—':money(m.profit))+'</td><td data-label="Profit / cigar or unit (EGP)" title="Profit ÷ quantity">'+(m.perPiece==null?'—':money(m.perPiece))+'</td>'+custom+'<td data-label="Actions">'+action+'</td></tr>'}).join('');
    const table=lines.length?'<div class="trackSheetWrap" style="--extra-cols:'+Math.max(columns.length,1)+'"><table class="trackSheet"><thead><tr>'+headers.map((h,i)=>'<th title="'+(i===3?'Cost per unit × quantity':i===5?'Selling price × sale units':i===6?'Total sale − item cost':i===7?'Profit ÷ cigar or unit count':'')+'">'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+rows+'</tbody></table></div>':'<div class="muted" style="padding:18px;text-align:center">Save cigar orders or accessory purchases to see them here.</div>';
    panel.innerHTML='<div class="trackHead"><div><h3>Sales &amp; profit spreadsheet</h3><div class="note">One item per row. Formulas update automatically: item cost = cost/unit × quantity; sampler sales use sampler count; profit = total sale − item cost; profit per cigar or unit = profit ÷ quantity.</div><label style="display:flex;align-items:center;gap:7px;margin-top:9px"><input id="salesTrackingSelectedOnly" type="checkbox" style="width:18px;height:18px" '+(selectedOnly?'checked':'')+'>Use selected purchase orders from Order History (customer sales stay visible)</label></div><div class="buttons"><label class="btn" for="salesTrackingImport">Import edited CSV</label><input id="salesTrackingImport" type="file" accept=".csv,text/csv" class="hidden"><button class="btn" id="salesTrackingAddColumn">＋ Add column</button><button class="btn" id="salesTrackingAddRow">＋ Add row</button><button class="btn primary" id="salesTrackingExport">Download updated CSV</button></div></div><div id="salesTrackingSummary" class="break"></div><input class="dbSearch" id="salesTrackingSearch" placeholder="Search items, suppliers, or order IDs…" style="margin:0 0 10px">'+table+'<div id="salesTrackingStatus" class="note" style="margin-top:9px"></div>';
    summary();
    window.refreshActualSalesSummary?.();
    panel.querySelectorAll('[data-sale-price]').forEach(input=>input.addEventListener('input',()=>{const line=lines.find(x=>x.key===input.dataset.salePrice);if(!line||line.isCustomerSale)return;line.entry.salePrice=input.value;delete line.entry.legacy;delete line.entry.legacyRevenue;delete line.entry.legacyProfit;delete line.entry.legacyPerPiece;state.entries[line.key]=line.entry;if(line.type==='Cigar')syncSharedCigarPrice(line.name,line.entry);saveState();refreshRow(line);summary()}));
    panel.querySelectorAll('[data-sale-basis]').forEach(select=>select.addEventListener('change',()=>{const line=lines.find(x=>x.key===select.dataset.saleBasis);if(!line)return;line.entry.salePriceBasis=select.value;delete line.entry.legacy;delete line.entry.legacyRevenue;delete line.entry.legacyProfit;delete line.entry.legacyPerPiece;state.entries[line.key]=line.entry;if(line.type==='Cigar')syncSharedCigarPrice(line.name,line.entry);saveState();refreshRow(line);summary()}));
    panel.querySelectorAll('[data-manual-field]').forEach(input=>input.addEventListener('change',()=>{const line=lines.find(x=>x.key===input.dataset.trackKeyRef);if(!line?.manualRow)return;line.manualRow[input.dataset.manualField]=input.value;if(input.dataset.manualField==='type')line.manualRow.unitLabel=input.value==='Accessory'?'accessory unit':'cigar stick';saveState();render()}));
    panel.querySelectorAll('[data-custom-cell]').forEach(input=>input.addEventListener('change',()=>{const line=lines.find(x=>x.key===input.dataset.trackKeyRef);if(!line)return;if(input.dataset.customCell.startsWith('csv-')){line.entry.extra=line.entry.extra||{};const col=columns.find(x=>x.id===input.dataset.customCell);if(col)line.entry.extra[col.header]=input.value}else{line.entry.customCells=line.entry.customCells||{};line.entry.customCells[input.dataset.customCell]=input.value}state.entries[line.key]=line.entry;saveState()}));
    panel.querySelectorAll('[data-track-photo]').forEach(button=>button.addEventListener('click',()=>{const line=lines.find(x=>x.key===button.dataset.trackPhoto),photos=(line?.itemPics||line?.orderPics||'').split(' | ').filter(Boolean);if(photos.length)window.openPhotoGallery?.(photos)}));
    document.getElementById('salesTrackingAddColumn').onclick=()=>{const header=prompt('Name for the new spreadsheet column:');if(!header?.trim())return;const name=header.trim();if(customColumns().some(x=>normalized(x.header)===normalized(name))||[...BASE_HEADERS,...CALC_HEADERS].some(x=>normalized(x)===normalized(name)))return alert('That column already exists.');state.customColumns.push({id:'custom-'+Date.now(),header:name});saveState();render()};
    document.getElementById('salesTrackingAddRow').onclick=()=>{state.manualRows.push({id:Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,7),date:stamp(),type:'Cigar',name:'',supplier:'',quantity:1,unitCost:0,unitLabel:'cigar stick'});saveState();render()};
    panel.querySelectorAll('[data-delete-manual]').forEach(button=>button.onclick=()=>{const key=button.dataset.deleteManual;state.manualRows=state.manualRows.filter(row=>'manual-'+row.id!==key);delete state.entries[key];saveState();render()});
    document.getElementById('salesTrackingExport').onclick=exportCsv;
    document.getElementById('salesTrackingImport').onchange=importCsv;
    document.getElementById('salesTrackingSelectedOnly').onchange=e=>{selectedOnly=e.target.checked;render()};
    document.getElementById('salesTrackingSearch').oninput=e=>{const q=normalized(e.target.value);panel.querySelectorAll('[data-track-search]').forEach(row=>row.hidden=!!q&&!row.dataset.trackSearch.includes(q))};
  }
  function csvRows(text){
    const rows=[];let row=[],cell='',quoted=false;const s=String(text||'').replace(/^\uFEFF/,'');
    for(let i=0;i<s.length;i++){const c=s[i];if(quoted){if(c==='"'&&s[i+1]==='"'){cell+='"';i++}else if(c==='"')quoted=false;else cell+=c}else if(c==='"')quoted=true;else if(c===','){row.push(cell);cell=''}else if(c==='\n'){row.push(cell);rows.push(row);row=[];cell=''}else if(c!=='\r')cell+=c}
    if(cell!==''||row.length){row.push(cell);rows.push(row)}return rows;
  }
  const headerKey=x=>normalized(x).replace(/[^a-z0-9]/g,'');
  function exportCsv(){
    if(!lines.length)return alert('There are no order items to export.');
    const headers=state.headerOrder.length?state.headerOrder.slice():[...BASE_HEADERS,...CALC_HEADERS];
    const column=name=>headers.findIndex(h=>headerKey(h)===headerKey(name));
    const ensureColumn=name=>{let i=column(name);if(i<0){headers.push(name);i=headers.length-1}return i};
    [...BASE_HEADERS,...CALC_HEADERS,...state.extraHeaders,...state.customColumns.map(x=>x.header)].forEach(ensureColumn);
    const rows=[headers],supplierPaidOrders=new Map(),customerPaidOrders=new Map(),writtenOrders=new Set();let cigars=0,accessories=0,potentialRevenue=0,potentialProfit=0,realizedProfit=0,purchasedCost=0;
    lines.forEach(line=>{
      const m=saleMath(line);
      if(line.isCustomerSale){if(!customerPaidOrders.has(line.orderKey))customerPaidOrders.set(line.orderKey,line.paid);realizedProfit+=m.profit||0}
      else{if(line.isAccessory)accessories+=line.quantity;else cigars+=line.quantity;purchasedCost+=line.lineCost;if(!supplierPaidOrders.has(line.orderKey))supplierPaidOrders.set(line.orderKey,line.paid);if(m.revenue!=null)potentialRevenue+=m.revenue;if(m.profit!=null)potentialProfit+=m.profit}
      const firstOrderRow=!writtenOrders.has(line.orderKey);writtenOrders.add(line.orderKey);
      const entry=line.entry,calc=[line.isCustomerSale?(line.saleUnits?line.actualRevenue/line.saleUnits:0):entry.salePrice??'',line.isSampler?(line.isCustomerSale?'per_sampler':entry.salePriceBasis||'total_samplers'):'',m.revenue==null?'':m.revenue.toFixed(2),m.profit==null?'':m.profit.toFixed(2),m.perPiece==null?'':m.perPiece.toFixed(2)];
      const row=Array(headers.length).fill('');(entry.importedCells||[]).forEach((v,i)=>{if(i<row.length)row[i]=v});
      const values=[line.date,line.sourceLabel||line.type,line.orderId,line.supplier,line.name,line.details,line.comment||'',line.quantity,line.unitCost.toFixed(2),line.lineCost.toFixed(2),firstOrderRow?line.paid.toFixed(2):'',line.itemPics,line.orderPics];
      BASE_HEADERS.forEach((h,i)=>row[column(h)]=values[i]);CALC_HEADERS.forEach((h,i)=>row[column(h)]=calc[i]);state.extraHeaders.forEach(h=>row[column(h)]=line.entry.extra?.[h]??row[column(h)]);state.customColumns.forEach(col=>row[column(col.header)]=line.entry.customCells?.[col.id]??'');
      rows.push(row);
    });
    const footer=()=>Array(headers.length).fill('');
    const addTotal=(label,baseHeader,value,customHeader)=>{const r=footer();r[0]=label;if(baseHeader)r[column(baseHeader)]=value;if(customHeader)r[column(customHeader)]=value;rows.push(r)};
    rows.push(footer());addTotal('Total supplier actual paid (EGP)','Order actual paid (EGP)',[...supplierPaidOrders.values()].reduce((a,b)=>a+b,0).toFixed(2));addTotal('Total customer receipts (EGP)','Order actual paid (EGP)',[...customerPaidOrders.values()].reduce((a,b)=>a+b,0).toFixed(2));addTotal('Total cigars purchased (sampler contents counted)','Quantity',cigars);addTotal('Total accessory units purchased','Quantity',accessories);addTotal('Total assigned item cost','Assigned item total (EGP)',purchasedCost.toFixed(2));addTotal('Total potential sale total',null,potentialRevenue.toFixed(2),REVENUE_HEADER);addTotal('Total potential profit',null,potentialProfit.toFixed(2),PROFIT_HEADER);addTotal('Total realized customer profit',null,realizedProfit.toFixed(2),PROFIT_HEADER);
    state.footerRows.forEach(saved=>{const r=footer();(Array.isArray(saved)?saved:[]).forEach((v,i)=>{if(i<r.length)r[i]=v});if(r.some(Boolean))rows.push(r)});
    const quote=v=>{const s=String(v??'');return /[",\n\r]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s};const blob=new Blob(['\ufeff'+rows.map(r=>r.map(quote).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='cigar-order-summary-'+(selectedOnly?'selected':'all')+'-'+stamp()+'.csv';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  async function importCsv(e){
    const file=e.target.files?.[0];if(!file)return;
    try{
      loadState();const rows=csvRows(await file.text());if(rows.length<2)throw new Error('The selected file has no item rows.');const headers=rows[0],idx=name=>headers.findIndex(h=>headerKey(h)===headerKey(name));
      const orderCol=idx('Order / purchase ID'),typeCol=idx('Type'),itemCol=idx('Item'),detailsCol=idx('Item details');if([orderCol,typeCol,itemCol].some(i=>i<0))throw new Error('This CSV is missing order ID, type, or item columns.');
      const saleCol=idx(SALE_HEADER),saleBasisCol=idx(SALE_BASIS_HEADER),revenueCol=idx(REVENUE_HEADER),profitCol=idx(PROFIT_HEADER),pieceCol=idx(PIECE_PROFIT_HEADER),baseKeys=new Set(BASE_HEADERS.map(headerKey)),calcKeys=new Set(CALC_HEADERS.map(headerKey));
      const extras=headers.filter(h=>h&&!baseKeys.has(headerKey(h))&&!calcKeys.has(headerKey(h))&&!/^h\d+$/i.test(h));state.extraHeaders=[...new Set([...state.extraHeaders,...extras])];state.headerOrder=headers.slice();
      const seen=new Map();let imported=0;
      rows.slice(1).forEach(row=>{
        const id=String(row[orderCol]||'').trim(),type=String(row[typeCol]||''),item=String(row[itemCol]||'').trim();if(!id||!item||/^total/i.test(item))return;
        const details=detailsCol>=0?row[detailsCol]||'':'',baseKey=[id,type,normalized(item),normalized(details)].join('|'),occ=seen.get(baseKey)||0;seen.set(baseKey,occ+1);const key=baseKey+'|'+occ,entry=state.entries[key]||{};entry.importedCells=Array.from({length:headers.length},(_,i)=>baseKeys.has(headerKey(headers[i]))||calcKeys.has(headerKey(headers[i]))?'':row[i]||'');
        if(saleCol>=0&&String(row[saleCol]??'').trim()!=='')entry.salePrice=String(num(row[saleCol]));
        if(saleBasisCol>=0&&String(row[saleBasisCol]??'').trim()!=='')entry.salePriceBasis=String(row[saleBasisCol]).trim()==='per_sampler'?'per_sampler':'total_samplers';
        if(revenueCol>=0&&String(row[revenueCol]??'').trim()!==''||profitCol>=0&&String(row[profitCol]??'').trim()!==''){
          entry.legacy=true;entry.legacyRevenue=revenueCol>=0?num(row[revenueCol]):0;entry.legacyProfit=profitCol>=0?num(row[profitCol]):0;entry.legacyPerPiece=pieceCol>=0?num(row[pieceCol]):0;
        }
        entry.extra={...(entry.extra||{})};extras.forEach(h=>{const col=headers.findIndex(x=>x===h);if(col>=0&&row[col])entry.extra[h]=row[col]});state.entries[key]=entry;imported++;
      });
      state.footerRows=rows.slice(1).filter(row=>!row[orderCol]&&row.some(Boolean)&&!/^total/i.test(String(row[0]||'')));saveState();render();const status=document.getElementById('salesTrackingStatus');if(status)status.textContent='Imported '+imported+' item rows. Existing selling prices and calculations are saved on this PWA; future order items will be added at the bottom of the CSV.';
    }catch(err){alert('Could not import this CSV: '+(err.message||err))}finally{e.target.value=''}
  }
  function show(){
    ['current','hist','db','accessories','customerOrders'].forEach(id=>document.getElementById(id)?.classList.add('hidden'));document.getElementById('salesTracking')?.classList.remove('hidden');
    ['orderTab','historyTab','dbTab','accessoryTab','salesTrackingTab','customerOrdersTab'].forEach(id=>document.getElementById(id)?.classList.remove('active'));document.getElementById('salesTrackingTab')?.classList.add('active');render();
  }
  function hide(){document.getElementById('salesTracking')?.classList.add('hidden');document.getElementById('salesTrackingTab')?.classList.remove('active')}
  document.addEventListener('DOMContentLoaded',()=>{
    document.getElementById('salesTrackingTab')?.addEventListener('click',show);
    ['orderTab','historyTab','dbTab','accessoryTab','customerOrdersTab'].forEach(id=>document.getElementById(id)?.addEventListener('click',hide));
  });
  window.findSavedSalesTrackingPrice=(type,name)=>{loadState();const wanted=normalized(name),comparable=type==='Cigar'?comparableCigarName(name):wanted,canonical=type==='Cigar'?state.entries['cigar-database|Cigar|'+comparable]:null;if(canonical&&canonical.salePrice!=null&&String(canonical.salePrice).trim()!==''){const price=Number(canonical.salePrice);if(Number.isFinite(price))return price}const matches=Object.entries(state.entries||{}).filter(([key,value])=>{const parts=key.split('|');return parts[1]===type&&(normalized(parts[2])===wanted||(type==='Cigar'&&comparableCigarName(parts[2])===comparable))&&value&&value.salePrice!=null&&String(value.salePrice).trim()!==''});for(let i=matches.length-1;i>=0;i--){const price=Number(matches[i][1].salePrice);if(Number.isFinite(price))return price}return null};
  window.renderSalesTracking=render;
  window.salesTrackingIsVisible=()=>!document.getElementById('salesTracking')?.classList.contains('hidden');
})();




