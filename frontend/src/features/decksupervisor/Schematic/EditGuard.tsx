import { useContext, useEffect } from "react";
import { UNSAFE_DataRouterContext, useBlocker } from "react-router-dom";
import { showAppNotice } from "../../../lib/browser/appNotice";

type Edits = { dirty: boolean; saving: boolean; guest?: boolean };

export function canLeave({ dirty, saving }: Edits) {
    if (saving) {
        showAppNotice("Please wait for the save to finish.", "info");
        return false;
    }
    return !dirty || window.confirm("Discard unsaved changes? Cancel to stay and save your work.");
}

function RouteGuard(props: Edits) {
    const blocker = useBlocker(({ currentLocation, nextLocation }) => {
        if (!props.dirty && !props.saving) return false;
        if (!props.guest) return true;
        return nextLocation.pathname !== currentLocation.pathname && nextLocation.pathname !== "/sign-in";
    });
    useEffect(() => {
        if (blocker.state !== "blocked") return;
        const leave = props.guest ? window.confirm("Discard unsaved schematic changes?") : canLeave(props);
        if (leave) blocker.proceed();
        else blocker.reset();
    }, [blocker, props]);
    return null;
}

export default function EditGuard({ dirty, saving, guest }: Edits) {
    const router = useContext(UNSAFE_DataRouterContext);
    useEffect(() => {
        if (!dirty && !saving) return;
        function warn(event: BeforeUnloadEvent) {
            event.preventDefault();
            event.returnValue = "";
        }
        window.addEventListener("beforeunload", warn);
        return () => window.removeEventListener("beforeunload", warn);
    }, [dirty, saving]);
    return router ? <RouteGuard dirty={dirty} saving={saving} guest={guest} /> : null;
}
