import { useEffect, useState } from "react";
import { useAuth } from "../../../app/providers/AuthContext";
import { staffApi, type StaffAppointments } from "../../../lib/serverApi";
import { Programmers, StaffRecords } from "./Admin";
import { Action, button, panel } from "./Controls";
import { Directory } from "./Directory";

function Management({ admin, programmer }: { admin: boolean; programmer: boolean }) {
    const [data, setData] = useState<StaffAppointments>();
    const [failed, setFailed] = useState(false);
    const [version, setVersion] = useState(0);
    const refresh = () => setVersion(value => value + 1);
    useEffect(() => {
        let current = true;
        setFailed(false);
        staffApi.appointments().then(result => {
            if (current) setData(result);
        }, () => {
            if (current) {
                setData(undefined);
                setFailed(true);
            }
        });
        return () => { current = false; };
    }, [version]);

    return <div className="mx-auto max-w-5xl space-y-5 p-2 sm:p-5 text-text [overflow-wrap:anywhere] sm:text-sm [&_button]:min-h-11 [&_select]:min-h-11 [&_input:not([type=checkbox])]:min-h-11 [&_h2]:text-xl [&_h2]:font-semibold [&_h3]:text-base [&_h3]:font-semibold [&_input:not([type=checkbox])]:block [&_input]:max-w-full [&_input]:rounded-lg [&_input]:border [&_input]:p-2 [&_select]:block [&_select]:max-w-full [&_select]:rounded-lg [&_select]:border [&_select]:p-2 [&_label]:max-w-full">
        <h1 className="text-2xl font-bold">Staff management</h1>
        {admin && <StaffRecords refresh={refresh} />}
        {failed ? <div role="alert">Couldn’t load appointments. <button className={button} onClick={refresh}>Retry</button></div>
            : !data && <p>Loading appointments…</p>}
        {data && <>
            {admin && <Programmers data={data} refresh={refresh} />}
            {programmer && <Directory data={data} refresh={refresh} />}
            <section className={panel}>
                <h2>Supervisor designations</h2>
                {!data.supervisors.length && <p>No active designations to show.</p>}
                {data.supervisors.map(row => {
                    const program = data.programs.find(p => p.id === row.programId)?.name ?? row.programId;
                    const name = <span>{row.displayName} · {program}</span>;
                    return row.canRevoke ? <Action key={row.id} label="Revoke designation"
                        confirm={`Revoke ${row.displayName}’s citywide ${program} designation? Affected supervisor shifts will need replacement. Instructor duties and Teams stay unchanged.`}
                        submit={async () => {
                            await staffApi.revoke(row.id);
                            refresh();
                        }}>{name}</Action> : <p key={row.id}>{name}</p>;
                })}
            </section>
        </>}
    </div>;
}

export default function Staff() {
    const { capabilities } = useAuth();
    const admin = !!capabilities?.roles.some(role => role.role === "central_admin");
    const programmer = !!capabilities?.roles.some(role => role.role === "programmer");
    if (!admin && !programmer) return <p>Staff management is unavailable for this account.</p>;
    return <Management key={[capabilities?.accountId, admin, programmer].join("-")} admin={admin} programmer={programmer} />;
}
