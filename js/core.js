/* ═══════════════════════════════════════════════
   CONFIG — แก้ 2 ค่านี้ให้ตรงกับ Supabase project
═══════════════════════════════════════════════ */
var SUPABASE_URL = 'https://ehtocpsupbbihikilton.supabase.co';
var SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVodG9jcHN1cGJiaWhpa2lsdG9uIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzk0MzE5OTgsImV4cCI6MjA5NTAwNzk5OH0.xH7sRG4Qsg0SslP7_PCbsNIy_KDTVd7fC8JbxhjzdoI';

var _sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
var SESSION_KEY = 'loan_session_v1';

/* ═══ STATE ═══ */
var currentUser = null;
var allBranches = [], allCustomers = [], allRecords = [], allUsers = [], allUserBranches = [];
var allGroups = [], allPersons = [], allLoans = [], allUserGroups = [], allDisbursements = [];
var allAlerts = []; // แจ้งเตือน Owner (กันโกง) — โหลดเฉพาะ owner
var currentDetailId = null;
var custView = 'today';
var custGroupId = '';
var custBranchId = '';
var dashGroupId = '';
var dashBranchId = '';

/* ═══ UTILS ═══ */
function toISO(d){return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')}
// ── วันทำงานของระบบ: ตัดวันตอน "ตี 4" เวลาไทย ──
// 00:00–03:59 ยังนับเป็น "วันเดิม" (เก็บเงินรอบดึกไม่ข้ามวัน) · ตี 4 เป็นต้นไป = วันใหม่
// ล็อก Asia/Bangkok (UTC+7 คงที่) ไม่อิง timezone เครื่อง — เครื่องตั้งโซนเวลาผิดก็ไม่เพี้ยน
var DAY_CUTOFF_HOUR=4;
function todayISO(){
  var d=new Date(Date.now()+(7-DAY_CUTOFF_HOUR)*3600000);   // เลื่อนเป็นเวลาไทย แล้วถอยเท่าเวลาตัดวัน → อ่านวันที่แบบ UTC
  return d.getUTCFullYear()+'-'+String(d.getUTCMonth()+1).padStart(2,'0')+'-'+String(d.getUTCDate()).padStart(2,'0');
}
function daysBetween(a,b){return Math.round((new Date(b+'T00:00:00')-new Date(a+'T00:00:00'))/(86400000))}
function addDaysISO(iso,n){var d=new Date(iso+'T00:00:00');d.setDate(d.getDate()+(+n||0));return toISO(d)}
// ── เก็บประวัติการชำระ (daily_records) ย้อนหลังจำกัด — เก่ากว่านี้ลบถาวรจาก DB อัตโนมัติ ──
var RETENTION_MONTHS=6;
function retentionCutoffISO(){                               // วันนี้ − 6 เดือน (วันเกินท้ายเดือน = ปัดเป็นวันสุดท้ายของเดือนนั้น)
  var p=todayISO().split('-'),d=new Date(Date.UTC(+p[0],+p[1]-1-RETENTION_MONTHS,1));
  var last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();
  d.setUTCDate(Math.min(+p[2],last));
  return d.toISOString().slice(0,10);
}
/* ═══ CACHE ในเครื่อง (IndexedDB) — ประวัติเก่า (>45 วัน) ============================
   ปัญหาที่แก้: ข้อมูลย้อนหลังนอกช่วง RECENT_DAYS ถูกโหลดเต็มก้อนซ้ำทุกครั้งที่เปิด/รีเฟรชแอป
   (พบจริง: daily_records โต >70,000 แถว — พนักงานเปิดแอปเก็บเงินหลายรอบ/วัน = โหลดก้อนเดิมซ้ำ
   ไม่เคยจำไว้เลย หนักมากบนมือถือ/เน็ตช้า) → cache ไว้ในเครื่อง โหลดเต็มก้อนแค่ "วันละครั้งต่อเครื่อง"
   (มิเรอร์ pattern เดียวกับ purgeOldRecords ที่ใช้ localStorage บอกว่าทำไปแล้ววันนี้หรือยัง)
   ข้อมูลเก่ากว่า 45 วันแทบไม่มีการแก้ไขแล้ว (ต่างจากข้อมูลในช่วงล่าสุดที่ยังโหลดสดทุกครั้งตามปกติ)
   ถ้าเครื่องไม่รองรับ IndexedDB หรือมีปัญหาใดๆ = ถอยไปโหลดสดทุกครั้งแบบเดิม (ไม่กระทบความถูกต้อง) */
var CACHE_DB_NAME='loan_cache_v1';
var _cacheDBPromise=null;
function openCacheDB(){
  if(_cacheDBPromise)return _cacheDBPromise;
  _cacheDBPromise=new Promise(function(resolve,reject){
    if(typeof indexedDB==='undefined'){reject(new Error('no indexeddb'));return}
    var req=indexedDB.open(CACHE_DB_NAME,1);
    req.onupgradeneeded=function(){
      var db=req.result;
      if(!db.objectStoreNames.contains('daily_records_old'))db.createObjectStore('daily_records_old',{keyPath:'id'});
      if(!db.objectStoreNames.contains('disbursements_old'))db.createObjectStore('disbursements_old',{keyPath:'id'});
    };
    req.onsuccess=function(){resolve(req.result)};
    req.onerror=function(){reject(req.error)};
  });
  return _cacheDBPromise;
}
function cacheGetAll(store){
  return openCacheDB().then(function(db){
    return new Promise(function(resolve,reject){
      var tx=db.transaction(store,'readonly'),req=tx.objectStore(store).getAll();
      req.onsuccess=function(){resolve(req.result||[])};
      req.onerror=function(){reject(req.error)};
    });
  }).catch(function(){return null});   // null = อ่าน cache ไม่ได้ (เครื่องไม่รองรับ/พลาด) → ผู้เรียกต้องโหลดสดแทน
}
// เขียนทับ store ทั้งก้อนด้วยข้อมูลชุดใหม่ + ลบแถวที่พ้น retention ไปแล้วทิ้ง (มิเรอร์ purgeOldRecords ฝั่ง server)
function cacheReplaceAll(store,rows,dateField,cutoff){
  return openCacheDB().then(function(db){
    return new Promise(function(resolve){
      var tx=db.transaction(store,'readwrite'),os=tx.objectStore(store);
      os.clear();
      rows.forEach(function(r){if(!cutoff||r[dateField]>=cutoff)os.put(r)});
      tx.oncomplete=function(){resolve()};
      tx.onerror=function(){resolve()};   // พลาด = รอบหน้าลองใหม่ ไม่กระทบข้อมูลในหน่วยความจำตอนนี้
    });
  }).catch(function(){});
}
function round2(n){return Math.round((+n||0)*100)/100}
function fmt(n){return (parseFloat(n)||0).toLocaleString('th-TH',{minimumFractionDigits:2,maximumFractionDigits:2})}
function fmt0(n){return (parseFloat(n)||0).toLocaleString('th-TH')}
function esc(s){return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')}
function thDate(iso){if(!iso)return'—';var d=new Date(iso+'T00:00:00');var m=['ม.ค.','ก.พ.','มี.ค.','เม.ย.','พ.ค.','มิ.ย.','ก.ค.','ส.ค.','ก.ย.','ต.ค.','พ.ย.','ธ.ค.'];return d.getDate()+' '+m[d.getMonth()]+' '+(d.getFullYear()+543)}

var STATUS_LABEL={normal:'ปกติ',overdue:'ค้างจ่าย',lost:'ตาย',closed:'ปิดแล้ว'};
var PSTATUS_LABEL={unpaid:'ไม่จ่าย',partial:'จ่ายบางส่วน',exact:'จ่ายครบดอก',overpaid:'จ่ายเกิน(หักต้น)',advance:'จ่ายล่วงหน้า',closed:'ปิดสัญญา'};
// รายชื่อธนาคาร (ดรอปดาวตอนเพิ่ม/แก้ลูกค้า) — เรียงตามที่กำหนด
var BANK_LIST=['พร้อมเพย์','กสิกร','SCB/ไทยพาณิชย์','ttb/ทหารไทย','กรุงไทย','ออมสิน','KKP/เกียรตินาคิน','กรุงศรี','กรุงเทพ','LH/แลนด์แอนด์เฮ้าส์','ธ.ก.ส.','ธนาคารอาคารสงเคราะห์','CIMB','UOB'];
// สร้าง <option> สำหรับดรอปดาวธนาคาร · เก็บค่าเดิมที่ไม่อยู่ในลิสต์ไว้ (กันข้อมูลเก่าหาย)
function bankOptions(sel){
  sel=sel||'';
  var opts='<option value="">— เลือกธนาคาร —</option>',found=false;
  BANK_LIST.forEach(function(b){if(b===sel)found=true;opts+='<option value="'+esc(b)+'"'+(b===sel?' selected':'')+'>'+esc(b)+'</option>';});
  if(sel&&!found)opts+='<option value="'+esc(sel)+'" selected>'+esc(sel)+' (เดิม)</option>';
  return opts;
}
var ROLE_LABEL={owner:'OWNER',head:'หัวหน้ากอง',line:'หัวหน้าสาย',manager:'หัวหน้าสาย',staff:'พนักงาน',pay:'Pay'};

/* ═══ PERMISSION ═══
   owner        = เห็น/จัดการทั้งระบบ
   head         = หัวหน้ากอง — เห็นทุกบ้านในกองตัวเอง (ผูกผ่าน user_groups) · ทำได้เกือบทุกอย่างเหมือน Owner เฉพาะในกองตัวเอง (ยืนยันโอน/คืนเครดิต/ลบ/ผ่อนต้น/ข้าม checksum) · ยกเว้น "หน้าตั้งค่า" (บ้าน/กอง/ผู้ใช้) = Owner เท่านั้น
   line/manager = หัวหน้าสาย — เห็นเฉพาะบ้านที่ดูแล (ผูกผ่าน user_branches) · แก้ไข/รับเงินได้
   staff        = พนักงาน — เห็นเฉพาะบ้านตัวเอง (user_branches) · สิทธิ์จำกัด
*/
// คนนี้ยังมีสัญญาเหลือใน DB ไหม — เช็คสดจาก DB เสมอ (ห้ามเช็คจาก allLoans: ในเครื่องมีเฉพาะสัญญาในขอบเขตที่เห็น/ที่โหลดมา
// และ loans.person_id เป็น on delete cascade → ลบคนผิดตัวจะลบสัญญาบ้านอื่นของคนเดียวกันหายหมด) · query พลาด = ถือว่ายังมี (ไม่ลบ)
async function personHasLoans(pid){
  var r=await _sb.from('loans').select('id').eq('person_id',pid).limit(1);
  return !!(r.error||(r.data&&r.data.length));
}
function isOwner(){return currentUser&&currentUser.role==='owner'}
function isHead(){return currentUser&&currentUser.role==='head'}                                    // หัวหน้ากอง
function isLineHead(){return currentUser&&(currentUser.role==='line'||currentUser.role==='manager')} // หัวหน้าสาย
function isPay(){return currentUser&&currentUser.role==='pay'}    // การเงิน — ยืนยันโอนเงินได้ "อย่างเดียว" เห็นทุกกอง/ทุกบ้าน ไม่มีสิทธิ์อื่นใดเลย
// เพิ่มยอด/กดปิดสินเชื่อ — เฉพาะ owner/หัวหน้ากอง (พนักงาน+หัวหน้าสายทำไม่ได้ · รับเงินครบยอดปิดยังปิดให้อัตโนมัติ)
function canTopupClose(){return isOwner()||isHead()}
function isStaff(){return currentUser&&currentUser.role==='staff'}
function canEdit(){return isOwner()||isHead()||isLineHead()||isStaff()}   // รับเงิน/ปิดสินเชื่อ/เพิ่มยอด — ทุก role (ในขอบเขตที่เห็น) — pay ไม่รวม
function canDisburse(){return isOwner()||isHead()||isPay()}    // ยืนยันโอนเงิน ("เปิด") — Owner + หัวหน้ากอง (ในกองตัวเอง) + Pay (ทุกบ้าน)
function canReturnCredit(){return isOwner()||isHead()}         // คืนเครดิต (ลูกค้าตายจ่ายเต็มยอด) — Owner + หัวหน้ากอง
function canDelete(){return isOwner()||isHead()}               // ลบลูกค้า — Owner + หัวหน้ากอง
function canManageBranches(){return isOwner()}                 // จัดการโครงสร้าง กอง→บ้าน (หน้าตั้งค่า) — Owner เท่านั้น
function canAddCustomer(){return isOwner()||isHead()||isLineHead()||isStaff()} // เพิ่มลูกค้าใหม่/เปิดยอดใหม่ — ทุก role
function canEditCustomerInfo(){return isOwner()||isHead()||isLineHead()} // แก้ "ข้อมูลลูกค้า" (ชื่อ/เบอร์/บัญชี) — พนักงานแก้ไม่ได้
function canManageUsers(){return isOwner()}                    // จัดการผู้ใช้ (หน้าตั้งค่า) — Owner เท่านั้น
function canManageGroups(){return isOwner()}                   // จัดการกอง (หน้าตั้งค่า) — Owner เท่านั้น
function myGroupIds(){
  if(isOwner()||isPay()) return allGroups.map(function(g){return g.id});
  return allUserGroups.filter(function(ug){return ug.user_id===currentUser.id}).map(function(ug){return ug.group_id});
}
function myBranchIds(){
  if(isOwner()||isPay()) return allBranches.map(function(b){return b.id});
  if(isHead()){   // หัวหน้ากอง → ทุกบ้านในกองที่ผูกไว้
    var gids=myGroupIds();
    // หัวหน้ากองที่ยังไม่ถูกผูกกอง → เห็นทุกบ้าน (ช่วงเปลี่ยนผ่าน)
    if(!gids.length) return allBranches.map(function(b){return b.id});
    return allBranches.filter(function(b){return gids.indexOf(b.group_id)>=0}).map(function(b){return b.id});
  }
  // หัวหน้าสาย / พนักงาน → เฉพาะบ้านที่ผูกไว้
  return allUserBranches.filter(function(ub){return ub.user_id===currentUser.id}).map(function(ub){return ub.branch_id});
}
// ขอบเขต กอง/บ้าน ที่เลือกในตัวกรอง → รายการ branch id (ใช้ร่วม dashboard/ลูกค้า/ค่าแรง)
function scopeBids(groupId,branchId){
  var all=myBranchIds();
  if(branchId)return all.indexOf(branchId)>=0?[branchId]:all;
  if(groupId)return allBranches.filter(function(b){return b.group_id===groupId&&all.indexOf(b.id)>=0}).map(function(b){return b.id});
  return all;
}
// สร้าง lookup object จาก array (แทน .find ในลูป — กัน O(n×m) เมื่อข้อมูลโต)
function indexBy(arr,key){var m={};(arr||[]).forEach(function(x){m[x[key]]=x});return m}

/* ═══ กันโกง: ตรวจตัวตนลูกค้า / แจ้งเตือน Owner ═══ */
// normalize ก่อนเทียบ — กันพิมพ์เว้นวรรค/คำนำหน้า/อักขระแปลกปลอม
function normDigits(s){return String(s==null?'':s).replace(/\D/g,'')}
function normPhone(s){var d=normDigits(s);return d.length>9?d.slice(-9):d} // เทียบ 9 หลักท้าย
function normName(s){return String(s==null?'':s).replace(/^(นาย|นางสาว|นาง|น\.ส\.|ด\.ช\.|ด\.ญ\.)\s*/,'').replace(/\s+/g,'').trim()}
// ระยะแก้ไข (Levenshtein) — ใช้จับ "ใกล้เคียง"
function levenshtein(a,b){
  a=String(a||'');b=String(b||'');
  if(a===b)return 0; if(!a.length)return b.length; if(!b.length)return a.length;
  var prev=[],cur=[],i,j;
  for(j=0;j<=b.length;j++)prev[j]=j;
  for(i=1;i<=a.length;i++){
    cur[0]=i;
    for(j=1;j<=b.length;j++){
      var cost=a.charAt(i-1)===b.charAt(j-1)?0:1;
      cur[j]=Math.min(cur[j-1]+1,prev[j]+1,prev[j-1]+cost);
    }
    for(j=0;j<=b.length;j++)prev[j]=cur[j];
  }
  return cur[b.length];
}
// checksum เลขบัตรประชาชนไทย 13 หลัก (mod 11) — เตือนเฉยๆ ไม่บล็อก
function validThaiId(s){
  var d=normDigits(s); if(d.length!==13)return false;
  var sum=0; for(var i=0;i<12;i++)sum+=parseInt(d.charAt(i),10)*(13-i);
  return ((11-(sum%11))%10)===parseInt(d.charAt(12),10);
}
// หา person เดิม "ตรงเป๊ะ" → ใช้บังคับลิมิตกู้หลายที่ (เลขบัตรตรง หรือ ชื่อ+เบอร์ตรง)
function findExistingPerson(o){
  o=o||{};
  var idc=normDigits(o.id_card);
  if(idc.length>=13){var byId=allPersons.find(function(p){return normDigits(p.id_card)===idc});if(byId)return byId;}
  var nm=normName(o.name),ph=normPhone(o.phone);
  if(nm&&ph&&ph.length>=9){var byNP=allPersons.find(function(p){return normName(p.full_name)===nm&&normPhone(p.phone)===ph});if(byNP)return byNP;}
  return null;
}
// หา person ที่ "ใกล้เคียง" → ไม่บล็อก แค่ส่งแจ้งเตือนให้ Owner ไล่ตรวจ
function findNearDuplicates(o,excludeId){
  o=o||{}; var out=[];
  var idc=normDigits(o.id_card),nm=normName(o.name),ph=normPhone(o.phone),ba=normDigits(o.bank_account);
  allPersons.forEach(function(p){
    if(excludeId&&p.id===excludeId)return;
    var pid=normDigits(p.id_card),pnm=normName(p.full_name),pph=normPhone(p.phone),pba=normDigits(p.bank_account);
    var reasons=[];
    if(idc.length>=13&&pid.length>=13&&idc!==pid&&levenshtein(idc,pid)<=1)reasons.push('เลขบัตรต่างกัน 1 หลัก');
    if(ph&&pph&&ph.length>=9&&ph===pph&&nm!==pnm)reasons.push('เบอร์เดียวกัน ชื่อต่าง');
    if(ba&&pba&&ba===pba)reasons.push('เลขบัญชีเดียวกัน');
    if(nm&&pnm&&nm!==pnm&&levenshtein(nm,pnm)<=2&&((ph&&ph===pph)||(ba&&ba===pba)))reasons.push('ชื่อใกล้เคียง');
    if(reasons.length)out.push({person:p,reasons:reasons});
  });
  return out;
}
// บันทึกแจ้งเตือน (fire-and-forget) — ทุก role insert ได้ (RLS ปิด) แต่เห็นเฉพาะ owner
async function logAlert(type,o){
  o=o||{};
  try{
    await _sb.from('alerts').insert({
      type:type,
      actor_user_id:currentUser?currentUser.id:null,
      actor_name:currentUser?(currentUser.full_name||currentUser.username):null,
      person_id:o.person_id||null, person_name:o.person_name||null,
      branch_id:o.branch_id||null, loan_id:o.loan_id||null,
      message:o.message||null, meta:o.meta||null
    });
  }catch(e){/* แจ้งเตือนล้มเหลวไม่ควรขัดการทำงานหลัก */}
}

/* ═══ CALCULATIONS (ตาม Spec) ═══ */
// จำนวนงวดที่ถึงกำหนดแล้ว นับจากจ่ายล่าสุด (ขั้นต่ำ 1 งวด) — ค้างหลายงวด = ดอกสะสมตามงวด
function cyclesDue(c,iso){
  var ref=c.last_collection_date||c.start_date;
  if(!ref)return 1;
  var eff=iso||todayISO();
  // สถานะ "ตาย" (หายติดต่อ) — แช่แข็งดอกที่วันเปลี่ยนสถานะ ไม่ปล่อยดอกวิ่งต่อระหว่างรอ Owner ตัดสินใจ (คืนเครดิต/ตัดหนี้สูญ)
  if(c.status==='lost'&&c.lost_date&&c.lost_date<eff)eff=c.lost_date;
  var d=daysBetween(ref,eff);
  // วันเบิก (ยังไม่เคยเก็บเงิน + ดูที่วันเปิดสัญญาพอดี) = ยังไม่คิดดอกวันนี้ · ดอกเริ่มนับวันถัดไป (ตรงกับ isPaymentDueToday)
  if(!c.last_collection_date&&d<=0)return 0;
  return Math.max(1,Math.floor(d/(+c.collection_interval||1)));
}
// ดอกต่อ 1 งวด (ใช้คิดงวดล่วงหน้า/คอลัมน์ ดอก/งวด)
function interestPerCycle(c){return c.principal_only?0:+(c.remaining_principal * c.daily_interest_rate * c.collection_interval).toFixed(2)}
// ดอกที่ต้องเก็บ ณ วันที่ iso = ดอกต่องวด × งวดที่ค้าง/ถึงกำหนด (ค้าง 3 งวด = ดอก 3 งวด)
function interestDue(c,iso){return c.principal_only?0:+(interestPerCycle(c)*cyclesDue(c,iso)).toFixed(2)}
function calcPayment(c, amountPaid, penalty, iso){
  var due=interestDue(c,iso), ic, pr, ps;
  amountPaid=+amountPaid||0;
  penalty=+penalty||0;
  if(amountPaid===0){ps='unpaid';ic=0;pr=0;}
  else if(amountPaid<due){ps='partial';ic=amountPaid;pr=0;}
  else if(amountPaid===due){ps='exact';ic=due;pr=0;}
  else{ps='overpaid';ic=due;pr=+(amountPaid-due).toFixed(2);}
  return{interest_due:due,interest_collected:ic,principal_reduced:pr,
    remaining_principal:+(c.remaining_principal-pr).toFixed(2),
    wage:+((ic+penalty)*0.20).toFixed(2),payment_status:ps};
}
function closeAmount(c,iso){return c.principal_only?+(c.remaining_principal).toFixed(2):+(c.remaining_principal + interestDue(c,iso) + (c.branch_fee||0)).toFixed(2)}
function isPaymentDueToday(c, iso){
  if(c.status==='closed') return false;
  var ref=c.last_collection_date||c.start_date;
  return daysBetween(ref, iso) >= c.collection_interval;
}
// ค้าง = เลยวันครบกำหนดของงวดมาแล้วอย่างน้อย 1 วัน (เก็บทุกวัน: ครบกำหนดวันนี้ยัง "ถึงกำหนด" · พรุ่งนี้ยังไม่จ่าย = ค้างทันที)
function isOverdue(c, iso){
  if(c.status==='closed'||c.status==='lost') return false;
  var ref=c.last_collection_date||c.start_date;
  return daysBetween(ref, iso) > c.collection_interval;
}
// ลูกค้าที่จ่ายล่วงหน้าไว้ (ใช้สวิตช์ "จ่ายล่วงหน้า" ตอนรับเงิน) — วันครบกำหนดถูกเลื่อนเลยวันที่ดูไปแล้ว
// จ่ายตรงงวดปกติ last_collection_date = วันนี้พอดี → ไม่นับ (ต้อง "เกิน" เท่านั้น)
function isPaidAhead(c,iso){return c.status==='normal'&&(c.last_collection_date||'')>(iso||todayISO())}

/* ═══ ค่าปรับอัตโนมัติ (PENALTY) ═══
   เส้นตายของรอบ = 16:00 ของวันครบกำหนด (ref + collection_interval)
   16:00–22:00 → คิดชั่วโมงละ penalty_per_hour (ปัดขึ้นทีละชั่วโมง)
   ตั้งแต่ 22:00 เป็นต้นไป → เปลี่ยนเป็นเต็มวัน penalty_per_day
   ทุกวันถัดไปที่ยังค้าง → +penalty_per_day อีกวันละครั้ง
   ใช้เวลาจริงโซนไทย · บันทึกย้อนหลัง = คิดเป็นเต็มวัน (ไม่คิดชั่วโมง) */
var PENALTY_DEADLINE_HOUR = 16;   // เส้นตาย 16:00
var PENALTY_HOURLY_SPAN   = 6;    // 16:00→22:00 = 6 ชั่วโมง แล้วเปลี่ยนเป็นเต็มวัน

// เวลาปัจจุบันโซนไทย (Asia/Bangkok) แยกเป็นส่วน ๆ
function bkkParts(){
  var p={};
  try{
    new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Bangkok',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false})
      .formatToParts(new Date()).forEach(function(x){p[x.type]=x.value});
  }catch(e){var d=new Date();p={year:d.getFullYear(),month:('0'+(d.getMonth()+1)).slice(-2),day:('0'+d.getDate()).slice(-2),hour:('0'+d.getHours()).slice(-2),minute:('0'+d.getMinutes()).slice(-2)};}
  var hh=+p.hour; if(hh>=24)hh-=24;   // กัน '24' ตอนเที่ยงคืนในบางเครื่อง
  return {iso:p.year+'-'+p.month+'-'+p.day, hourFloat:hh + (+p.minute)/60};
}
function bkkTodayISO(){return bkkParts().iso}
// วันครบกำหนดของรอบปัจจุบัน (ISO)
function dueDateOf(c){
  var ref=c.last_collection_date||c.start_date;
  if(!ref) return null;
  var d=new Date(ref+'T00:00:00');
  d.setDate(d.getDate() + (+c.collection_interval||1));
  return toISO(d);
}
function penaltyRates(c){
  var b=allBranches.find(function(x){return x.id===c.branch_id})||{};
  return {ph:+(b.penalty_per_hour||0), pd:+(b.penalty_per_day||0)};
}
// ค่าปรับ ณ วันที่ payDateISO (ใช้ตอนรับเงิน) — คืนเป็นบาท
function computePenalty(c, payDateISO){
  if(!c||c.status==='closed') return 0;
  var r=penaltyRates(c);
  if(!r.ph && !r.pd) return 0;
  var dueISO=dueDateOf(c); if(!dueISO) return 0;
  var bkkToday=bkkTodayISO();
  var elapsedH;
  if(payDateISO===bkkToday){
    // วันนี้ → ใช้เวลาจริง (ชั่วโมง+วัน)
    elapsedH = daysBetween(dueISO, bkkToday)*24 + (bkkParts().hourFloat - PENALTY_DEADLINE_HOUR);
  }else{
    // ย้อนหลัง/วันอื่น → คิดเป็นเต็มวัน (ยึดช่วงหลัง 22:00 ของวันนั้น)
    elapsedH = daysBetween(dueISO, payDateISO)*24 + (PENALTY_HOURLY_SPAN + 1);
  }
  if(elapsedH<=0) return 0;            // ยังไม่ถึงเส้นตาย / จ่ายก่อนกำหนด
  var k=Math.floor(elapsedH/24);       // จำนวนวันเต็มที่ผ่านมา (แต่ละวัน = pd)
  var into=elapsedH - k*24;            // ชั่วโมงในวันปัจจุบัน (0..24)
  var current;
  if(into<=0) current=0;
  else if(into<PENALTY_HOURLY_SPAN) current=Math.ceil(into)*r.ph;  // 16:00–22:00
  else current=r.pd;                                                // 22:00 เป็นต้นไป
  return +(k*r.pd + current).toFixed(2);
}

/* ═══ COPY ═══ */
function copyText(t){navigator.clipboard.writeText(t).then(function(){toast('คัดลอกแล้ว: '+t,'ok')}).catch(function(){toast('ไม่สามารถคัดลอกได้','err')})}

/* ═══ TOAST ═══ */
function toast(msg,type){
  var t=document.getElementById('toast');
  t.textContent=msg;t.className=type||'info';t.style.display='flex';
  clearTimeout(t._to);t._to=setTimeout(function(){t.style.display='none'},3000);
}

/* ═══ CONFIRM ═══ */
var _confirmResolve=null;
function showConfirm(o){
  return new Promise(function(res){
    _confirmResolve=res;
    document.getElementById('confirm-icon').textContent=o.icon||'⚠️';
    document.getElementById('confirm-title').textContent=o.title||'ยืนยัน';
    document.getElementById('confirm-msg').textContent=o.msg||'';
    var ok=document.getElementById('confirm-ok-btn');
    ok.textContent=o.okText||'ยืนยัน';ok.className='btn btn-block '+(o.okClass||'btn-red');
    document.getElementById('confirm-overlay').classList.add('open');
  });
}
document.getElementById('confirm-ok-btn').onclick=function(){document.getElementById('confirm-overlay').classList.remove('open');if(_confirmResolve){_confirmResolve(true);_confirmResolve=null}};
document.getElementById('confirm-cancel-btn').onclick=function(){document.getElementById('confirm-overlay').classList.remove('open');if(_confirmResolve){_confirmResolve(false);_confirmResolve=null}};

/* ═══ MODAL HELPERS ═══ */
function openModal(id){
  // ปิด modal หลักอื่นที่เปิดอยู่ก่อน กันซ้อนกัน (confirm-overlay เป็นเลเยอร์แยก ซ้อนทับได้)
  document.querySelectorAll('.modal-overlay.open').forEach(function(m){if(m.id!==id&&m.id!=='confirm-overlay')m.classList.remove('open')});
  document.getElementById(id).classList.add('open');
}
function closeModal(id){document.getElementById(id).classList.remove('open')}
// wiring ปิด modal — อิง class .modal-overlay (modal ใหม่ใน HTML ได้พฤติกรรมนี้อัตโนมัติ ไม่ต้องลงทะเบียน)
document.querySelectorAll('.modal-overlay').forEach(function(m){
  m.addEventListener('click',function(e){if(e.target===this){this.classList.remove('open');if(this.id==='confirm-overlay'&&_confirmResolve){_confirmResolve(false);_confirmResolve=null}}});
});
document.addEventListener('keydown',function(e){if(e.key==='Escape')document.querySelectorAll('.modal-overlay.open').forEach(function(m){m.classList.remove('open');if(m.id==='confirm-overlay'&&_confirmResolve){_confirmResolve(false);_confirmResolve=null}})});

/* ═══ LOGIN ═══ */
function showLoginScreen(){document.getElementById('login-screen').style.display='flex';document.getElementById('app').style.display='none'}
async function doLogin(){
  var u=document.getElementById('login-user').value.trim();
  var p=document.getElementById('login-pass').value;
  var err=document.getElementById('login-err'),errt=document.getElementById('login-err-txt');
  err.classList.remove('show');
  if(!u||!p){errt.textContent='กรุณากรอก Username และรหัสผ่าน';err.classList.add('show');return}
  var btn=document.getElementById('login-btn');btn.innerHTML='<span class="spin"></span> กำลังตรวจสอบ...';btn.disabled=true;
  var res=await _sb.from('users').select('*').eq('username',u).eq('password',p).eq('is_active',true).maybeSingle();
  btn.innerHTML='เข้าสู่ระบบ';btn.disabled=false;
  if(res.error||!res.data){errt.textContent='ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง หรือบัญชีถูกระงับ';err.classList.add('show');return}
  currentUser=res.data;
  localStorage.setItem(SESSION_KEY,JSON.stringify(currentUser));
  startApp();
}
function doLogout(){
  stopRealtime();
  localStorage.removeItem(SESSION_KEY);currentUser=null;
  allBranches=[];allCustomers=[];allRecords=[];allUsers=[];allUserBranches=[];
  allGroups=[];allPersons=[];allLoans=[];allUserGroups=[];allDisbursements=[];
  _dataLoaded=false;
  showLoginScreen();
}
// เด้งออกจากระบบพร้อมข้อความบนหน้า login (ใช้ตอนบัญชีถูกปิด/ถูกลบ)
function forceLogout(msg){
  doLogout();
  var err=document.getElementById('login-err'),errt=document.getElementById('login-err-txt');
  if(err&&errt&&msg){errt.textContent=msg;err.classList.add('show');}
}
// ตรวจ session ที่จำไว้กับ DB ก่อนเข้าแอป — บัญชีถูกปิด/ถูกลบ = ไม่ให้เข้า (ล็อกอินค้างไว้ก็โดนเด้ง)
async function resumeSession(cached){
  var res=await _sb.from('users').select('*').eq('id',cached.id).eq('is_active',true).maybeSingle();
  if(res.error){currentUser=cached;startApp();return;}  // เน็ตล่ม/ผิดพลาดชั่วคราว — ใช้ session เดิมไปก่อน ไม่ล็อกคนทำงานภาคสนาม
  if(!res.data){forceLogout('บัญชีของคุณถูกระงับหรือถูกลบ — ติดต่อเจ้าของระบบ');return;}
  currentUser=res.data;                                  // ใช้ข้อมูลล่าสุดจาก DB (role/ชื่อ อัปเดตแล้วมีผลทันที)
  localStorage.setItem(SESSION_KEY,JSON.stringify(currentUser));
  startApp();
}

/* ═══ START ═══ */
function startApp(){
  document.getElementById('login-screen').style.display='none';
  document.getElementById('app').style.display='block';
  document.getElementById('hdr-name').textContent=currentUser.full_name;
  var rb=document.getElementById('hdr-role');
  rb.textContent=ROLE_LABEL[currentUser.role];rb.className='role-badge role-'+currentUser.role;
  // role class ที่ body → ใช้สลับ UX/UI ตามบทบาท (CSS/JS) · เฉพาะ role-staff มี CSS ซ่อนตัวกรองบ้าน
  document.body.className='role-'+currentUser.role;
  // permission-based UI: แท็บย่อยในหน้าตั้งค่า
  var sgb=document.getElementById('stab-btn-groups');if(sgb)sgb.style.display=canManageGroups()?'':'none';
  var sbb=document.getElementById('stab-btn-branches');if(sbb)sbb.style.display=canManageBranches()?'':'none';
  var sub=document.getElementById('stab-btn-users');if(sub)sub.style.display=canManageUsers()?'':'none';
  if(typeof showSettingsTab==='function'){
    if(canManageBranches()) showSettingsTab('branches');
    else if(canManageGroups()) showSettingsTab('groups');
    else if(canManageUsers()) showSettingsTab('users');
  }
  // เมนูตามสิทธิ์ + เปิด "หน้าลูกค้า" เป็นหน้าหลัก (owner/head เหมือน staff)
  renderNav();
  showPage('customers');
  var t=todayISO();
  document.getElementById('dash-date-picker').value=t;
  initCalendar();
  // ปุ่มเลื่อนขึ้นบนสุด — โผล่เมื่อเลื่อนลงเกิน 400px
  window.addEventListener('scroll',function(){
    var f=document.getElementById('scroll-top');if(f)f.classList.toggle('show',window.scrollY>400);
  },{passive:true});
  showInitialSkeleton();
  loadAll();
  startRealtime();   // อัปเดตสดข้ามเครื่อง — เครื่องอื่นบันทึกแล้วเห็นทันที
}
// โครงโหลด (skeleton) ระหว่างดึงข้อมูลครั้งแรก — กันจอว่าง/ดูเหมือนค้าง
function showInitialSkeleton(){
  var sb=document.getElementById('summary-bar');
  if(sb)sb.innerHTML='<div class="sbar"><div class="skel" style="height:46px;width:150px"></div><div class="skel" style="height:30px;flex:1;max-width:320px"></div></div>';
  var cards='';for(var i=0;i<5;i++)cards+='<div class="skel skel-card"></div>';
  var cc=document.getElementById('cust-list-cards');if(cc)cc.innerHTML=cards;
  var cl=document.getElementById('cust-list');if(cl)cl.innerHTML='<div style="padding:16px">'+cards+'</div>';
}

/* ═══ LOAD DATA ═══ */
// ลบประวัติการชำระที่เก่ากว่า RETENTION_MONTHS ถาวร — รันวันละครั้งต่อเครื่อง (ทำก่อนโหลด ให้ข้อมูลที่โหลดสะท้อนผลลบ)
async function purgeOldRecords(){
  var today=todayISO();
  try{
    if(localStorage.getItem('purge_done')===today)return;
    var res=await _sb.from('daily_records').delete().lt('record_date',retentionCutoffISO());
    if(!res.error)localStorage.setItem('purge_done',today);
  }catch(e){/* เน็ตล่ม/ผิดพลาดชั่วคราว — ข้ามไป รอบหน้าลองใหม่ */}
}
// ดึงทุกแถวแบบแบ่งหน้า — Supabase REST จำกัด 1000 แถว/ครั้ง ตารางที่โตเกินนั้นจะโดนตัดเงียบๆ
// (เจอจริง: สัญญา seq >1000 หายจากแอปทั้งที่อยู่ใน DB) · mock ที่ไม่มี .range = ยิงครั้งเดียวตามเดิม
// หน้าแรกยิงเดี่ยว (ตารางส่วนใหญ่ <1000 = จบใน 1 request) · เกินนั้นยิงพร้อมกันทีละ 4 หน้า ไม่รอเรียงคิว (ลดเวลาโหลดตารางใหญ่ ~4 เท่า)
async function fetchAllRows(buildQuery){
  var probe=buildQuery();
  if(typeof probe.range!=='function')return await probe;
  var page=1000;
  var r0=await buildQuery().range(0,page-1);
  if(r0.error)return r0;
  var out=r0.data||[];
  if(out.length<page)return {data:out,error:null};
  var from=page,done=false;
  while(!done){
    var batch=[];
    for(var i=0;i<4;i++){batch.push(buildQuery().range(from,from+page-1));from+=page;}
    var rs=await Promise.all(batch);
    for(var j=0;j<rs.length;j++){
      if(rs[j].error)return rs[j];
      out=out.concat(rs[j].data||[]);
      if(!rs[j].data||rs[j].data.length<page){done=true;break;}
    }
  }
  return {data:out,error:null};
}
// ตัดค่าซ้ำออกจากลิสต์ (เก็บลำดับเดิม) — ไม่ใช้ Set/Array.from กันมือถือรุ่นเก่าที่ยังไม่รองรับ
function uniqueList(arr){
  var seen={},out=[];
  arr.forEach(function(x){if(x!=null&&!seen[x]){seen[x]=1;out.push(x)}});
  return out;
}
// ดึงแถวด้วย .in(col, ids) แบบแบ่งก้อน (กัน URL ยาวเกินไปเมื่อ ids มีเยอะ) — ยิงขนานทุกก้อน
// ใช้ตอนกรองตารางที่ไม่มี branch_id ตรงๆ (เช่น persons/daily_records) ผ่านลิสต์ id ที่รู้ขอบเขตแล้ว (เช่น person_id/loan_id ของบ้านที่เห็น)
async function fetchByIdsChunked(table,selectCols,col,ids,extraFn){
  if(!ids.length)return {data:[],error:null};
  var CHUNK=200,chunks=[];
  for(var i=0;i<ids.length;i+=CHUNK)chunks.push(ids.slice(i,i+CHUNK));
  var results=await Promise.all(chunks.map(function(chunk){
    return fetchAllRows(function(){
      var qb=_sb.from(table).select(selectCols).in(col,chunk);
      return extraFn?extraFn(qb):qb;
    });
  }));
  var out=[],err=null;
  results.forEach(function(r){if(r.error)err=r.error;else out=out.concat(r.data||[])});
  return {data:out,error:err};
}
var _loadSeq=0;              // นับรอบโหลด — กันการโหลดย้อนหลังของรอบเก่ามาเขียนทับรอบใหม่
var _dataLoaded=false;       // true หลัง loadAll() รอบแรกเสร็จสมบูรณ์ — กันจอโล่ง/ข้อความ "ไม่มีใครค้าง" ปลอมตอนยังโหลดไม่เสร็จ
// ช่วงประวัติที่โหลด "ก่อนวาดหน้าจอ" (บล็อก first paint) — ที่เหลือตามมาทีหลังแบบไม่บล็อก (ดู loadOlderRecords)
// เดิม 45 วัน แต่พบจริงว่าร้านมีสัญญาที่ยังเปิดอยู่หลักพันราย (เก็บเงินรายวัน/ทุก 2-3 วัน) —
// ช่วง 45 วันเลยกลายเป็นก้อนใหญ่ที่บล็อกจอทุกครั้งที่เปิด/รีเฟรชแอปไปด้วย (บั๊ก 1000 แถวเก่าไม่เกี่ยว
// แต่จำนวนสัญญาที่ใช้งานจริงมากขึ้นมากตั้งแต่ประเมินค่านี้ไว้) → เหลือ 3 วัน (วันนี้/เมื่อวาน/วันก่อนนั้น)
// พอสำหรับหน้าจอแรก+เลื่อนปฏิทินสองสามวันโดยไม่มีอาการกระตุก ส่วนย้อนไกลกว่านั้น (ปฏิทิน/ค่าแรงช่วงเก่า/
// ประวัติลูกค้า) โหลดตามหลังผ่าน loadOlderRecords/loadOlderDisbursements เหมือนเดิม (cache ในเครื่องแล้ว)
var RECENT_DAYS=3;
async function loadAll(){
  var seq=++_loadSeq;
  await purgeOldRecords();
  var recentCut=addDaysISO(todayISO(),-RECENT_DAYS);
  _recentCut=recentCut;   // ให้ refreshLoan ใช้ช่วงเดียวกัน

  // เฟส 1: ตารางเล็ก (กอง/บ้าน/สิทธิ์เห็นบ้าน) — โหลดก่อนเพื่อคำนวณขอบเขตบ้าน (bids) ที่ role นี้เห็น
  // ใช้กรองตารางใหญ่ในเฟส 2-3 — ลด egress จริง (เดิมทุก role โหลดข้อมูลทั้งบริษัทเท่ากันหมด
  // ทั้งที่พนักงาน/หัวหน้าสายเห็นแค่บ้าน/สายตัวเอง ถูกทิ้งไป 90%+ ตอนกรองฝั่งเครื่องอยู่แล้ว)
  var q1=[
    _sb.from('groups').select('*').order('created_at'),
    _sb.from('branches').select('*').order('created_at'),
    _sb.from('user_branches').select('*'),
    _sb.from('user_groups').select('*')
  ];
  if(canManageUsers()) q1.push(_sb.from('users').select('id,username,full_name,role,is_active,created_at').order('created_at'));
  var r1=await Promise.all(q1);
  for(var i1=0;i1<r1.length;i1++){if(r1[i1].error){toast('โหลดข้อมูลล้มเหลว: '+r1[i1].error.message,'err');return}}
  allGroups=r1[0].data||[];
  allBranches=r1[1].data||[];
  // เรียงบ้านตามลำดับที่ลากจัดไว้ (sort_order) — fail-safe: ถ้ายังไม่มีคอลัมน์ = คงลำดับ created_at เดิม
  allBranches.sort(function(a,b){var av=(a.sort_order==null?9e9:a.sort_order),bv=(b.sort_order==null?9e9:b.sort_order);return av-bv||(a.created_at||'').localeCompare(b.created_at||'');});
  allUserBranches=r1[2].data||[];
  allUserGroups=r1[3].data||[];
  if(canManageUsers()&&r1[4]) allUsers=r1[4].data||[];

  var bids=isOwner()?null:myBranchIds();   // null = เห็นทุกบ้านอยู่แล้ว (owner) ไม่ต้องกรองระดับ query

  // เฟส 2: ตารางที่มี branch_id ตรงๆ — กรองด้วย bids ได้เลยถ้าไม่ใช่ owner
  var q2=[
    fetchAllRows(function(){var qb=_sb.from('loans').select('*').order('seq');return bids?qb.in('branch_id',bids):qb}),
    // ยอดเบิก (phase4) — เฉพาะช่วงล่าสุดก่อน (เหมือน daily_records) ที่เก่ากว่านั้นตามมาใน loadOlderDisbursements
    // (ไม่มี retention ลบถาวรเหมือน daily_records เก็บสะสมทั้งประวัติ ยิ่งธุรกิจเปิดมานาน ตารางยิ่งโต ต้องกันโหลดทั้งก้อน)
    fetchAllRows(function(){var qb=_sb.from('disbursements').select('*').gte('disburse_date',recentCut).order('disburse_date');return bids?qb.in('branch_id',bids):qb})
  ];
  var r2=await Promise.all(q2);
  if(r2[0].error||r2[1].error){toast('โหลดข้อมูลล้มเหลว: '+(r2[0].error||r2[1].error).message,'err');return}
  allLoans=r2[0].data||[];
  allDisbursements=r2[1].data||[];

  // เฟส 3: ตารางที่ไม่มี branch_id ตรง — persons กรองผ่าน person_id ของ loans ในขอบเขต (เฉพาะ role ไม่ใช่ owner)
  // daily_records กรองผ่าน loan_id ในขอบเขตเช่นกัน (นอกเหนือจากช่วงวันที่เดิม) — .in() แบ่งก้อนกัน URL ยาวเกิน
  var personIds=bids?uniqueList(allLoans.map(function(l){return l.person_id})):null;
  var loanIds=bids?allLoans.map(function(l){return l.id}):null;
  var q3=[
    personIds
      ?fetchByIdsChunked('persons','id,full_name,phone,id_card,facebook_url,fb_group_url,bank_name,bank_account','id',personIds)
      :fetchAllRows(function(){return _sb.from('persons').select('id,full_name,phone,id_card,facebook_url,fb_group_url,bank_name,bank_account').order('id')}),
    // ประวัติการชำระ: โหลดเฉพาะช่วงล่าสุดก่อน ให้หน้าจอขึ้นไว — ที่เก่ากว่านั้นตามมาใน loadOlderRecords
    loanIds
      ?fetchByIdsChunked('daily_records','*','loan_id',loanIds,function(qb){return qb.gte('record_date',recentCut).order('record_date').order('created_at')})
      :fetchAllRows(function(){return _sb.from('daily_records').select('*').gte('record_date',recentCut).order('record_date').order('created_at')}),
    // แจ้งเตือนกันโกง เฉพาะ owner (phase8) — ตอนเปิดแอปโหลดเฉพาะที่ยังไม่อ่าน (พอสำหรับ badge) · ลิสต์เต็มโหลดตอนเข้าหน้าแจ้งเตือน (loadFullAlerts)
    isOwner()?_sb.from('alerts').select('*').eq('is_read',false).order('created_at',{ascending:false}):null,
    // ผู้ใช้ สำหรับ role อื่น (owner โหลดในเฟส 1 แล้ว · พนักงานต้องใช้หาหัวหน้าสาย/คอมหน้าค่าแรง)
    !isOwner()?_sb.from('users').select('id,username,full_name,role,is_active').order('created_at'):null
  ];
  var r3=await Promise.all(q3);
  if(r3[0].error||r3[1].error){toast('โหลดข้อมูลล้มเหลว: '+(r3[0].error||r3[1].error).message,'err');return}
  allPersons=r3[0].data||[];
  allRecords=r3[1].data||[];
  allAlerts=(r3[2]&&!r3[2].error&&r3[2].data)||[];
  if(r3[3]&&!r3[3].error)allUsers=r3[3].data||[];

  // บัญชีถูกปิด/ถูกลบระหว่างใช้งาน → เด้งออกทันที (เช็คจากรายชื่อผู้ใช้ที่โหลดมาแล้ว ไม่มี query เพิ่ม)
  if(allUsers.length){
    var me=allUsers.find(function(u){return u.id===currentUser.id});
    if(!me||me.is_active===false){forceLogout('บัญชีของคุณถูกระงับหรือถูกลบ — ติดต่อเจ้าของระบบ');return;}
  }

  _dataLoaded=true;   // ตั้งก่อน rebuildAndRender เพราะการ render ครั้งแรกต้องเลิกถือว่า "ยังโหลดไม่เสร็จ" แล้ว
  await rebuildAndRender();
  loadOlderRecords(recentCut,seq,loanIds);       // เก็บประวัติที่เก่ากว่าช่วงล่าสุดตามหลัง — หน้าจอไม่ต้องรอ
  loadOlderDisbursements(recentCut,seq,bids);    // เก็บยอดเบิกที่เก่ากว่าช่วงล่าสุดตามหลังเช่นกัน
}

// โหลด "ก้อนเก่ากว่าช่วงล่าสุด" ครั้งเดียวจาก network แล้วเก็บ cache ไว้ในเครื่อง — วันเดียวกันเปิดแอปกี่รอบก็อ่านจาก cache
// (record_date/disburse_date ของแถวเก่าไม่เปลี่ยนแปลงแล้ว ส่วน cut ก็ค่าเดิมตลอดทั้งวัน — อ่าน cache ได้ถูกต้อง 100% ภายในวันเดียวกัน
//  เครื่องไม่รองรับ IndexedDB/cache พลาด = ถอยไปโหลดสดทุกครั้งแบบเดิม ไม่กระทบความถูกต้องของข้อมูล)
// cache วันนี้ใช้ได้ต่อเมื่อ "คนเดิม" เขียนไว้เท่านั้น — กันเครื่องที่ใช้ร่วมกันหลายคน (role ต่างกัน = ขอบเขตข้อมูลต่างกัน)
// อ่าน cache ของอีกคนแล้วเข้าใจผิดว่าครบ (เช่น พนักงานอ่าน cache ที่ owner เขียนไว้ทั้งบริษัท หรือกลับกัน)
function cacheValidToday(dateKey){
  return localStorage.getItem(dateKey)===todayISO()&&localStorage.getItem(dateKey+'_user')===currentUser.id;
}
function markCacheToday(dateKey){
  localStorage.setItem(dateKey,todayISO());
  localStorage.setItem(dateKey+'_user',currentUser.id);
}
// โหลดประวัติการชำระที่เก่ากว่าช่วงล่าสุด (ไม่บล็อกหน้าจอ) — จำเป็นสำหรับหน้าค่าแรงช่วงเก่า/ดูวันย้อนหลัง/ประวัติในรายละเอียด
// loanIds = ขอบเขตสัญญาที่ role นี้เห็น (null = owner เห็นหมด ไม่ต้องกรอง)
async function loadOlderRecords(cut,seq,loanIds){
  try{
    var cacheKey='cache_daily_records_old_date';
    var fresh=null;
    if(cacheValidToday(cacheKey))fresh=await cacheGetAll('daily_records_old');
    if(!fresh){
      var r=loanIds
        ?await fetchByIdsChunked('daily_records','*','loan_id',loanIds,function(qb){return qb.lt('record_date',cut).order('record_date').order('created_at')})
        :await fetchAllRows(function(){return _sb.from('daily_records').select('*').lt('record_date',cut).order('record_date').order('created_at')});
      if(r.error)return;
      fresh=r.data||[];
      cacheReplaceAll('daily_records_old',fresh,'record_date',retentionCutoffISO());   // เขียน cache ไว้ใช้ทั้งวัน (ไม่บล็อก)
      markCacheToday(cacheKey);
    }
    if(!fresh.length)return;
    if(seq!==_loadSeq)return;                       // มี loadAll รอบใหม่แซงไปแล้ว — ทิ้งของรอบเก่า
    var have={};allRecords.forEach(function(x){have[x.id]=1});
    var add=fresh.filter(function(x){return !have[x.id]});
    if(!add.length)return;
    allRecords=allRecords.concat(add);
    allRecords.sort(function(a,b){return String(a.record_date).localeCompare(String(b.record_date))||String(a.created_at||'').localeCompare(String(b.created_at||''))});
    await rebuildAndRender();
  }catch(e){/* พลาด = หน้าจอยังใช้ข้อมูลช่วงล่าสุดได้ปกติ */}
}
// โหลดยอดเบิกที่เก่ากว่าช่วงล่าสุดตามหลัง (ไม่บล็อกหน้าจอ) — cache ในเครื่องแบบเดียวกับ loadOlderRecords
// bids = ขอบเขตบ้านที่ role นี้เห็น (null = owner เห็นหมด ไม่ต้องกรอง)
async function loadOlderDisbursements(cut,seq,bids){
  try{
    var cacheKey='cache_disbursements_old_date';
    var fresh=null;
    if(cacheValidToday(cacheKey))fresh=await cacheGetAll('disbursements_old');
    if(!fresh){
      var r=await fetchAllRows(function(){var qb=_sb.from('disbursements').select('*').lt('disburse_date',cut).order('disburse_date');return bids?qb.in('branch_id',bids):qb});
      if(r.error)return;
      fresh=r.data||[];
      cacheReplaceAll('disbursements_old',fresh,'disburse_date',retentionCutoffISO());
      markCacheToday(cacheKey);
    }
    if(!fresh.length)return;
    if(seq!==_loadSeq)return;                       // มี loadAll รอบใหม่แซงไปแล้ว — ทิ้งของรอบเก่า
    var have={};allDisbursements.forEach(function(x){have[x.id]=1});
    var add=fresh.filter(function(x){return !have[x.id]});
    if(!add.length)return;
    allDisbursements=allDisbursements.concat(add);
    renderDashboard();
  }catch(e){/* พลาด = หน้าจอยังใช้ข้อมูลช่วงล่าสุดได้ปกติ */}
}

// ประกอบข้อมูลในหน่วยความจำ + วาดทุกหน้าใหม่ — ใช้ร่วมกันระหว่าง loadAll (โหลดเต็ม) กับ refreshLoan (โหลดเฉพาะสัญญา)
async function rebuildAndRender(){
  // daily_records ใช้ loan_id — alias เป็น customer_id เพื่อความเข้ากันได้กับโค้ดเดิม
  allRecords.forEach(function(rec){rec.customer_id=rec.loan_id});
  // ประกอบ allCustomers = สัญญา (loan) + ข้อมูลคน (person)
  buildCustomers();

  // filter customers by branch access (staff/head)
  if(!isOwner()){
    var bids=myBranchIds();
    allCustomers=allCustomers.filter(function(c){return bids.indexOf(c.branch_id)>=0});
  }

  await autoUpdateOverdue();
  populateFilters();
  renderDashboard();
  renderCustomers();
  if(typeof renderPayoutPage==='function') renderPayoutPage();
  if(canManageGroups()) renderGroups();
  if(canManageBranches()) renderBranches();
  if(canManageUsers()) renderUsers();
  if(typeof renderNav==='function') renderNav();        // อัปเดต badge แจ้งเตือน
  if(typeof renderAlerts==='function') renderAlerts();
}

// โหลดเฉพาะสัญญาเดียวหลังบันทึก (loan + ประวัติชำระช่วงล่าสุด + ยอดเบิกของสัญญานั้น) แทนการ loadAll ทั้ง DB — ลด egress ~95%
// ใช้กับ: รับเงิน/แก้รายการ · ปิดสัญญา · เพิ่มยอด · เปลี่ยนสถานะ/ผ่อนต้น · ยืนยันโอน · เพิ่ม/แก้ลูกค้า
// ประวัติชำระโหลดเฉพาะ record_date >= _recentCut (ช่วงเดียวกับที่ loadAll โหลดสด) — เดิมดึงทั้งประวัติของสัญญา (ถึง 6 เดือน) ทุกครั้ง
// ส่วนเก่ากว่านั้นอยู่ในหน่วยความจำจาก loadOlderRecords อยู่แล้ว · sinceDate = วันที่ที่เพิ่งแก้ (บันทึกย้อนหลังเก่ากว่าช่วงล่าสุดต้องรวมด้วย)
var _recentCut='';           // ตั้งใน loadAll
var PERSON_COLS='id,full_name,phone,id_card,facebook_url,fb_group_url,bank_name,bank_account';
async function refreshLoan(loanId,sinceDate){
  var cut=_recentCut||addDaysISO(todayISO(),-RECENT_DAYS);
  if(sinceDate&&sinceDate<cut)cut=sinceDate;
  var r=await Promise.all([
    _sb.from('loans').select('*').eq('id',loanId).maybeSingle(),
    _sb.from('daily_records').select('*').eq('loan_id',loanId).gte('record_date',cut).order('record_date').order('created_at'),
    _sb.from('disbursements').select('*').eq('loan_id',loanId)
  ]);
  if(r[0].error||r[1].error){await loadAll();return}   // ผิดพลาด → ถอยไปโหลดเต็มแบบเดิม
  var loan=r[0].data,i=allLoans.findIndex(function(l){return l.id===loanId});
  if(!loan){if(i>=0)allLoans.splice(i,1)}               // สัญญาถูกลบระหว่างทาง
  else if(i>=0)allLoans[i]=loan;
  else allLoans.push(loan);
  // สัญญาใหม่จากเครื่องอื่น — ยังไม่มีข้อมูลคนในเครื่องนี้ → ดึงเพิ่มเฉพาะคนนั้น
  if(loan&&!allPersons.some(function(p){return p.id===loan.person_id})){
    var pr=await _sb.from('persons').select(PERSON_COLS).eq('id',loan.person_id).maybeSingle();
    if(pr.data)allPersons.push(pr.data);
  }
  allRecords=allRecords.filter(function(x){return !(x.loan_id===loanId&&String(x.record_date)>=cut)}).concat(r[1].data||[]);
  allRecords.sort(function(a,b){return String(a.record_date).localeCompare(String(b.record_date))||String(a.created_at||'').localeCompare(String(b.created_at||''))});
  if(!r[2].error)allDisbursements=allDisbursements.filter(function(x){return x.loan_id!==loanId}).concat(r[2].data||[]);
  await rebuildAndRender();
}
// ดึงข้อมูลคนคนเดียวใหม่ (หลังเพิ่ม/แก้ลูกค้า) — ไม่วาดหน้าจอ ผู้เรียกตามด้วย refreshLoan เอง
async function refreshPerson(pid){
  if(!pid)return;
  var r=await _sb.from('persons').select(PERSON_COLS).eq('id',pid).maybeSingle();
  if(r.error||!r.data)return;
  var i=allPersons.findIndex(function(x){return x.id===pid});
  if(i>=0)allPersons[i]=r.data;else allPersons.push(r.data);
}
// ลบสัญญาออกจากหน่วยความจำ (พร้อมประวัติ/ยอดเบิกของสัญญานั้น) — ใช้หลังลบลูกค้า และตอน Realtime แจ้งว่าสัญญาถูกลบ
function dropLoanLocal(id){
  var had=allLoans.some(function(l){return l.id===id});
  allLoans=allLoans.filter(function(l){return l.id!==id});
  allRecords=allRecords.filter(function(r){return r.loan_id!==id});
  allDisbursements=allDisbursements.filter(function(d){return d.loan_id!==id});
  return had;
}

/* ═══ REALTIME — เครื่องอื่นบันทึกปุ๊บ เครื่องนี้เห็นปั๊บ (ไม่ต้องกดรีเฟรช) ═══
   ฟังการเปลี่ยนแปลงจาก DB (loans / daily_records / disbursements / persons) แล้ว "merge แถวจาก payload เข้าหน่วยความจำตรงๆ"
   ไม่ยิง query เพิ่มเลย (เดิมทุกเหตุการณ์ → refreshLoan 3 query + ประวัติทั้งสัญญา ทุกเครื่องที่เห็น = กิน egress หนักสุด)
   INSERT/UPDATE มีแถวเต็มใน payload · DELETE มีแค่ id (ลบตาม id) · payload ผิดปกติ/ไม่มีแถว = ถอยไปโหลดสัญญานั้นใหม่ (queueLoanRefresh)
   ต้องรัน supabase-migration-phase14-realtime.sql ก่อน (เปิด publication) — ไม่รันก็ไม่พัง แค่ไม่มีอัปเดตสด */
var _rtChannel=null,_rtPending={},_rtFlush=null,_loanRefreshedAt={},_rtRenderTimer=null,_rtNeedSort=false;
// เหตุการณ์นี้อยู่ในขอบเขตที่ role นี้เห็นไหม — owner เห็นหมด · role อื่นข้ามสัญญา/ยอดเบิกของบ้านที่ไม่เห็น
// (เดิมทุกคนโหลดสัญญาของทั้งบริษัทซ้ำทุกครั้งที่ใครรับเงิน → เปลือง egress + ข้อมูลบ้านอื่นปนเข้า allLoans/allRecords)
// rec = แถวใหม่/เก่าจาก payload · loans/disbursements มี branch_id · daily_records มีแค่ loan_id (ต้องเป็นสัญญาที่เรามีอยู่แล้ว)
function rtInScope(rec,loanId){
  if(isOwner())return true;
  if(rec&&rec.branch_id!=null)return myBranchIds().indexOf(rec.branch_id)>=0;
  return allLoans.some(function(l){return l.id===loanId});   // DELETE ไม่มี branch_id → ดูว่าเป็นสัญญาที่เรามีไหม
}
// payload จาก Realtime ส่ง timestamptz เป็น "2026-12-18 11:00:00.123+00" (ต่างจาก REST ที่เป็น ISO) — ทำให้เหมือน REST
// กัน new Date() บนมือถือบางรุ่นอ่านไม่ออก + เทียบ/เรียง created_at ให้ตรงกับแถวที่โหลดจาก REST
function rtNormRow(row){
  var o={};
  Object.keys(row).forEach(function(k){
    var v=row[k];
    if(typeof v==='string'&&/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d/.test(v)){
      v=v.replace(' ','T');
      if(/[+-]\d\d$/.test(v))v+=':00';
    }
    o[k]=v;
  });
  return o;
}
function rtSameRow(a,b){
  var ks=Object.keys(a).concat(Object.keys(b));
  for(var i=0;i<ks.length;i++){var k=ks[i];if(String(a[k])!==String(b[k])&&!(a[k]==null&&b[k]==null))return false}
  return true;
}
// upsert แถวตาม id ลงอาร์เรย์ — คืน true เมื่อมีการเปลี่ยนจริง (แถวเหมือนเดิม = false → ไม่ต้องวาดหน้าจอใหม่ เช่น echo ของที่เครื่องนี้เพิ่งบันทึกเอง)
function rtUpsert(arr,row){
  for(var i=0;i<arr.length;i++){
    if(arr[i].id===row.id){
      var merged=Object.assign({},arr[i],row);
      if(rtSameRow(arr[i],merged))return false;
      arr[i]=merged;return true;
    }
  }
  arr.push(row);return true;
}
// รวมการวาดหน้าจอของเหตุการณ์ที่มาติดๆ กัน (300ms) — เรียงประวัติครั้งเดียวต่อรอบ + วาดรายละเอียดที่เปิดค้างใหม่
function rtScheduleRender(){
  clearTimeout(_rtRenderTimer);
  _rtRenderTimer=setTimeout(async function(){
    if(_rtNeedSort){
      _rtNeedSort=false;
      allRecords.sort(function(a,b){return String(a.record_date).localeCompare(String(b.record_date))||String(a.created_at||'').localeCompare(String(b.created_at||''))});
    }
    await rebuildAndRender();
    if(document.getElementById('modal-detail').classList.contains('open')&&currentDetailId
       &&allCustomers.some(function(c){return c.id===currentDetailId}))openDetail(currentDetailId);
  },300);
}
// ประมวลผลเหตุการณ์ 1 รายการ — table: loans | daily_records | disbursements
function rtApply(table,p){
  var isDel=p.eventType==='DELETE';
  var row=(!isDel&&p.new&&p.new.id)?rtNormRow(p.new):null;
  if(!isDel&&!row){   // payload ไม่มีแถว (ผิดปกติ) → โหลดสัญญานั้นใหม่แบบเดิม
    var fl=(p.new&&(table==='loans'?p.new.id:p.new.loan_id))||(p.old&&(table==='loans'?p.old.id:p.old.loan_id));
    if(fl&&rtInScope(p.new,fl))queueLoanRefresh(fl);
    return;
  }
  if(isDel){
    var oid=p.old&&p.old.id;if(!oid)return;
    var gone=false;
    if(table==='loans')gone=dropLoanLocal(oid);
    else if(table==='daily_records'){var n0=allRecords.length;allRecords=allRecords.filter(function(r){return r.id!==oid});gone=allRecords.length!==n0}
    else{var n1=allDisbursements.length;allDisbursements=allDisbursements.filter(function(d){return d.id!==oid});gone=allDisbursements.length!==n1}
    if(gone)rtScheduleRender();
    return;
  }
  var changed=false;
  if(table==='loans'){
    if(!rtInScope(row,row.id))return;
    var isNew=!allLoans.some(function(l){return l.id===row.id});
    changed=rtUpsert(allLoans,row);
    // สัญญาใหม่ของคนที่ยังไม่มีในเครื่อง → ดึงข้อมูลคนคนเดียว (ไม่ดึงทั้งตาราง)
    if(isNew&&!allPersons.some(function(x){return x.id===row.person_id})){
      _sb.from('persons').select(PERSON_COLS).eq('id',row.person_id).maybeSingle().then(function(r){
        if(r&&r.data&&!allPersons.some(function(x){return x.id===r.data.id})){allPersons.push(r.data);rtScheduleRender()}
      });
    }
  }else if(table==='daily_records'){
    if(!rtInScope(null,row.loan_id))return;
    row.customer_id=row.loan_id;   // alias เหมือน rebuildAndRender
    changed=rtUpsert(allRecords,row);
    if(changed)_rtNeedSort=true;
  }else{
    if(!rtInScope(row,row.loan_id))return;
    changed=rtUpsert(allDisbursements,row);
  }
  if(changed)rtScheduleRender();
}
function startRealtime(){
  if(_rtChannel||typeof _sb.channel!=='function')return;   // mock/เวอร์ชันเก่าไม่มี channel = ข้ามเงียบๆ
  try{
    _rtChannel=_sb.channel('db-live')
      .on('postgres_changes',{event:'*',schema:'public',table:'loans'},function(p){rtApply('loans',p)})
      .on('postgres_changes',{event:'*',schema:'public',table:'daily_records'},function(p){rtApply('daily_records',p)})
      .on('postgres_changes',{event:'*',schema:'public',table:'disbursements'},function(p){rtApply('disbursements',p)})
      .on('postgres_changes',{event:'*',schema:'public',table:'persons'},function(p){
        // sync คนให้ครบทุกแบบ — ถ้าปล่อยให้เครื่องจำ "คนที่ถูกลบ" ค้างไว้ เพิ่มลูกค้าซ้ำจะชน FK loans_person_id_fkey
        if(p.eventType==='DELETE'){
          var did=p.old&&p.old.id;if(!did)return;
          allPersons=allPersons.filter(function(x){return x.id!==did});rtScheduleRender();return;
        }
        if(!p.new||!p.new.id)return;
        var i=allPersons.findIndex(function(x){return x.id===p.new.id});
        if(i>=0){
          var merged=Object.assign({},allPersons[i],p.new);
          if(rtSameRow(allPersons[i],merged))return;   // ไม่มีอะไรเปลี่ยน (echo ของที่เครื่องนี้เพิ่งแก้เอง)
          allPersons[i]=merged;
        }
        else if(isOwner())allPersons.push(p.new);   // role อื่น: คนใหม่ในขอบเขตจะมาพร้อมสัญญา (ดึงเอง) — ไม่ดันคนบ้านอื่นเข้าเครื่อง
        else return;
        rtScheduleRender();
      })
      .subscribe();
  }catch(e){_rtChannel=null}
}
function stopRealtime(){
  if(_rtChannel){try{_sb.removeChannel(_rtChannel)}catch(e){}_rtChannel=null}
  _rtPending={};clearTimeout(_rtFlush);clearTimeout(_rtRenderTimer);
}
// ทางสำรอง: payload ผิดปกติ → โหลดสัญญานั้นใหม่ (debounce 600ms)
function queueLoanRefresh(loanId){
  _rtPending[loanId]=1;
  clearTimeout(_rtFlush);
  _rtFlush=setTimeout(async function(){
    var ids=Object.keys(_rtPending);_rtPending={};
    for(var i=0;i<ids.length;i++)await refreshLoan(ids[i]);
    if(document.getElementById('modal-detail').classList.contains('open')&&currentDetailId
       &&allCustomers.some(function(c){return c.id===currentDetailId}))openDetail(currentDetailId);
  },600);
}

// ประกอบ "ลูกค้า" รูปแบบเดิม (1 แถว/สัญญา) จาก loans + persons
function buildCustomers(){
  var personById=indexBy(allPersons,'id');
  allCustomers=allLoans.map(function(l){
    var p=personById[l.person_id]||{};
    return Object.assign({},l,{
      person_id:l.person_id,
      full_name:p.full_name||'(ไม่ทราบชื่อ)',
      // ลิงก์กลุ่มเฟสเก็บที่สัญญา (ต่อบ้าน — กันทับกันข้ามบ้าน) · ของเก่าที่ยังอยู่ที่ตัวคน = fallback
      phone:p.phone||null,id_card:p.id_card||null,facebook_url:p.facebook_url||null,fb_group_url:l.fb_group_url||p.fb_group_url||null,
      bank_name:p.bank_name||null,bank_account:p.bank_account||null
    });
  });
}

/* ═══ AUTO OVERDUE ═══ */
// คำนวณสถานะ "ค้าง" ฝั่งเครื่องเท่านั้น ไม่เขียนลง DB — เดิมทุกเครื่องเขียน status='overdue' ให้ทุกสัญญาที่เลยกำหนดทุกครั้งที่วาดหน้าจอ
// ข้ามวันแล้วเครื่องแรกที่เปิดเขียนเป็นร้อยแถว → Realtime ส่งเหตุการณ์ถึงทุกเครื่อง (พายุ egress) · ทุกเครื่องคำนวณจากวันที่ได้ผลตรงกันอยู่แล้ว
// (แถวใน DB ที่เป็น 'overdue' อยู่แล้วคงไว้ได้ ไม่ต้องเคลียร์ · รับเงินแล้วระบบเขียนกลับเป็น 'normal' ตามเดิม)
async function autoUpdateOverdue(){
  var t=todayISO();
  allCustomers.forEach(function(c){
    if(c.status==='normal'&&isOverdue(c,t))c.status='overdue';
  });
}

// กองที่เข้าถึงได้ = กองที่มีบ้านที่เราเห็น
function accessibleGroups(){
  var bids=myBranchIds(),gset={};
  allBranches.forEach(function(b){if(bids.indexOf(b.id)>=0&&b.group_id)gset[b.group_id]=true});
  return allGroups.filter(function(g){return gset[g.id]});
}
function populateFilters(){
  // ปุ่มกรองบ้าน: dashboard + หน้าลูกค้า
  if(typeof renderDashGroupBtns==='function') renderDashGroupBtns();
  if(typeof renderDashBranchBtns==='function') renderDashBranchBtns();
  if(typeof renderCustGroupBtns==='function') renderCustGroupBtns();
  if(typeof renderCustBranchBtns==='function') renderCustBranchBtns();
}
// แปลง branch_id → ชื่อกอง / ชื่อบ้าน
function branchName(id){var b=allBranches.find(function(x){return x.id===id});return b?b.name:'—'}
function groupNameOfBranch(id){var b=allBranches.find(function(x){return x.id===id});if(!b||!b.group_id)return '—';var g=allGroups.find(function(x){return x.id===b.group_id});return g?g.name:'—'}

// รหัสลูกค้า = รหัสบ้าน + เลขลำดับในบ้าน (เช่น AA01) — ตั้งรหัสบ้านที่หน้าตั้งค่า
function padNo(n){return String(+n||0).padStart(3,'0')}
function custCode(c){
  var b=allBranches.find(function(x){return x.id===c.branch_id});
  var code=b&&b.code?b.code:'';
  if(code)return code+(c.cust_no?padNo(c.cust_no):'');
  return '#'+(c.cust_no||c.seq); // ยังไม่ตั้งรหัสบ้าน → ใช้เลขสำรอง
}
// เลขลูกค้าถัดไปของบ้าน — ต่อคน (คนเดิมในบ้านเดิม = เลขเดิม) · ไม่ reuse ของคนอื่น
function nextCustNo(branchId,personId){
  var ex=allLoans.find(function(l){return l.branch_id===branchId&&l.person_id===personId&&l.cust_no});
  if(ex)return ex.cust_no;
  var max=0;allLoans.forEach(function(l){if(l.branch_id===branchId&&+l.cust_no>max)max=+l.cust_no});
  return max+1;
}
// เวอร์ชันถาม DB จริง — กันรหัสซ้ำจากข้อมูลในเครื่องค้าง/สองเครื่องเพิ่มพร้อมกัน (เจอจริง: DA024 ซ้ำ 2 คน)
// query เบามาก (เฉพาะ 2 คอลัมน์ของบ้านเดียว) · พลาด → ถอยไปคิดจากหน่วยความจำแบบเดิม
async function nextCustNoDB(branchId,personId){
  try{
    var r=await fetchAllRows(function(){return _sb.from('loans').select('person_id,cust_no').eq('branch_id',branchId).order('cust_no')});
    if(r.error||!r.data)return nextCustNo(branchId,personId);
    var mine=0,max=0;
    r.data.forEach(function(x){var n=+x.cust_no||0;if(n>max)max=n;if(x.person_id===personId&&n>mine)mine=n;});
    return mine||max+1;
  }catch(e){return nextCustNo(branchId,personId)}
}

