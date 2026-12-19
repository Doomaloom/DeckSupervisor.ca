import { useEffect, useRef, useState } from "react";
import { ModalShell } from "../../general-components";

type Guide = { title: string; steps: string[] };

const guides: Record<string, Guide> = {
    "/": { title: "Supervisor workspace", steps: ["Choose a session before working with its classes.", "Use the navigation to open the tool you need. Your available tools depend on your access."] },
    "/manage-sessions": { title: "Manage sessions", steps: ["Choose or create a session, then review its classes and instructors.", "Link instructors to their accounts and check assignments before sharing work."] },
    "/coverage": { title: "Coverage", steps: ["Review offers and active coverage for your shifts.", "Check the shift and dates before accepting or changing an offer."] },
    "/instructor/coverage": { title: "Coverage", steps: ["Review offers and active coverage for your shifts.", "Check the shift and dates before accepting or changing an offer."] },
    "/rosters": { title: "Rosters", steps: ["Choose a session and day, then review the classes on the roster.", "Use the available import, editing and print controls for your work. Keep names private on shared devices."] },
    "/device-exports": { title: "Device export", steps: ["Choose the session and classes needed on the device.", "Review the export instructions and transfer only the information needed for the work."] },
    "/results": { title: "Results", steps: ["Select a session and class to review attendance and skill results.", "Check corrections and conflicts before printing completed sheets or report cards."] },
    "/print": { title: "Printing", steps: ["Select the session, day and documents you need.", "Preview the output and check the destination printer before printing."] },
    "/schematic": { title: "Schematic", steps: ["Choose a session and arrange the classes in the pool layout.", "Review the layout before saving or printing it."] },
    "/report-cards": { title: "Report cards", steps: ["Choose a session and review the report card counts.", "Check results and print settings before producing cards."] },
    "/staff-notes": { title: "Staff notes", steps: ["Choose a session to view its notes and reports.", "Save changes using the controls on the page."] },
    "/session-planning": { title: "Session planning", steps: ["Choose the session and review the classes and enrolment information.", "Plan changes and review them before carrying them out."] },
    "/requests": { title: "Requests", steps: ["Choose the applicable session and review the available requests.", "Use the page controls to assign and manage work."] },
    "/full-timer-tools": { title: "Full-time tools", steps: ["Choose the tool and scope for your work.", "Review generated output before using it."] },
    "/instructor": { title: "Instructor workspace", steps: ["Select a session to see your assigned classes.", "Use the navigation to plan lessons, review coverage and print materials."] },
    "/instructor/my-classes": { title: "My classes", steps: ["Choose a session to see the classes available to you.", "Open a class to work with its lessons and results."] },
    "/instructor/lesson-plans": { title: "Lesson plans", steps: ["Choose a session and class, then build the lesson plan.", "Save your changes before leaving the page; use Print when the plan is ready."] },
    "/instructor/activity-library": { title: "Activity library", steps: ["Browse or search for an activity that fits your lesson.", "Use the available controls to add an activity to a plan or build a workout."] },
    "/instructor/attendance": { title: "Attendance", steps: ["Choose a session and follow the attendance options available for your classes."] },
    "/instructor/print": { title: "Print lesson materials", steps: ["Choose the session, classes and materials to print.", "Preview the output and check the printer before printing."] },
    "/account": { title: "Account", steps: ["Review your profile and account settings here.", "Your available work depends on your current access and assignments."] },
    "/team": { title: "Team", steps: ["Review your team and its available settings.", "Use invitations and membership controls only for the people who need access."] },
    "/staff": { title: "Staff", steps: ["Review staff and appointments within your available scope.", "Check the person and scope before changing an appointment."] },
};

export function ContextualHelp({ path, compactOnMobile }: { path: string; compactOnMobile?: boolean }) {
    const guide = guides[path];
    const [open, setOpen] = useState(false);
    const button = useRef<HTMLButtonElement>(null);
    const dialog = useRef<HTMLDivElement>(null);
    useEffect(() => { setOpen(false); }, [path]);
    useEffect(() => {
        if (!open) return;
        const previous = button.current;
        dialog.current?.querySelector<HTMLButtonElement>('button')?.focus();
        const key = (event: KeyboardEvent) => {
            if (event.key === 'Escape') { event.preventDefault(); setOpen(false); }
            if (event.key === 'Tab' && dialog.current) {
                const items = Array.from(dialog.current.querySelectorAll<HTMLButtonElement>('button:not([disabled])'));
                if (items.length === 0) return;
                if (event.shiftKey && document.activeElement === items[0]) { event.preventDefault(); items[items.length - 1].focus(); }
                else if (!event.shiftKey && document.activeElement === items[items.length - 1]) { event.preventDefault(); items[0].focus(); }
            }
        };
        document.addEventListener('keydown', key);
        return () => { document.removeEventListener('keydown', key); previous?.focus(); };
    }, [open]);
    if (!guide) return null;
    return <div className="mb-4"><button ref={button} aria-label="Help with this page" type="button" onClick={() => setOpen(true)} className="min-h-11 rounded-full border-2 border-secondary/20 bg-accent px-4 py-2 text-sm font-semibold text-secondary hover:border-secondary">Help<span className={compactOnMobile ? "max-md:sr-only" : undefined}> with this page</span></button>
        {open && <div ref={dialog}><ModalShell title={guide.title} description="A quick guide to this page." onClose={() => setOpen(false)}><ol className="mt-4 list-decimal space-y-2 pl-6">{guide.steps.map(step => <li key={step}>{step}</li>)}</ol></ModalShell></div>}
    </div>;
}
