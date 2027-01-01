import { WEEKDAY_OPTIONS } from "../session-management/utils/swimmingSessions";

type Shift = { id: string; pool: string; day: string; period: string; time: string; name?: string };

const button = "min-h-11 rounded border px-1 py-1.5 text-xs font-medium sm:text-sm enabled:hover:bg-hover " +
    "aria-pressed:bg-secondary aria-pressed:text-accent aria-pressed:enabled:hover:bg-secondary disabled:opacity-40";

export function WeekPicker<T extends Shift>({ rows, row, pick }: {
    rows: T[]; row: T; pick: (choice: T) => void;
}) {
    function changeDay(options: T[]) {
        const samePool = options.filter(item => item.pool === row.pool);
        const choices = samePool.length ? samePool : options;
        const samePeriod = choices.filter(item => item.period === row.period);
        const next = samePeriod.find(item => item.name === row.name) ?? samePeriod[0] ?? choices[0];
        if (next) pick(next);
    }
    return <section className="grid gap-2 rounded-card border border-line bg-accent p-2 text-text" aria-label="Choose a session">
        <div role="group" aria-label="Weekday" className="grid grid-cols-7 gap-0.5 sm:gap-1">
            {WEEKDAY_OPTIONS.map(({ label }) => {
                const options = rows.filter(item => item.day === label);
                return <button type="button" key={label} aria-label={label} disabled={!options.length}
                    className={button + " border-transparent"} aria-pressed={label === row.day}
                    onClick={() => changeDay(options)}>{label.slice(0, 3)}</button>;
            })}
        </div>
        <div role="group" aria-label={row.day + " sessions"}
            className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-1">
            {rows.filter(item => item.day === row.day).map(item =>
                <button type="button" key={item.id} onClick={() => pick(item)} aria-pressed={item.id === row.id}
                    className={button + " flex flex-wrap items-center justify-center gap-x-2 border-secondary [overflow-wrap:anywhere]"}>
                    <strong>{item.pool} {item.period}</strong>
                    {item.name && <span>{item.name}</span>}
                    <span className="text-xs font-normal">{item.time}</span>
                </button>)}
        </div>
    </section>;
}
