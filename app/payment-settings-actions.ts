"use server";
import { requireUser, rateLimit } from "@/lib/auth";
import { service } from "@/lib/db";
import { revalidatePath } from "next/cache";
import type { Result } from "@/app/actions";
import { verifyPassword } from "@/lib/security";
export async function setInspectionFee(_: Result, form: FormData): Promise<Result> {
  const u = await requireUser();
  if (u.role !== "super_admin") return {error:"Super-admin access required."};
  const fee = Number(form.get("fee"));
  if (!Number.isInteger(fee) || fee < 1 || fee > 100000) return {error:"Enter a whole KSh amount between 1 and 100,000."};
  try {
    await rateLimit("inspection-fee:"+u.id, 5);
    await service(async q => {
      const [account] = await q<{password_hash:string;role:string}>("SELECT password_hash,role FROM users WHERE id=$1 FOR UPDATE",[u.id]);
      if (!account || account.role !== "super_admin" || !await verifyPassword(String(form.get("password")||""),account.password_hash)) throw new Error("Unauthorized");
      await q("UPDATE marketplace_payment_settings SET inspection_fee_kes=$1 WHERE id=1",[fee]);
      await q("INSERT INTO audit_logs(actor_id,action) VALUES($1,$2)",[u.id,"inspection.fee_changed:"+fee]);
    });
    revalidatePath("/super-admin");
    return {success:"Inspection fee updated for new payments."};
  } catch { return {error:"Could not update fee. Check your password and try again."}; }
}
