-- Phase 20: กันยอดเบิกเบิ้ล — 1 สัญญามียอดเบิก kind='new' ได้แค่ 1 แถว — รันครั้งเดียวใน SQL Editor
-- ① เคลียร์แถวซ้ำที่เกิดไปแล้ว (เก็บแถวแรกสุดของแต่ละสัญญา ลบที่เหลือ)
delete from disbursements d
using disbursements d2
where d.kind = 'new' and d2.kind = 'new'
  and d.loan_id = d2.loan_id
  and (d.created_at, d.id) > (d2.created_at, d2.id);
-- ② กันซ้ำระดับ DB
create unique index if not exists uq_disbursements_new_per_loan on disbursements(loan_id) where kind = 'new';
