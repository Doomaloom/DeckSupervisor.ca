import { useState } from "react";
import type { useRequestsLogic } from "../Requests.logic";

type Props = Pick<
    ReturnType<typeof useRequestsLogic>,
    "assignments" | "assignmentsLoading" | "handleEditAssignment" | "handleDeleteAssignment"
>;

// Below sm each table row stacks into a card. Use the same controls so editing
// keeps a single target when the screen rotates or the window changes size.
export default function SavedAssignments({
    assignments,
    assignmentsLoading,
    handleEditAssignment,
    handleDeleteAssignment,
}: Props) {
    const [query,search] = useState("");
    const visible = assignments.filter(a=>[a.eventId,a.term,a.location,a.instructor].some(v=>v.toLowerCase().includes(query.trim().toLowerCase())));
    return (
        <div className="rounded-card border-2 border-secondary/20 bg-accent p-6 text-secondary shadow-md">
            <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                    <p className="text-xs font-semibold uppercase tracking-[0.18em] text-secondary/70">
                        Saved Assignments
                    </p>
                    <h3 className="mt-2 text-xl font-semibold">Assignment Table</h3>
                </div>
                <p className="text-sm font-semibold text-secondary/70">
                    {assignments.length} assignment{assignments.length === 1 ? "" : "s"}
                </p>
            </div>

            <input type="search" className="mt-3 w-full rounded-xl border border-secondary/30 bg-bg p-2" aria-label="Search saved assignments" placeholder="Search event, instructor, location or term" value={query} onChange={e=>search(e.target.value)} />
            {assignmentsLoading ? (
                <p className="mt-4 text-sm text-secondary/70">Loading assignments...</p>
            ) : assignments.length === 0 ? (
                <p className="mt-4 text-sm text-secondary/70">
                    No saved assignments yet.
                </p>
            ) : !visible.length ? <p>No matching assignments.</p> : (
                <div className="mt-5 overflow-hidden rounded-2xl border border-secondary/20 max-lg:overflow-x-auto">
                    <table className="min-w-full border-collapse text-left text-sm max-sm:block">
                        <thead className="bg-bg max-sm:hidden">
                            <tr>
                                <th className="px-4 py-3 font-semibold text-secondary">Event ID</th>
                                <th className="px-4 py-3 font-semibold text-secondary">Term</th>
                                <th className="px-4 py-3 font-semibold text-secondary">Location</th>
                                <th className="px-4 py-3 font-semibold text-secondary">Instructor</th>
                                <th className="px-4 py-3 text-right font-semibold text-secondary">Actions</th>
                            </tr>
                        </thead>
                        <tbody className="max-sm:block">
                            {visible.map((assignment) => (
                                <tr
                                    key={assignment.id}
                                    className="border-t border-secondary/15 max-sm:block max-sm:py-2 max-sm:first:border-t-0"
                                >
                                    <td
                                        data-label="Event ID"
                                        className="px-4 py-3 max-sm:block max-sm:py-1 max-sm:before:content-[attr(data-label)_':_'] max-sm:before:font-semibold"
                                    >
                                        {assignment.eventId}
                                    </td>
                                    <td className="px-4 py-3 max-sm:block max-sm:py-1">{assignment.term}</td>
                                    <td className="px-4 py-3 max-sm:block max-sm:py-1">
                                        {assignment.location}
                                    </td>
                                    <td
                                        data-label="Instructor"
                                        className="px-4 py-3 max-sm:block max-sm:py-1 max-sm:before:content-[attr(data-label)_':_'] max-sm:before:font-semibold"
                                    >
                                        {assignment.instructor}
                                    </td>
                                    <td className="px-4 py-3 max-sm:block max-sm:pt-2">
                                        <div className="flex justify-end gap-2 max-sm:justify-start">
                                            <button
                                                type="button"
                                                className="rounded-xl border border-secondary/30 bg-accent px-3 py-1.5 text-sm font-semibold text-secondary transition hover:-translate-y-0.5 hover:bg-primary/10 max-lg:min-h-11 max-lg:min-w-11"
                                                onClick={() => handleEditAssignment(assignment)}
                                            >
                                                Edit
                                            </button>
                                            <button
                                                type="button"
                                                className="rounded-xl border border-danger/30 bg-danger/10 px-3 py-1.5 text-sm font-semibold text-danger transition hover:-translate-y-0.5 max-lg:min-h-11 max-lg:min-w-11"
                                                onClick={() => void handleDeleteAssignment(assignment)}
                                            >
                                                Delete
                                            </button>
                                        </div>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </div>
    );
}
