import { isAdmin } from "@/lib/roles";
import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { startInspectionPayment, verifyInspectionPayment } from "@/app/inspection-payment-actions";
import { bookInspection } from "@/app/actions";
import { service, transaction } from "@/lib/db";
import { ActionForm } from "@/components/action-form";
import { updateProfile, logout, listingStatus } from "@/app/actions";
import type { Listing } from "@/lib/catalog";
import { money } from "@/lib/validation";
export const metadata = {
  title: "Dashboard",
  robots: { index: false, follow: false },
};
export default async function Dashboard() {
  const u = await requireUser();
  const data = await transaction(u, async (q) => ({
    listings: await q<Listing>(
      "SELECT * FROM listings WHERE seller_id=$1 ORDER BY created_at DESC LIMIT 100",
      [u.id],
    ),
    notifications: await q<{ id: string; body: string }>(
      "SELECT * FROM notifications ORDER BY created_at DESC LIMIT 30",
    ),
    inspections: await q<{
      id: string;
      status: string;
      starts_at: string;
      name: string;
    }>(
      "SELECT i.id,i.status,s.starts_at,l.name FROM inspections i JOIN inspection_slots s ON s.id=i.slot_id JOIN locations l ON l.id=s.location_id ORDER BY s.starts_at DESC LIMIT 30",
    ),
  }));
  const billing = await service(async q=>({fee:(await q<{inspection_fee_kes:number}>("SELECT inspection_fee_kes FROM marketplace_payment_settings WHERE id=1"))[0].inspection_fee_kes,payments:await q<{listing_id:string;status:string;amount_kes:number;external_reference:string}>("SELECT listing_id,status,amount_kes,external_reference FROM listing_inspection_payments WHERE seller_id=$1 AND status IN ('pending','unknown','paid')",[u.id]),slots:await q<{id:string;name:string;address:string;starts_at:string}>("SELECT * FROM available_inspection_slots()"),bookings:await q<{listing_id:string;status:string}>("SELECT listing_id,status FROM inspections WHERE requester_id=$1 AND status IN ('requested','confirmed','completed')",[u.id])}));
  return (
    <div className="wrap section">
      <div className="section-heading horizontal">
        <div>
          <div className="eyebrow">YOUR MARKETPLACE</div>
          <h1 className="page-title">Hello, {u.name}.</h1>
        </div>
        <Link className="button" href="/sell">
          Create a listing
        </Link>
      </div>
      <div className="dashboard-nav">
        <Link href="/messages">Messages & offers</Link>
        <Link href="/favourites">Saved laptops</Link>
        <Link href={"/sellers/" + u.id}>Public profile</Link>
        {isAdmin(u.role) && <Link href="/admin">Administration</Link>}
        {u.role === "super_admin" && (
          <Link href="/super-admin">Super admin</Link>
        )}
        <Link href="/support">Support requests</Link>
        <form action={logout}>
          <button className="secondary">Sign out</button>
        </form>
      </div>
      <h2>Your listings</h2>
      {!data.listings.length && (
        <div className="notice">
          You haven’t listed a laptop yet. Start with its model, specifications
          and real photographs.
        </div>
      )}
      {data.listings.map((l) => {
        const payment=billing.payments.find(p=>p.listing_id===l.id);
        const booking=billing.bookings.find(p=>p.listing_id===l.id);
        return (
        <article className="dashboard-item" key={l.id}>
          <div>
            <span className="badge">{l.status}</span>
            <h3>
              <Link href={"/laptop/" + l.id}>
                {l.brand} {l.model}
              </Link>
            </h3>
            <p>
              {money(l.price)} · {l.moderation_note || "No moderation note"}
            </p>
            <Link href={"/sell?edit=" + l.id}>Edit listing</Link>
          </div>
          {l.status==="pending" && <section className="panel">
            <h3>Payment &amp; inspection booking</h3>
            <p className="fine">Step 1: Pay the inspection fee. Step 2: Select an inspection appointment after payment is verified. Step 3: Await inspection and approval.</p>
            {payment ? <p>Payment: {payment.status} · KSh {payment.amount_kes} · {payment.external_reference}</p> : <p>Inspection fee: KSh {billing.fee}</p>}
            {!payment && (process.env.PAYHERO_ENABLED==="1" ? <ActionForm action={startInspectionPayment} label={"Pay KSh "+billing.fee+" via M-Pesa"}>
              <input type="hidden" name="listing" value={l.id}/><input type="hidden" name="quoted_fee" value={billing.fee}/>
              <label>M-Pesa phone number<input name="phone" type="tel" required placeholder="07XXXXXXXX"/></label>
              <p className="fine">This pays for inspection, not guaranteed listing approval.</p>
            </ActionForm> : <p>Payment collection is temporarily unavailable.</p>)}
            {payment && payment.status!=="paid" && <ActionForm action={verifyInspectionPayment} label="Verify existing payment"><input type="hidden" name="listing" value={l.id}/></ActionForm>}
            {payment?.status!=="paid" && <div className="notice"><strong>Book inspection</strong><p>Complete and verify your M-Pesa payment to unlock available appointments.</p></div>}
            {payment?.status==="paid" && (booking ? <p>Inspection: {booking.status}. Publication requires physical inspection approval.</p> : billing.slots.length ? <ActionForm action={bookInspection} label="Book inspection"><input type="hidden" name="listing" value={l.id}/><label>Available appointment<select name="slot" required>{billing.slots.map(s=><option key={s.id} value={s.id}>{s.name} · {s.address} · {new Date(s.starts_at).toLocaleString("en-KE",{timeZone:"Africa/Nairobi"})} EAT</option>)}</select></label></ActionForm> : <p>No inspection slots currently available. Contact support.</p>)}
          </section>}
          <ActionForm action={listingStatus} label="Update status">
            <input type="hidden" name="listing" value={l.id} />
            <label>
              Status
              <select name="status">
                <option value="sold">Sold</option>
                <option value="archived">Archived</option>
                <option value="pending">Resubmit for review</option>
              </select>
            </label>
          </ActionForm>
        </article>
      );})}
      <div className="dashboard-columns">
        <section>
          <h2 id="notifications">Notifications</h2>
          {data.notifications.length ? (
            data.notifications.map((n) => (
              <p className="notice" key={n.id}>
                {n.body}
              </p>
            ))
          ) : (
            <p>No notifications yet.</p>
          )}
          <h2>Inspection appointments</h2>
          {data.inspections.length ? (
            data.inspections.map((i) => (
              <p key={i.id}>
                {i.name} ·{" "}
                {new Date(i.starts_at).toLocaleString("en-KE", {
                  timeZone: "Africa/Nairobi",
                })}{" "}
                EAT · {i.status}
              </p>
            ))
          ) : (
            <p>No inspection requests yet.</p>
          )}
        </section>
        <section>
          <h2>Your public profile</h2>
          <ActionForm action={updateProfile} label="Save profile">
            <label>
              Public name
              <input
                name="name"
                defaultValue={u.name}
                minLength={2}
                maxLength={80}
                required
              />
            </label>
            <label>
              Seller type
              <select name="seller_type" defaultValue={u.seller_type}>
                <option value="individual">Individual</option>
                <option value="dealer">Dealer</option>
              </select>
            </label>
            <label>
              About you
              <textarea name="bio" defaultValue={u.bio} maxLength={1000} />
            </label>
            <p className="fine">
              Do not include private addresses, phone numbers or identity
              documents. Choosing “dealer” does not verify your business.
            </p>
          </ActionForm>
        </section>
      </div>
    </div>
  );
}
