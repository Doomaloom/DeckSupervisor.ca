import React, { useLayoutEffect, useRef } from "react";
import { ArrowLeftIcon, UserGroupIcon } from "@heroicons/react/24/outline";
import "./drawer.css";

export default function Drawer({ Shell, classes, custom, groups, view, go }) {
    const sheet = useRef(null);
    const trigger = useRef(null);
    const open = view === "custom";
    const close = () => go("classes");

    useLayoutEffect(() => {
        const dialog = sheet.current;
        if (open) {
            dialog.showModal();
        } else if (dialog.open) {
            dialog.close();
            trigger.current.focus({ preventScroll: true });
        }
    }, [open]);

    const title = (
        <span className="drawer-nav drawer-heading">
            Rosters
            <button
                type="button"
                className="demo-btn primary"
                ref={trigger}
                aria-haspopup="dialog"
                aria-controls="drawer-custom"
                aria-expanded={open}
                data-nav="custom"
                onClick={() => go("custom")}
            >
                <UserGroupIcon width={19} aria-hidden="true" />
                Custom Rosters
                <span className="drawer-count">{groups.length}</span>
            </button>
        </span>
    );

    return (
        <Shell title={title} independent={true}>
            {classes}
            <dialog
                ref={sheet}
                id="drawer-custom"
                className="drawer-nav drawer-sheet"
                aria-label="Custom Rosters"
                onCancel={(event) => {
                    event.preventDefault();
                    close();
                }}
                onClick={(event) => {
                    if (event.target === event.currentTarget) close();
                }}
            >
                <div className="drawer-content">
                    <div className="drawer-toolbar">
                        <button type="button" className="demo-btn" data-nav="classes" onClick={close}>
                            <ArrowLeftIcon width={18} aria-hidden="true" />
                            Back to Rosters
                        </button>
                    </div>
                    <div className="drawer-scroll">{custom}</div>
                </div>
            </dialog>
        </Shell>
    );
}
