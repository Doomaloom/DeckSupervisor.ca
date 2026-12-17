import { useEffect, useState } from "react";
import { staffApi, type StaffAppointments, type StaffHold } from "../../../lib/serverApi";
import { Action, field, panel, placeName } from "./Controls";

export function StaffRecords({ refresh }: { refresh: () => void }) {
    const [holds, setHolds] = useState<StaffHold[]>();
    const [failed, setFailed] = useState(false);
    const [staffId, setStaffId] = useState("");
    useEffect(() => {
        staffApi.holds().then(result => setHolds(result.holds), () => setFailed(true));
    }, []);
    return <section className={panel}>
        <h2>Staff records and accounts</h2>
        <p>Use the existing staff reference to update a record. Verify the employee’s identity before linking a confirmed account.</p>
        <Action label="Save staff record" submit={async form => {
            const { staff } = await staffApi.save(field(form, "ref"), field(form, "name"), field(form, "status"));
            setStaffId(staff.id);
            refresh();
            return "Saved staff ID " + staff.id;
        }}>
            <label>Staff reference<input required name="ref" maxLength={64} /></label>
            <label>Display name<input required name="name" /></label>
            <label>Employment<select name="status" required defaultValue="">
                <option value="">Choose status</option>
                <option value="full_time">Full-time</option>
                <option value="part_time">Part-time</option>
            </select></label>
        </Action>
        <Action key={staffId} label="Link account" submit={async form => {
            const { link } = await staffApi.link(field(form, "staff"), field(form, "account"));
            return "Linked. Keep this link ID for retirement — " + link.id;
        }}>
            <label>Staff ID<input required defaultValue={staffId} name="staff" /></label>
            <label>Account ID<input required name="account" /></label>
            <label><input required type="checkbox" /> Identity verified</label>
        </Action>
        <Action label="Retire link" confirm="Retire this staff link and end linked staff access?" submit={async form => {
            await staffApi.retire(field(form, "link"), field(form, "reason"));
            refresh();
            return "Link retired.";
        }}>
            <label>Link ID<input required name="link" /></label>
            <label>Reason<select name="reason" required defaultValue="">
                <option value="">Choose reason</option>
                <option value="employment_ended">Employment ended</option>
                <option value="relinked">Relinking</option>
                <option value="error">Incorrect link</option>
                <option value="account_closed">Account closed</option>
            </select></label>
        </Action>
        <h3>Open identity holds</h3>
        {failed && <p role="alert">Couldn’t load holds. Reload the page to retry.</p>}
        {holds?.length === 0 && <p>No open holds.</p>}
        {holds?.map(hold => <Action key={hold.id} label="Resolve hold" confirm="Mark this hold resolved? This does not link an account." submit={async () => {
            await staffApi.resolve(hold.id);
            setHolds(rows => rows?.filter(row => row.id !== hold.id));
        }}>
            <span>{hold.reason} · {new Date(hold.createdAt).toLocaleDateString()} · {hold.id}</span>
        </Action>)}
    </section>;
}

export function Programmers({ data, refresh }: { data: StaffAppointments; refresh: () => void }) {
    const places = [
        ...data.centres.map(c => ({ centreId: c.id })),
        ...data.families.map(f => ({ familyId: f.id })),
    ];
    return <section className={panel}>
        <h2>Programmers</h2>
        <p>Appoint another full-time employee, then assign the centres or families they manage.</p>
        <Action label="Appoint programmer" submit={async form => {
            await staffApi.appoint(field(form, "staff"), field(form, "program"));
            refresh();
            return "Programmer appointed.";
        }}>
            <label>Full-time staff ID<input required name="staff" /></label>
            <label>Program<select required name="program" defaultValue="">
                <option value="">Choose program</option>
                {data.programs.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select></label>
        </Action>
        {data.programmers.map(role => <article key={role.id} className="space-y-3 border-t border-slate-200 pt-4">
            <Action label="End appointment" confirm={`End the programmer appointment for ${role.displayName} and all its management assignments?`} submit={async () => {
                await staffApi.endAppointment(role.id);
                refresh();
            }}>
                <h3>{role.displayName} · {data.programs.find(p => p.id === role.programId)?.name}</h3>
            </Action>
            {role.scopes.map(scope => <Action key={scope.id} label="End assignment" confirm={`End management of ${placeName(data, scope)} for ${role.displayName}?`} submit={async () => {
                await staffApi.endScope(scope.id);
                refresh();
            }}>
                <span>{placeName(data, scope)}</span>
            </Action>)}
            <Action label="Assign place" submit={async form => {
                const end = field(form, "end");
                await staffApi.addScope(role.id, places[Number(field(form, "place"))], end ? new Date(end).toISOString() : undefined);
                refresh();
                return "Management assignment added.";
            }}>
                <label>Place<select required name="place" defaultValue="">
                    <option value="">Choose place</option>
                    {places.map((place, index) => <option key={index} value={index}>{placeName(data, place)}</option>)}
                </select></label>
                <label>Ends (optional)<input type="datetime-local" name="end" /></label>
            </Action>
        </article>)}
    </section>;
}
