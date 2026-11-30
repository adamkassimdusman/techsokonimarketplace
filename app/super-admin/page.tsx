import Link from "next/link";

import { requireUser } from "@/lib/auth";
import { service } from "@/lib/db";
import { ActionForm } from "@/components/action-form";
import { releaseUnacceptedInspectionPayment } from "@/app/inspection-payment-actions";
import { setInspectionFee } from "@/app/payment-settings-actions";
import { manageAdmin } from "@/app/interaction-actions";
export const metadata = {
  title: "Super admin",
  robots: { index: false, follow: false },
};
export default async function SuperAdmin() {
  const u = await requireUser();
  if (u.role !== "super_admin")
    return (
      <div className="narrow section">
        <div className="eyebrow">ACCOUNT ACCESS</div>
        <h1>Super-admin access required</h1>
        <p>
          You are signed in as {u.email}. This account does not have permission
          to manage administrators. Ask the site owner to enable access for this
          email.
        </p>
        <Link href="/dashboard" className="button">
          Back to your account
        </Link>
      </div>
    );
  const { staff, audit, settings, unresolved } = await service(async (q) => ({
    unresolved: await q<{id:string;external_reference:string;amount_kes:number;created_at:string;email:string}>("SELECT p.id,p.external_reference,p.amount_kes,p.created_at,u.email FROM listing_inspection_payments p JOIN users u ON u.id=p.seller_id WHERE p.status='unknown' AND p.provider_reference IS NULL AND p.receipt IS NULL ORDER BY p.created_at DESC LIMIT 100"),
    settings: (await q<{inspection_fee_kes:number}>("SELECT inspection_fee_kes FROM marketplace_payment_settings WHERE id=1"))[0],
    staff: await q<{ id: string; name: string; email: string; role: string }>(
      "SELECT id,name,email,role FROM users WHERE role IN ('admin','super_admin') ORDER BY name LIMIT 100",
    ),
    audit: await q<{ id: string; action: string; created_at: string }>(
      "SELECT id,action,created_at FROM audit_logs WHERE action LIKE 'user.role.%' OR action LIKE 'operator.%' ORDER BY created_at DESC LIMIT 50",
    ),
  }));
  return (
    <div className="wrap section">
      <div className="eyebrow">SUPER ADMINISTRATOR</div>
      <h1>Manage administrator access</h1>
      <div className="button-row">
        <Link className="button" href="/admin#listing-moderation">
          Listing approvals
        </Link>
        <Link className="button secondary" href="/admin/interactions">
          Client interactions
        </Link>
      </div>
      <section className="panel">
        <h2>Marketplace inspection fee</h2>
        <p>Applies to new inspection payment requests only.</p>
        <ActionForm action={setInspectionFee} label="Save inspection fee">
          <label>Fee (KES)<input name="fee" type="number" min={1} max={100000} step={1} defaultValue={settings.inspection_fee_kes} required /></label>
          <label>Your current password<input name="password" type="password" autoComplete="current-password" required /></label>
        </ActionForm>
        <p className="fine">PayHero collection: {process.env.PAYHERO_ENABLED==="1"?"Enabled":"Disabled"}</p>
      </section>
      <section className="panel" id="payment-reconciliation"><h2>Unresolved inspection payments</h2><p>Only release an attempt after checking that PayHero has no matching transaction and the payer confirms no debit or pending prompt. Never release a payment with a receipt.</p>{unresolved.length===0 && <p>No eligible unresolved attempts.</p>}{unresolved.map(p=><article key={p.id} className="panel"><strong>{p.external_reference}</strong><p>{p.email} · KSh {p.amount_kes} · {new Date(p.created_at).toLocaleString("en-KE",{timeZone:"Africa/Nairobi"})} EAT</p><ActionForm action={releaseUnacceptedInspectionPayment} label="Allow new payment attempt"><input type="hidden" name="payment" value={p.id}/><label className="check"><input name="checked" type="checkbox" value="yes" required/> I checked PayHero and M-Pesa and confirmed no payment or pending prompt.</label></ActionForm></article>)}</section>
      <div className="dashboard-columns">
        <section>
          <h2>Grant or remove admin access</h2>
          <p>
            The person must already have a registered account. Super-admin roles
            can only be bootstrapped by a local operator.
          </p>
          <ActionForm action={manageAdmin} label="Update administrator access">
            <label>
              Registered account email
              <input type="email" name="email" required />
            </label>
            <label>
              Access level
              <select name="role">
                <option value="admin">Administrator</option>
                <option value="member">Member (remove admin access)</option>
              </select>
            </label>
            <label>
              Your current password
              <input
                type="password"
                name="password"
                autoComplete="current-password"
                required
                minLength={12}
                maxLength={128}
              />
            </label>
            <label className="check">
              <input type="checkbox" name="confirmed" value="yes" required />I
              confirm this account’s access should change. Their existing
              sessions will be signed out.
            </label>
          </ActionForm>
        </section>
        <section>
          <h2>Current administrators</h2>
          {staff.map((s) => (
            <article key={s.id} className="panel">
              <strong>{s.name}</strong>
              <p>
                {s.email} · {s.role.replace("_", " ")}
              </p>
            </article>
          ))}
          <h2>Access audit trail</h2>
          {audit.map((a) => (
            <p className="fine" key={a.id}>
              {a.action} ·{" "}
              {new Date(a.created_at).toLocaleString("en-KE", {
                timeZone: "Africa/Nairobi",
              })}{" "}
              EAT
            </p>
          ))}
        </section>
      </div>
    </div>
  );
}
