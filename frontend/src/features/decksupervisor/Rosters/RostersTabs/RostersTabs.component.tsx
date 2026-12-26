import { useId, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import "./RostersTabs.css";

type RosterTab = "classes" | "custom";

type RostersTabsProps = {
    classCount: number;
    customCount: number;
    classes: ReactNode;
    custom: ReactNode;
};

export default function RostersTabs({ classCount, customCount, classes, custom }: RostersTabsProps) {
    const id = useId();
    const location = useLocation();
    const navigate = useNavigate();
    const params = new URLSearchParams(location.search);
    const active = params.get("view") === "custom" ? "custom" : "classes";
    const tabs = [
        { key: "classes", label: "Classes", count: classCount, panel: classes },
        { key: "custom", label: "Custom Rosters", count: customCount, panel: custom },
    ] as const;
    const bar = useRef<HTMLDivElement>(null);
    const positions = useRef({ classes: 0, custom: 0 });

    useLayoutEffect(() => {
        const main = bar.current?.closest("main") ?? document.documentElement;
        main.scrollTop = positions.current[active];
        const remember = () => { positions.current[active] = main.scrollTop; };
        main.addEventListener("scroll", remember);
        return () => main.removeEventListener("scroll", remember);
    }, [active]);

    function select(key: RosterTab) {
        if (active === key) return;
        if (key === "classes") params.delete("view");
        else params.set("view", key);
        navigate({ search: params.toString(), hash: location.hash }, { state: location.state });
    }

    function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
        let next: number;
        switch (event.key) {
            case "ArrowLeft": next = (index + tabs.length - 1) % tabs.length; break;
            case "ArrowRight": next = (index + 1) % tabs.length; break;
            case "Home": next = 0; break;
            case "End": next = tabs.length - 1; break;
            default: return;
        }
        event.preventDefault();
        const { key } = tabs[next];
        document.getElementById(`${id}-tab-${key}`)?.focus({ preventScroll: true });
        select(key);
    }

    return (
        <div className="rosters-tabs">
            <div ref={bar} id="rosters-tabs" data-component="rosters-tabs" className="tabs-bar" role="tablist" aria-label="Roster views">
                {tabs.map(({ key, label, count }, index) => (
                    <button
                        type="button"
                        role="tab"
                        key={key}
                        id={`${id}-tab-${key}`}
                        aria-selected={active === key}
                        aria-controls={`${id}-panel-${key}`}
                        tabIndex={active === key ? 0 : -1}
                        onClick={() => select(key)}
                        onKeyDown={(event) => onKeyDown(event, index)}
                    >
                        {label}{" "}
                        <span>{count}</span>
                    </button>
                ))}
            </div>
            {tabs.map(({ key, panel }) => (
                <div
                    key={key}
                    role="tabpanel"
                    id={`${id}-panel-${key}`}
                    aria-labelledby={`${id}-tab-${key}`}
                    hidden={active !== key}
                >
                    <div className="flex flex-col gap-6">{panel}</div>
                </div>
            ))}
        </div>
    );
}
