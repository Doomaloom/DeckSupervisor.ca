import type { KeyboardEvent, PointerEvent, RefObject } from "react";

export default function LessonRowDragHandle({ i, rowCount, dragHelpId, handleRowKeyDown, handleRowPointerDown, handleRowPointerMove, handleRowPointerUp, cancelDrag, dropPending }: {
    i: number;
    rowCount: number;
    dragHelpId: string;
    handleRowKeyDown: (i: number, e: KeyboardEvent<HTMLButtonElement>) => void;
    handleRowPointerDown: (i: number, e: PointerEvent<HTMLButtonElement>) => void;
    handleRowPointerMove: (i: number, e: PointerEvent<HTMLButtonElement>) => void;
    handleRowPointerUp: (i: number, e: PointerEvent<HTMLButtonElement>) => void;
    cancelDrag: () => void;
    dropPending: RefObject<boolean>;
}) {
    return (
                                    <button
                                        type="button"
                                        aria-label={`Reorder row ${i + 1
                                            }`}
                                        aria-describedby={dragHelpId}
                                        disabled={rowCount < 2}
                                        className="mx-auto flex h-11 w-11 touch-none select-none items-center justify-center rounded-lg text-secondary hover:bg-secondary/10 focus-visible:outline focus-visible:outline-2 disabled:opacity-40 cursor-grab active:cursor-grabbing"
                                        onKeyDown={(event) => handleRowKeyDown(i, event)}
                                        onPointerDown={(event) => handleRowPointerDown(i, event)}
                                        onPointerMove={(event) => handleRowPointerMove(i, event)}
                                        onPointerUp={(event) => handleRowPointerUp(i, event)}
                                        onPointerCancel={cancelDrag}
                                        onLostPointerCapture={() => {
                                            if (
                                                !dropPending.current
                                            ) cancelDrag();
                                        }}
                                    >
                                        <svg
                                            aria-hidden="true"
                                            width="20"
                                            height="24"
                                            viewBox="0 0 20 24"
                                            fill="currentColor"
                                        >
                                            {[6, 12, 18].flatMap((y) =>
                                                [7, 13].map((x) => (
                                                    <circle
                                                        key={`${x}-${y}`}
                                                        cx={x}
                                                        cy={y}
                                                        r="1.5"
                                                    />
                                                ))
                                            )}
                                        </svg>
                                    </button>
    );
}
