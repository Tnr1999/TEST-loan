-- Phase 19: เพิ่ม role "pay" (การเงิน) — ยืนยันโอนเงินได้อย่างเดียว เห็นทุกกอง/ทุกบ้าน — รันครั้งเดียวใน SQL Editor
alter type user_role add value if not exists 'pay';
