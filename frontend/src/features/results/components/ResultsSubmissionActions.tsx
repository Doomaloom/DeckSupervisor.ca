import { ActionButton, Notice } from '../../../general-components';

type SubmissionActionsProps = {
    busy: boolean;
    onRefresh: () => void;
    onUploadCsv?: (done: () => void) => void;
    onRemoveCopies?: () => void;
    onImportPackage?: (file: File) => void;
    hasRegistry: boolean;
};

export function ResultsSubmissionActions({
    busy,
    onRefresh,
    onUploadCsv,
    onRemoveCopies,
    onImportPackage,
    hasRegistry,
}: SubmissionActionsProps) {
    return (
        <div className="flex flex-wrap items-end gap-3 max-md:flex-col max-md:items-stretch">
            <ActionButton className="max-lg:min-h-11 max-md:order-2" disabled={busy} onClick={onRefresh}>
                Refresh submissions
            </ActionButton>
            {onUploadCsv && (
                <ActionButton
                    className="max-lg:min-h-11 max-md:order-1 max-md:min-h-12 max-md:text-base"
                    variant="primary"
                    disabled={busy}
                    onClick={() => onUploadCsv(onRefresh)}
                >
                    Upload CSV
                </ActionButton>
            )}
            {onRemoveCopies && (
                <Notice>
                    All saved class packages for this session match files you loaded.{' '}
                    <button type="button" disabled={busy} onClick={onRemoveCopies}>
                        Remove matching browser copies
                    </button>
                </Notice>
            )}
            {onImportPackage && (
                <ClassPackagePicker
                    disabled={busy || !hasRegistry}
                    hasCsvButton={!!onUploadCsv}
                    onImport={onImportPackage}
                />
            )}
        </div>
    );
}

const packageLabel = 'Load local class package to resolve names (this view only)';

type PackagePickerProps = {
    disabled: boolean;
    hasCsvButton: boolean;
    onImport: (file: File) => void;
};

function ClassPackagePicker({ disabled, hasCsvButton, onImport }: PackagePickerProps) {
    // Keep one native file input so resizing retains the selected file. On a phone it
    // covers the upload button only when there is no separate CSV action.
    const phoneStyle = hasCsvButton
        ? 'max-md:hidden'
        : `max-md:relative max-md:order-1 max-md:min-h-12 max-md:items-center max-md:justify-center max-md:rounded-2xl max-md:bg-primary max-md:text-base max-md:text-white ${disabled ? 'max-md:opacity-60' : ''}`;
    return (
        <label className={`flex min-w-0 flex-col gap-1 text-sm font-semibold ${phoneStyle}`}>
            <span className="max-md:hidden">{packageLabel}</span>
            {!hasCsvButton && (
                <span aria-hidden="true" className="md:hidden">
                    Upload CSV
                </span>
            )}
            <input
                type="file"
                accept=".json,application/json"
                aria-label={packageLabel}
                className={
                    hasCsvButton
                        ? undefined
                        : 'max-md:absolute max-md:inset-0 max-md:h-full max-md:w-full max-md:cursor-pointer max-md:opacity-0'
                }
                disabled={disabled}
                onChange={event => {
                    const file = event.target.files?.[0];
                    if (file) onImport(file);
                }}
            />
        </label>
    );
}
