"use server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { requireUser, rateLimit } from "@/lib/auth";
import { service } from "@/lib/db";
import { revalidatePath } from "next/cache";
import type { Result } from "@/app/actions";

type Payment = { id:string; amount_kes:number; external_reference:string; provider_reference:string|null; status:string };
function auth() {
  const token=process.env.PAYHERO_AUTH_TOKEN?.trim();
  if (!token) throw new Error("Payment unavailable");
  return /^Basic /i.test(token)?token:"Basic "+token;
}
export async function startInspectionPayment(_:Result,f:FormData):Promise<Result>{
  const u=await requireUser();
  try {
    if(process.env.PAYHERO_ENABLED!=="1") return {error:"Payment collection is not yet available."};
    const listing=z.uuid().parse(f.get("listing"));
    const phone=z.string().regex(/^(?:\+254|254|0)[17]\d{8}$/).parse(String(f.get("phone")).trim()).replace(/^(?:\+254|254)/,"0");
    const channel=Number(process.env.PAYHERO_CHANNEL_ID);
    const authorization=auth();
    if(!Number.isSafeInteger(channel)||channel<=0) return {error:"Payment channel unavailable."};
    await rateLimit("inspection-pay:"+u.id,3);
    const payment=await service(async q=>{
      const [l]=await q<{id:string}>("SELECT id FROM listings WHERE id=$1 AND seller_id=$2 AND status='pending' FOR UPDATE",[listing,u.id]);
      if(!l) throw new Error("Listing unavailable");
      const [existing]=await q<Payment>("SELECT * FROM listing_inspection_payments WHERE listing_id=$1 AND status IN ('pending','unknown','paid')",[listing]);
      if(existing) return null;
      const [fee]=await q<{inspection_fee_kes:number}>("SELECT inspection_fee_kes FROM marketplace_payment_settings WHERE id=1");
      if(Number(f.get("quoted_fee"))!==fee.inspection_fee_kes) throw new Error("Fee changed");
      return (await q<Payment>("INSERT INTO listing_inspection_payments(listing_id,seller_id,amount_kes,external_reference) VALUES($1,$2,$3,$4) RETURNING *",[listing,u.id,fee.inspection_fee_kes,"TSM-"+randomUUID()]))[0];
    });
    if(!payment) return {error:"A payment already exists. Check its status instead of paying again."};
    try {
      const response=await fetch("https://backend.payhero.co.ke/api/v2/payments",{method:"POST",headers:{Authorization:authorization,"Content-Type":"application/json"},body:JSON.stringify({amount:payment.amount_kes,phone_number:phone,channel_id:channel,provider:"m-pesa",external_reference:payment.external_reference}),signal:AbortSignal.timeout(15000),cache:"no-store"});
      const data=await response.json().catch(()=>null);
      console.info("PayHero initiation response",{httpStatus:response.status,hasReference:typeof data?.reference==="string",success:data?.success===true,reference:payment.external_reference});
      if(!data||!response.ok||data.success!==true||typeof data.reference!=="string"||!data.reference) {
        // Classify provider diagnostics without recording credentials, phone numbers or arbitrary response text.
        const diagnostic = JSON.stringify(data ?? {}).toLowerCase();
        const category = /insufficient|wallet|balance/.test(diagnostic) ? "WALLET_OR_BALANCE" :
          /callback|webhook/.test(diagnostic) ? "CALLBACK_CONFIGURATION" :
          /channel/.test(diagnostic) ? "CHANNEL_CONFIGURATION" :
          /authoriz|authenticat|credential|token|api.key/.test(diagnostic) ? "AUTHENTICATION" :
          /phone|msisdn/.test(diagnostic) ? "PHONE_FORMAT" :
          /amount/.test(diagnostic) ? "AMOUNT_VALIDATION" :
          /reference/.test(diagnostic) ? "REFERENCE_VALIDATION" :
          /limit|blocked|restrict|kyc/.test(diagnostic) ? "PROVIDER_RESTRICTION" : "UNCLASSIFIED";
        console.warn("PayHero rejection diagnostic",{httpStatus:response.status,category,reference:payment.external_reference});
        await service(q=>q("UPDATE listing_inspection_payments SET status='unknown' WHERE id=$1 AND status='pending'",[payment.id]));
        revalidatePath("/dashboard");
        return {error:"PayHero did not confirm payment (HTTP "+response.status+", "+category+"). Do not retry until reconciled."};
      }
      await service(q=>q("UPDATE listing_inspection_payments SET provider_reference=$1 WHERE id=$2",[data.reference,payment.id]));
      revalidatePath("/dashboard");
      return {success:"Payment request accepted by PayHero. Check your phone, then verify payment."};
    } catch (cause) {
      console.warn("PayHero initiation unresolved",{reference:payment.external_reference,errorType:cause instanceof Error?cause.name:"Unknown"});
      await service(q=>q("UPDATE listing_inspection_payments SET status='unknown' WHERE id=$1 AND status='pending'",[payment.id]));
      return {error:"Payment request outcome is unknown. Do not retry; contact support for reconciliation."};
    }
  } catch {return {error:"Unable to initiate payment. Check your listing, phone and displayed fee."};}
}
export async function verifyInspectionPayment(_:Result,f:FormData):Promise<Result>{
  const u=await requireUser();
  try {
    await rateLimit("inspection-verify:"+u.id,20);
    const listing=z.uuid().parse(f.get("listing"));
    const [p]=await service(q=>q<Payment>("SELECT * FROM listing_inspection_payments WHERE listing_id=$1 AND seller_id=$2 AND status IN ('pending','unknown','paid')",[listing,u.id]));
    if(!p?.provider_reference) return {error:"No provider reference available. Contact support; do not retry."};
    if(p.status==="paid") return {success:"Payment already verified."};
    const response=await fetch("https://backend.payhero.co.ke/api/v2/transaction-status?reference="+encodeURIComponent(p.provider_reference),{headers:{Authorization:auth()},cache:"no-store",signal:AbortSignal.timeout(15000)});
    if(!response.ok) return {error:"Unable to verify yet. Do not pay again."};
    const data=await response.json();
    if(data.reference!==p.provider_reference) return {error:"Reference mismatch; contact support."};
    if(data.status==="FAILED"){
      await service(q=>q("UPDATE listing_inspection_payments SET status='failed' WHERE id=$1 AND status IN ('pending','unknown')",[p.id]));
      revalidatePath("/dashboard");return {success:"Provider confirmed failure. You may initiate a new payment."};
    }
    if(data.status!=="SUCCESS"||data.success!==true||typeof data.provider_reference!=="string"||!data.provider_reference) return {error:"Payment not confirmed yet. Check again later."};
    await service(q=>q("UPDATE listing_inspection_payments SET status='paid',receipt=$1,paid_at=now() WHERE id=$2 AND status IN ('pending','unknown')",[data.provider_reference,p.id]));
    revalidatePath("/dashboard");return {success:"Payment verified. You may book inspection."};
  } catch {return {error:"Could not verify payment. Do not pay again until resolved."};}
}

export async function releaseUnacceptedInspectionPayment(_:Result,f:FormData):Promise<Result>{
  const u=await requireUser();
  if(u.role!=="super_admin") return {error:"Only the super-admin can reconcile unresolved payments."};
  try {
    await rateLimit("inspection-reconcile:"+u.id,5);
    const id=z.uuid().parse(f.get("payment"));
    if(f.get("checked")!=="yes") return {error:"Confirm you checked the provider and M-Pesa history."};
    await service(async q=>{
      const rows=await q<{id:string;external_reference:string}>("UPDATE listing_inspection_payments SET status='failed' WHERE id=$1 AND status='unknown' AND provider_reference IS NULL AND receipt IS NULL AND created_at < now()-interval '2 minutes' RETURNING id,external_reference",[id]);
      if(!rows.length) throw new Error("Not eligible");
      await q("INSERT INTO audit_logs(actor_id,action,entity_id) VALUES($1,$2,$3)",[u.id,"inspection.payment_reconciled_no_provider_record: "+rows[0].external_reference,id]);
    });
    revalidatePath("/super-admin");revalidatePath("/dashboard");
    return {success:"Previous attempt closed after manual reconciliation. The seller may initiate a new payment."};
  }catch{return {error:"Unable to release this payment. Only unresolved attempts without a provider reference older than two minutes are eligible."};}
}
