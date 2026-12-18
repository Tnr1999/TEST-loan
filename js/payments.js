/* ═══════════════════════════════════════════════
   PAYMENTS
   — 1 ครั้งที่จ่าย = 1 รายการ (daily_records) แยกกัน
   — ดอกคิด "รอบเดียว" ต่อวัน · แต่ละรายการเก็บ "ส่วนต่าง" (delta)
     ของ ดอกเก็บได้/หักต้น/ค่าแรง → รวมทุกรายการ = ยอดจริงของวัน
═══════════════════════════════════════════════ */

var _payCtx=null; // {custId,date,recId} — recId มีค่า = โหมดแก้ไขรายการนั้น

// รายการชำระของลูกค้าคนหนึ่งในวันหนึ่ง (เรียงตามเวลา)
function dayRecords(custId,date){
  return allRecords.filter(function(r){return r.customer_id===custId&&r.record_date===date})
    .sort(function(a,b){return (a.created_at||'').localeCompare(b.created_at||'')});
}
// เงินต้น ณ "ต้นวัน" (ก่อนการชำระของวันนี้) = ต้นคงเหลือปัจจุบัน + ต้นที่หักไปแล้ววันนี้
function dayBaseCustomer(c,recs){
  var prin=recs.reduce(function(s,r){return s+ +(r.principal_reduced||0)},0);
  return Object.assign({},c,{remaining_principal:round2(c.remaining_principal+prin)});
}
function hhmm(ts){if(!ts)return'';try{return new Date(ts).toLocaleTimeString('th-TH',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Bangkok'})}catch(e){return''}}

// คำนวณ "ส่วนต่าง" ของแต่ละรายการแบบสะสม (ดอกคิดรอบเดียว)
// advance=true → ส่วนเกินดอกงวดนี้ตีเป็น "ดอกล่วงหน้า" (ข้ามงวดถัดไป) แทนการหักเงินต้น
function computeDayDeltas(baseC0,entries,advance,date){
  var prevInt=0,prevPrin=0,prevWage=0,cumPaid=0,cumPen=0,out=[],closing=false,remaining=baseC0.remaining_principal,shortOfClose=false,closeNeeded=0;
  entries.forEach(function(e){
    cumPaid=round2(cumPaid+(+e.amount_paid||0));
    cumPen=round2(cumPen+(+e.penalty||0));
    var cum=payCalc(baseC0,cumPaid,cumPen,advance,date);
    out.push({
      interest_due:cum.interest_due,
      interest_collected:round2(cum.interest_collected-prevInt),
      principal_reduced:round2(cum.principal_reduced-prevPrin),
      remaining_principal:cum.remaining_principal,
      wage:round2(cum.wage-prevWage),
      payment_status:cum.payment_status,
      advance_cycles:cum.advance_cycles||0
    });
    prevInt=cum.interest_collected;prevPrin=cum.principal_reduced;prevWage=cum.wage;
    closing=!!cum.closing;remaining=cum.remaining_principal;
    shortOfClose=!!cum.shortOfClose;closeNeeded=cum.closeNeeded;
  });
  return{deltas:out,closing:closing,remaining:remaining,shortOfClose:shortOfClose,closeNeeded:closeNeeded};
}

function openPayment(custId,date,editId){
  if(!canEdit()){toast('คุณไม่มีสิทธิ์รับเงิน','err');return}
  var c=allCustomers.find(function(x){return x.id===custId});if(!c)return;
  if(c.status==='lost'&&!canReturnCredit()){toast('คืนเครดิต (ลูกค้าตาย) ได้เฉพาะ Owner หรือหัวหน้ากอง','err');return}
  // สัญญาปิดแล้ว = รับเงินไม่ได้ (เดิมเปิดได้ → เกิดแถว "ไม่จ่าย" ขยะ/เปิดสัญญาที่ปิดแล้วกลับมา)
  if(c.status==='closed'){toast('สัญญานี้ปิดแล้ว — รับเงินไม่ได้','err');return}
  // ต้นเหลือ 0 แต่สัญญายังเปิดค้าง (ข้อมูลเก่าจากบั๊กจ่ายไม่ครบยอดปิด) → ปิดสัญญาให้ ไม่เปิดหน้ารับเงิน
  if(+c.remaining_principal<=0&&c.status!=='lost'){closeZeroPrincipalLoan(c);return}
  var recs=dayRecords(custId,date);
  var editRec=editId?recs.find(function(r){return r.id===editId}):null;
  var mode=editRec?'edit':(recs.length?'add':'new');
  _payCtx={custId:custId,date:date,recId:editRec?editId:null};

  var baseC0=dayBaseCustomer(c,recs);
  var due=interestDue(baseC0,date),close=closeAmount(baseC0,date); // ดอก/ยอดปิด ณ วันที่บันทึก (ค้างหลายงวด = สะสม)
  var prevPaid=recs.reduce(function(s,r){return s+ +(r.amount_paid||0)},0);
  var prevInt=recs.reduce(function(s,r){return s+ +(r.interest_collected||0)},0);
  var prevPen=recs.reduce(function(s,r){return s+ +(r.penalty||0)},0);
  var remInt=round2(due-prevInt), remClose=round2(close-prevPaid); // ส่วนที่เหลือเพื่อจ่ายให้ครบ

  document.getElementById('modal-payment-title').textContent=custCode(c)+' '+c.full_name;

  // ── บล็อกรายการที่จ่ายไปแล้ววันนี้ ──
  var listHtml='';
  if(recs.length){
    listHtml='<div class="paid-today"><div class="paid-today-head"><span>จ่ายไปแล้ววันนี้</span>'+
      '<b>฿'+fmt(prevPaid)+(prevPen>0?' <span style="color:var(--red);font-weight:500">+ปรับ ฿'+fmt(prevPen)+'</span>':'')+'</b></div>';
    recs.forEach(function(r,i){
      var editing=editRec&&r.id===editId;
      listHtml+='<div class="paid-today-row'+(editing?' editing':'')+'">'+
        '<span class="pt-i">#'+(i+1)+(r.created_at?' · '+hhmm(r.created_at):'')+'</span>'+
        '<span class="pt-amt mono">฿'+fmt(r.amount_paid)+(r.penalty>0?' <span style="color:var(--red)">+'+fmt(r.penalty)+'</span>':'')+'</span>'+
        (editing?'<span class="pt-edit" style="color:var(--gold)">กำลังแก้</span>'
                :'<button class="pt-edit" onclick="openPayment(\''+custId+'\',\''+date+'\',\''+r.id+'\')">แก้</button>')+
        '</div>';
    });
    listHtml+='</div>';
  }

  // ── ปุ่มลัด ──
  var quick='<button class="quick-btn" onclick="setPayAmt(0)">↺ รีเซ็ต</button>';
  if(mode==='new'){
    if(!c.principal_only)quick+='<button class="quick-btn" onclick="setPayAmt('+due+')">ดอก ฿'+fmt(due)+'</button>';
    quick+='<button class="quick-btn" onclick="setPayAmt('+close+')">'+(c.principal_only?'ผ่อนหมด':'ปิดยอด')+' ฿'+fmt(close)+'</button>';
  }else if(mode==='add'){
    if(remInt>0)quick+='<button class="quick-btn" onclick="setPayAmt('+remInt+')">ดอกที่เหลือ ฿'+fmt(remInt)+'</button>';
    if(remClose>0)quick+='<button class="quick-btn" onclick="setPayAmt('+remClose+')">ปิดยอด ฿'+fmt(remClose)+'</button>';
  }

  var amtLabel=mode==='edit'?'แก้ไขจำนวนรายการนี้ (บาท)':(c.principal_only?(mode==='add'?'ผ่อนต้นเพิ่ม (บาท)':'ผ่อนต้น (บาท)'):(mode==='add'?'จ่ายเพิ่ม (บาท)':'จำนวนที่จ่าย (บาท)'));
  var amtVal=editRec?editRec.amount_paid:'';
  var penVal=editRec&&editRec.penalty>0?editRec.penalty:'';
  var saveLabel=mode==='edit'?'บันทึกการแก้ไข':(mode==='add'?'จ่ายเพิ่ม':'บันทึก');
  var dateTag=mode==='edit'?' <span style="color:var(--gold)">· แก้ไขรายการ</span>'
    :(recs.length?' <span style="color:var(--green)">· จ่ายเพิ่ม ('+recs.length+' รายการแล้ว)</span>':'');

  document.getElementById('modal-payment-body').innerHTML=
    '<div class="field"><label>วันที่ชำระ'+dateTag+'</label><input class="inp" id="pay-date" type="date" max="'+todayISO()+'" value="'+date+'" onchange="openPayment(\''+custId+'\',this.value)"/></div>'+
    listHtml+
    '<div style="display:flex;gap:10px;margin-bottom:14px">'+
      '<div class="stat" style="flex:1"><span class="label">เงินต้นคงเหลือ</span><span class="value" style="font-size:1.1rem">฿'+fmt(c.remaining_principal)+'</span></div>'+
      (c.principal_only
        ?'<div class="stat" style="flex:1"><span class="label" style="color:var(--cyan)">โหมดผ่อนต้น</span><span class="value" style="font-size:1.05rem;color:var(--cyan)">ไม่คิดดอก</span></div>'
        :'<div class="stat" style="flex:1"><span class="label" style="color:var(--amber)">'+(mode==='add'&&remInt>0?'ดอกที่เหลือ':'ดอกที่ต้องจ่าย')+'</span><span class="value" style="font-size:1.1rem;color:var(--amber)">฿'+fmt(mode==='add'?Math.max(0,remInt):due)+'</span></div>')+
    '</div>'+
    '<div class="quick-btns">'+quick+'</div>'+
    '<div class="field"><label>'+amtLabel+'</label><input class="inp mono" id="pay-amount" type="number" min="0" step="0.01" placeholder="0.00" value="'+amtVal+'" oninput="updatePayCalc()"/></div>'+
    (c.principal_only||c.status==='lost'?'':
      '<label class="adv-toggle">'+
        '<input type="checkbox" id="pay-advance" onchange="updatePayCalc()"'+(editRec&&editRec.advance_cycles>0?' checked':'')+'/>'+
        '<span class="adv-toggle-box">'+
          '<span class="adv-toggle-ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="13 17 18 12 13 7"/><polyline points="6 17 11 12 6 7"/></svg></span>'+
          '<span class="adv-toggle-txt"><b>จ่ายล่วงหน้า</b><small>ส่วนเกินดอกงวดนี้ = ดอกล่วงหน้า เลื่อนกำหนดถัดไป แทนหักต้น</small></span>'+
          '<span class="adv-toggle-sw"><span class="adv-toggle-dot"></span></span>'+
        '</span>'+
      '</label>')+
    // ช่องค่าปรับ = พับเก็บไว้ (กันเผลอกรอกซ้ำกับช่องจำนวนเงิน) · มีค่าปรับเดิมอยู่ = เปิดไว้เลย
    '<button type="button" class="pen-add-btn" id="pen-add" onclick="showPenaltyField()"'+(penVal?' style="display:none"':'')+'>+ เพิ่มค่าปรับ</button>'+
    '<div class="field" id="pen-field"'+(penVal?'':' style="display:none"')+'><label>ค่าปรับ (บาท)'+(mode==='add'?' · เพิ่มรอบนี้':'')+'</label><input class="inp mono" id="pay-penalty" type="number" min="0" step="0.01" placeholder="0.00" value="'+penVal+'" oninput="updatePayCalc()"/></div>'+
    '<div id="pay-calc"></div>'+
    '<div style="text-align:right;font-size:0.74rem;color:var(--muted);margin-top:10px">ยอดปิดสินเชื่อ: ฿'+fmt(close)+'</div>'+
    '<div class="modal-foot" style="margin:18px -20px -20px;padding:16px 20px">'+
      '<button class="btn btn-ghost btn-block" onclick="closeModal(\'modal-payment\')">ยกเลิก</button>'+
      '<button class="btn btn-gold btn-block" id="pay-save-btn" onclick="savePayment()">'+saveLabel+'</button>'+
    '</div>';
  openModal('modal-payment');
  updatePayCalc();
}
function setPayAmt(v){var el=document.getElementById('pay-amount');if(!el)return;el.value=v;updatePayCalc()}
// สัญญาที่ต้นเหลือ 0 แต่ยังไม่ปิด — ยืนยันแล้วปิดให้ (ไม่สร้างรายการรับเงิน ไม่มีเงินเข้า)
async function closeZeroPrincipalLoan(c){
  var ok=await showConfirm({icon:'✓',title:'ปิดสัญญา',msg:'"'+c.full_name+'" เงินต้นเหลือ ฿0 แล้วแต่สัญญายังเปิดค้างอยู่\nปิดสัญญาเลยไหม? (ไม่มีรายการรับเงินเกิดขึ้น)',okText:'ปิดสัญญา',okClass:'btn-green'});
  if(!ok)return;
  var res=await _sb.from('loans').update({status:'closed'}).eq('id',c.id).eq('remaining_principal',0);
  if(res.error){toast('ล้มเหลว: '+res.error.message,'err');return}
  toast('✅ ปิดสัญญาแล้ว','ok');await refreshLoan(c.id);
}
// เปิดช่องค่าปรับ (พับไว้เป็นค่าเริ่มต้น กันเผลอกรอกซ้ำกับช่องจำนวนเงิน)
function showPenaltyField(){
  var f=document.getElementById('pen-field'),a=document.getElementById('pen-add');
  if(f)f.style.display='';
  if(a)a.style.display='none';
  var el=document.getElementById('pay-penalty');if(el)el.focus();
}

// คำนวณการชำระ (รายการเดียว/สะสม) + ตรวจ "ปิดสัญญา" และกันเงินต้นติดลบ
// ค่าแรง = (ดอกที่เก็บได้ + ค่าปรับ + ค่าธรรมเนียมบ้าน[เฉพาะวันปิดสัญญา]) × 20%
function payCalc(c,amt,pen,advance,date){
  pen=+pen||0;
  var close=closeAmount(c,date),due=interestDue(c,date);
  if(c.principal_only){
    // โหมดผ่อนต้น: ไม่คิดดอก · เงินทั้งหมดลดต้น · ปิดเมื่อต้นหมด · ผ่อนต้นไม่นับเป็นรายได้ (ไม่มีค่าแรง)
    var pr=Math.min(round2(amt),c.remaining_principal);
    var rem=round2(c.remaining_principal-pr);
    var closing=rem<=0&&amt>0;
    return{interest_due:0,interest_collected:0,principal_reduced:pr,remaining_principal:rem,
      wage:round2(pen*0.20),payment_status:pr>0?(closing?'overpaid':'partial'):'unpaid',closing:closing};
  }
  if(close>0&&amt>=close){
    // จ่ายครบยอดปิด → ปิดสัญญา: เก็บดอกรอบนี้ + คืนต้นทั้งหมด + ค่าธรรมเนียมบ้าน
    // payment_status='closed' (ไม่ใช่ 'overpaid') เพื่อให้ประวัติแสดง "ปิดสัญญา" ชัด แยกจากจ่ายเกินธรรมดา
    return{interest_due:due,interest_collected:due,principal_reduced:+c.remaining_principal,
      remaining_principal:0,wage:round2((due+pen+(c.branch_fee||0))*0.20),payment_status:'closed',closing:true};
  }
  // จ่ายล่วงหน้า — ส่วนเกินดอกงวดนี้ (amt>due) ตีเป็นดอกล่วงหน้าเต็มงวดๆ (ปัดลง) แทนหักต้น
  // วันเบิก due=0 (วันนี้ฟรี) → จ่ายล่วงหน้าได้เต็มจำนวน (per>0 พอ ไม่ต้องรอ due>0)
  var calc=(advance&&interestPerCycle(c)>0&&amt>due)?calcAdvance(c,amt,pen,due):calcPayment(c,amt,pen,date);
  // กันต้นติดลบ: หักต้นได้ไม่เกินต้นคงเหลือ
  // จ่ายพอล้างต้นแต่ "ยังไม่ถึงยอดปิด" (ขาดค่าธรรมเนียมบ้าน) → ห้ามบันทึก (shortOfClose) ต้องจ่ายครบยอดปิดถึงจะปิดสัญญา
  // เดิมต้นถูกตัดเหลือ 0 แต่สัญญายังเปิดค้าง (สัญญา "ต้น ฿0 ยังไม่ปิด") แล้วรับเงิน ฿0 ซ้ำเกิดแถว "ไม่จ่าย/ต้น ฿0"
  var shortOfClose=false;
  if(calc.principal_reduced>=c.remaining_principal&&c.remaining_principal>0){
    shortOfClose=true;
    calc.principal_reduced=+c.remaining_principal;
    calc.remaining_principal=0;
  }
  calc.shortOfClose=shortOfClose;
  calc.closeNeeded=close;
  calc.closing=false;
  if(calc.advance_cycles==null)calc.advance_cycles=0;
  return calc;
}
// ดอกล่วงหน้า: จ่ายเกิน "ดอกที่ค้างทั้งหมด (due)" แล้ว ทุกๆ 1 งวด (ดอกต่องวด) ที่เกินมา = ล่วงหน้า 1 งวดเต็ม · เศษไม่ครบงวด → ลดต้น
function calcAdvance(c,amt,pen,due){
  amt=+amt||0;
  var per=interestPerCycle(c)||due;
  var extraCycles=Math.min(60,Math.max(0,Math.floor((amt-due)/per+1e-9)));
  var ic=round2(due+per*extraCycles);
  var pr=round2(amt-ic);
  return{interest_due:due,interest_collected:ic,principal_reduced:pr,
    remaining_principal:round2(c.remaining_principal-pr),
    wage:round2((ic+pen)*0.20),payment_status:'advance',advance_cycles:extraCycles};
}
// อ่านค่าจากฟอร์มรับเงิน (จำนวน/ค่าปรับ/สวิตช์จ่ายล่วงหน้า) — จุดเดียว ใช้ทั้ง preview และ save กันค่าไม่ตรงกัน
function readPayInputs(){
  var penEl=document.getElementById('pay-penalty'),advEl=document.getElementById('pay-advance');
  return{
    amt:Math.max(0,parseFloat(document.getElementById('pay-amount').value)||0),
    pen:penEl?Math.max(0,parseFloat(penEl.value)||0):0,
    advance:advEl?advEl.checked:false
  };
}
// รายการของวันหลังรวมค่าที่กรอก — แก้ไข (recId) = แทนค่ารายการนั้น · จ่ายเพิ่ม/ครั้งแรก = ต่อท้าย
function buildDayEntries(recs,recId,amt,pen,extra){
  return recId
    ?recs.map(function(r){return r.id===recId?Object.assign({},r,{amount_paid:amt,penalty:pen}):r})
    :recs.concat([Object.assign({amount_paid:amt,penalty:pen},extra||{})]);
}
function updatePayCalc(){
  if(!_payCtx)return;
  var c=allCustomers.find(function(x){return x.id===_payCtx.custId});if(!c)return;
  var recs=dayRecords(_payCtx.custId,_payCtx.date);
  var baseC0=dayBaseCustomer(c,recs);
  var inp=readPayInputs(),amt=inp.amt,pen=inp.pen;

  // ยอดสะสมทั้งวันหลังรายการนี้
  var entries=buildDayEntries(recs,_payCtx.recId,amt,pen);
  var cumPaid=entries.reduce(function(s,e){return s+ +(e.amount_paid||0)},0);
  var cumPen=entries.reduce(function(s,e){return s+ +(e.penalty||0)},0);
  var calc=payCalc(baseC0,cumPaid,cumPen,inp.advance,_payCtx.date);

  // จ่ายพอล้างต้นแต่ไม่ถึงยอดปิด → บันทึกไม่ได้ (ต้องจ่ายครบยอดปิด หรือจ่ายน้อยลง)
  var saveBtn=document.getElementById('pay-save-btn');if(saveBtn)saveBtn.disabled=!!calc.shortOfClose;
  var lbl=calc.shortOfClose?['⚠ ไม่ถึงยอดปิด','var(--red)']
    :calc.closing?['✓ ปิดสัญญา','var(--green)']
    :calc.payment_status==='advance'?['จ่ายล่วงหน้า +'+calc.advance_cycles+' งวด','var(--purple)']
    :{unpaid:['ไม่จ่าย','var(--muted)'],partial:['จ่ายบางส่วน','var(--amber)'],exact:['จ่ายครบดอก','var(--green)'],overpaid:['จ่ายเกิน (หักต้น)','var(--cyan)'],closed:['✓ ปิดสัญญา','var(--green)']}[calc.payment_status];
  var multi=recs.length>0;
  var h='<div class="calc-box"><div class="calc-title">ผลการคำนวณ'+(multi?' (รวมทั้งวัน)':'')+'</div>'+
    '<div class="calc-row"><span class="k">สถานะ</span><span class="v" style="color:'+lbl[1]+'">'+lbl[0]+'</span></div>';
  if(calc.shortOfClose)h+='<div class="field-hint" style="color:var(--red);margin:6px 0">จ่ายถึงต้นแล้วแต่ยังไม่ครบยอดปิด ฿'+fmt(calc.closeNeeded)+' (ขาดค่าธรรมเนียมบ้าน) — ต้องจ่ายครบยอดปิดถึงจะปิดสัญญาได้ หรือจ่ายให้น้อยกว่านี้</div>';
  // ค้างหลายงวด → โชว์ยอดดอกสะสมให้คนเก็บเห็นชัด
  var cyc=cyclesDue(baseC0,_payCtx.date);
  if(cyc>1&&!baseC0.principal_only)h+='<div class="calc-row"><span class="k" style="color:var(--red)">ดอกค้างสะสม '+cyc+' งวด</span><span class="v" style="color:var(--red)">฿'+fmt(interestDue(baseC0,_payCtx.date))+'</span></div>';
  h+=
    '<div class="calc-row"><span class="k">ดอกที่เก็บได้'+(multi?'รวม':'')+'</span><span class="v" style="color:var(--green)">฿'+fmt(calc.interest_collected)+'</span></div>';
  if(calc.advance_cycles>0){
    // จุดอ้างอิงใหม่ = วันนี้ + (งวดล่วงหน้า × ระยะ) → วันครบกำหนดจริงถัดไป = จุดอ้างอิง + อีก 1 งวด
    var nextDue=addDaysISO(_payCtx.date,baseC0.collection_interval*(calc.advance_cycles+1));
    h+='<div class="calc-row"><span class="k" style="color:var(--purple)">ครบกำหนดงวดถัดไป</span><span class="v" style="color:var(--purple)">'+thDate(nextDue)+'</span></div>';
  }
  if(calc.principal_reduced>0)h+='<div class="calc-row"><span class="k">'+(calc.closing?'คืนเงินต้น':'หักเงินต้น'+(multi?'รวม':''))+'</span><span class="v" style="color:var(--cyan)">฿'+fmt(calc.principal_reduced)+'</span></div>';
  if(calc.closing&&c.branch_fee>0)h+='<div class="calc-row"><span class="k">ค่าธรรมเนียมบ้าน</span><span class="v">฿'+fmt(c.branch_fee)+'</span></div>';
  h+='<div class="calc-row"><span class="k">เงินต้นคงเหลือใหม่</span><span class="v">฿'+fmt(calc.remaining_principal)+'</span></div>';
  if(cumPen>0)h+='<div class="calc-row"><span class="k">ค่าปรับ'+(multi?'รวม':'')+'</span><span class="v" style="color:var(--red)">฿'+fmt(cumPen)+'</span></div>';
  if(multi&&!_payCtx.recId)h+='<div class="calc-row"><span class="k" style="color:var(--gold)">เก็บเพิ่มรอบนี้</span><span class="v" style="color:var(--gold)">฿'+fmt(amt+pen)+'</span></div>';
  h+='<div class="calc-row" style="border-top:1px solid var(--border2);margin-top:4px;padding-top:6px"><span class="k" style="font-weight:600">รวมรับเงิน'+(multi?'ทั้งวัน':'วันนี้')+'</span><span class="v" style="font-weight:700;color:var(--gold)">฿'+fmt(cumPaid+cumPen)+'</span></div></div>';
  document.getElementById('pay-calc').innerHTML=h;
}
async function savePayment(){
  if(!_payCtx)return;
  if(!canEdit()){toast('คุณไม่มีสิทธิ์รับเงิน','err');return}
  var custId=_payCtx.custId,date=_payCtx.date,recId=_payCtx.recId;
  var c=allCustomers.find(function(x){return x.id===custId});
  if(c&&c.status==='lost'&&!canReturnCredit()){toast('คืนเครดิต (ลูกค้าตาย) ได้เฉพาะ Owner หรือหัวหน้ากอง','err');return}
  if(date>todayISO()){toast('บันทึกได้เฉพาะวันนี้หรือย้อนหลัง','err');return;}
  if(c&&c.status==='closed'){toast('สัญญานี้ปิดแล้ว — รับเงินไม่ได้','err');return}
  var inp=readPayInputs(),amt=inp.amt,pen=inp.pen;

  var recs=dayRecords(custId,date);
  var baseC0=dayBaseCustomer(c,recs);
  var entries=buildDayEntries(recs,recId,amt,pen,{_new:true,recorded_by:currentUser.id});
  var R=computeDayDeltas(baseC0,entries,inp.advance,date);
  // จ่ายพอล้างต้นแต่ไม่ถึงยอดปิด → บล็อก (ต้องจ่ายครบยอดปิดถึงจะปิดสัญญา)
  if(R.shortOfClose){toast('ยังไม่ถึงยอดปิด ฿'+fmt(R.closeNeeded)+' — ต้องจ่ายครบยอดปิด (รวมค่าธรรมเนียมบ้าน) หรือจ่ายให้น้อยกว่านี้','err');return}
  var totalPaid=entries.reduce(function(s,e){return s+ +(e.amount_paid||0)},0);
  var advanceCycles=R.deltas.length?(R.deltas[R.deltas.length-1].advance_cycles||0):0;

  // ยืนยันก่อน "ปิดสัญญา"
  if(R.closing){
    var okClose=await showConfirm({icon:'✓',title:'ปิดสัญญา',msg:'ยอดนี้จะปิดสัญญาของ "'+c.full_name+'"\nปิดแล้วลูกค้าจะหายจากรายการเก็บ — ยืนยัน?',okText:'ปิดสัญญา',okClass:'btn-green'});
    if(!okClose)return;
  }
  var btn=document.getElementById('pay-save-btn');btn.innerHTML='<span class="spin"></span>';btn.disabled=true;

  // ตรวจข้อมูลสดจาก DB ก่อนเขียน — เครื่องอื่นอาจรับเงิน/ปิด/แก้สัญญานี้ไปแล้วระหว่างที่หน้านี้เปิดค้าง
  // (คำนวณจากข้อมูลเก่าในเครื่อง → ดอกถูกนับซ้ำ/ยอดต้นเพี้ยน) · ไม่ตรง = ยกเลิก ให้โหลดใหม่แล้วทำซ้ำ
  var fl=await _sb.from('loans').select('remaining_principal,last_collection_date,status').eq('id',custId).maybeSingle();
  var fr=await _sb.from('daily_records').select('id').eq('loan_id',custId).eq('record_date',date);
  if(fl.error||fr.error||!fl.data){toast('ตรวจข้อมูลล่าสุดไม่สำเร็จ — ลองใหม่อีกครั้ง','err');btn.disabled=false;btn.textContent='บันทึก';return}
  var liveIds=(fr.data||[]).map(function(x){return x.id}).sort().join(','),memIds=recs.map(function(x){return x.id}).sort().join(',');
  if(fl.data.status==='closed'||round2(fl.data.remaining_principal)!==round2(c.remaining_principal)
     ||(fl.data.last_collection_date||null)!==(c.last_collection_date||null)||liveIds!==memIds){
    toast('ข้อมูลสัญญานี้เพิ่งถูกเปลี่ยนจากเครื่องอื่น — โหลดใหม่แล้ว กรุณาตรวจแล้วบันทึกอีกครั้ง','err');
    closeModal('modal-payment');await refreshLoan(custId,date);return;
  }

  // เขียนทุกรายการของวัน (delta อาจเปลี่ยนเมื่อแก้ไขรายการกลางวัน) + insert รายการใหม่
  for(var i=0;i<entries.length;i++){
    var e=entries[i],d=R.deltas[i];
    var payload={loan_id:custId,record_date:date,interest_due:d.interest_due,amount_paid:+e.amount_paid||0,
      interest_collected:d.interest_collected,principal_reduced:d.principal_reduced,
      remaining_principal:d.remaining_principal,wage:d.wage,payment_status:d.payment_status,
      penalty:+e.penalty||0,recorded_by:e.recorded_by||currentUser.id};
    // ใส่เมื่อมีค่าใหม่ หรือรายการเดิมเคยเป็นจ่ายล่วงหน้า (ต้องรีเซ็ตเป็น 0 ตอนแก้ไข) — ไม่ใส่เลยเมื่อไม่เกี่ยว เผื่อยังไม่รัน migration phase13
    if(d.advance_cycles>0||(+e.advance_cycles||0)>0)payload.advance_cycles=d.advance_cycles||0;
    var res=e._new?await _sb.from('daily_records').insert(payload):await _sb.from('daily_records').update(payload).eq('id',e.id);
    if(res.error){
      if(i>0){
        // เขียนไปแล้วบางรายการ — ห้ามให้กดบันทึกซ้ำ (จะได้แถวซ้ำ) โหลดสถานะจริงมาให้ตรวจแทน
        toast('บันทึกไม่ครบ: '+res.error.message+' — โหลดข้อมูลล่าสุดแล้ว กรุณาตรวจรายการก่อนบันทึกใหม่','err');
        closeModal('modal-payment');await refreshLoan(custId,date);return;
      }
      toast('บันทึกล้มเหลว: '+res.error.message,'err');btn.disabled=false;btn.textContent='บันทึก';return;
    }
  }

  // update customer
  var upd={remaining_principal:R.remaining};
  if(totalPaid>0)upd.last_collection_date=advanceCycles>0?addDaysISO(date,c.collection_interval*advanceCycles):date;
  if(R.closing){
    upd.status='closed';upd.close_amount=closeAmount(baseC0,date);
  }else if(c.status!=='lost'&&totalPaid>0){
    upd.status='normal';
  }
  var up=await _sb.from('loans').update(upd).eq('id',custId);
  if(up.error)up=await _sb.from('loans').update(upd).eq('id',custId);   // ลองอีกครั้ง (เน็ตสะดุด)
  if(up.error){
    // รายการรับเงินถูกบันทึกแล้วแต่ยอดสัญญายังไม่อัปเดต — บอกให้ชัด ห้ามกดบันทึกซ้ำ
    toast('⚠️ บันทึกรายการแล้วแต่อัปเดตยอดสัญญาไม่สำเร็จ: '+up.error.message+' — ห้ามบันทึกซ้ำ แจ้ง Owner ตรวจ','err');
    closeModal('modal-payment');await refreshLoan(custId,date);return;
  }

  toast(recId?'✅ แก้ไขสำเร็จ':'✅ บันทึกสำเร็จ','ok');
  closeModal('modal-payment');
  await refreshLoan(custId,date);   // โหลดเฉพาะสัญญานี้ ไม่ดึงทั้ง DB (ประหยัด egress)
  if(document.getElementById('modal-detail').classList.contains('open')&&currentDetailId)openDetail(currentDetailId);
}
