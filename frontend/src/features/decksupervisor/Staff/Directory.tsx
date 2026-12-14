import { useEffect, useState } from "react";
import {
    staffApi, type RegularList, type StaffAppointments, type StaffMatch, type StaffPlace, type StaffScope,
} from "../../../lib/serverApi";
import { Action, button, field, panel, placeName } from "./Controls";

const keyFor = (place: StaffPlace) => place.centreId ? "centre-" + place.centreId : "family-" + place.familyId;

function localTime(value?: string | null) {
    if (!value) return "";
    const date = new Date(value);
    return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function RegularLists({ staffId, places, data }: {
    staffId: string; places: StaffPlace[]; data: StaffAppointments;
}) {
    const [rows, setRows] = useState<RegularList[]>();
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        staffApi.lists(staffId).then(result => setRows(result.lists), () => setFailed(true));
    }, [staffId]);
    if (failed) return <p role="alert">Couldn’t load regular lists. Reselect the employee to retry.</p>;
    if (!rows) return <p>Loading regular lists…</p>;
    const choices = new Map([...places, ...rows].map(place => [keyFor(place), place]));
    return <>
        <h3>Regular lists</h3>
        <p>Check each place where this employee works regularly. Removing a check ends that listing. Lists grant no shift access.</p>
        <Action label="Save regular lists" submit={async form => {
            const lists = Array.from(choices).flatMap(([key, place]) => {
                if (!form.has(key)) return [];
                const target = place.centreId ? { centreId: place.centreId } : { familyId: place.familyId };
                const end = field(form, key + "-end");
                const current = rows.find(row => keyFor(row) === key)?.to;
                // Preserve seconds and timezone offsets when an existing deadline was untouched.
                const effectiveTo = end === localTime(current) ? current ?? undefined
                    : end ? new Date(end).toISOString() : undefined;
                return [{ ...target, effectiveTo }];
            });
            const updated = await staffApi.replaceLists(staffId, lists);
            setRows(updated.lists);
            return "Regular lists saved.";
        }}>
            {Array.from(choices, ([key, place]) => {
                const row = rows.find(item => keyFor(item) === key);
                const end = localTime(row?.to);
                return <div key={key} className="flex w-full flex-wrap items-center gap-3">
                    <label><input type="checkbox" name={key} defaultChecked={!!row} /> {placeName(data, place)}</label>
                    <label>Ends (optional)<input type="datetime-local" name={key + "-end"} defaultValue={end} /></label>
                </div>;
            })}
        </Action>
    </>;
}

function Search({ data, scope, places, refresh }: {
    data: StaffAppointments; scope: StaffScope & { programId: string }; places: StaffPlace[]; refresh: () => void;
}) {
    const [matches, setMatches] = useState<StaffMatch[]>();
    const [selected, setSelected] = useState<StaffMatch>();
    const designated = data.supervisors.some(row => row.staffId === selected?.id && row.programId === scope.programId);
    return <>
        <Action label="Search" submit={async form => {
            setMatches(undefined);
            setSelected(undefined);
            const term = field(form, "term");
            if (term.length < 3) return "Enter at least three characters.";
            setMatches((await staffApi.search(scope.programId, term)).staff);
        }}>
            <label>Part-time employee name<input required name="term" minLength={3} placeholder="At least 3 characters" /></label>
        </Action>
        {matches?.length === 0 && <p>No matching staff.</p>}
        <div className="flex flex-wrap gap-2">
            {matches?.map(match => <button key={match.id} className={selected?.id === match.id ? button : "rounded-lg border px-3 py-2"}
                aria-pressed={selected?.id === match.id} onClick={() => setSelected(match)}>
                {match.display_name} · {match.id.slice(-8)}
            </button>)}
        </div>
        {selected && <article key={selected.id} className="space-y-3 border-t border-slate-200 pt-4">
            <h3>{selected.display_name}</h3>
            <p>Supervisor eligibility applies citywide for this program. Opening a shift still requires an assignment or coverage.</p>
            {designated ? <p>Already designated.</p> :
                <Action label="Designate supervisor" submit={async form => {
                    if (!form.has("verified")) return;
                    await staffApi.designate(selected.id, scope.programId, scope.id);
                    refresh();
                    return "Supervisor designated.";
                }}>
                    <label><input required type="checkbox" name="verified" /> I confirm this employee works part-time.</label>
                </Action>}
            <RegularLists data={data} staffId={selected.id} places={places} />
        </article>}
    </>;
}

export function Directory({ data, refresh }: { data: StaffAppointments; refresh: () => void }) {
    const scopes = data.programmers.filter(role => role.own).flatMap(role =>
        role.scopes.map(scope => ({ ...scope, programId: role.programId })));
    const familyCentres = data.centres.filter(centre => scopes.some(scope =>
        scope.familyId && centre.familyIds.includes(scope.familyId))).map(centre => ({ centreId: centre.id }));
    const [scopeId, setScopeId] = useState("");
    const active = scopes.find(scope => scope.id === scopeId) ?? scopes[0];
    if (!active) return <p>Directory search requires an active management assignment.</p>;
    return <section className={panel}>
        <h2>Citywide staff directory</h2>
        <label>Management assignment<select value={active.id} onChange={event => setScopeId(event.target.value)}>
            {scopes.map(scope => <option key={scope.id} value={scope.id}>
                {data.programs.find(p => p.id === scope.programId)?.name} · {placeName(data, scope)}
            </option>)}
        </select></label>
        <Search key={active.id} data={data} places={[...scopes, ...familyCentres]} scope={active} refresh={refresh} />
    </section>;
}
