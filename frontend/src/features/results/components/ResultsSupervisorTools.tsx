import type { SessionRecord } from '../../../app/hooks/useCurrentSession';
import { ActionButton, Select } from '../../../general-components';
import type { ResultConflict, ResultGrant } from '../../../lib/api/results/results';
import type { LocalIdentity } from '../identity/identity';
import { RecordValue } from '../modals/StudentProgressModal';

type EnrollmentChoice = { enrollmentId: string; sourceId: string; name: string };
type ReconciliationProps = {
    identities: LocalIdentity[];
    choices: Record<string, string>;
    busy: boolean;
    optionsFor: (identity: LocalIdentity) => EnrollmentChoice[];
    onChoose: (matchKey: string, enrollmentId: string) => void;
    onConfirm: (identity: LocalIdentity) => void;
};

export function IdentityReconciliation({
    identities,
    choices,
    busy,
    optionsFor,
    onChoose,
    onConfirm,
}: ReconciliationProps) {
    const unresolved = identities.filter(identity => !identity.enrollmentId);
    return (
        <>
            <h3 className="text-xl font-semibold">Identity reconciliation</h3>
            <p>
                Load this session’s roster or original class packages to resolve names. Confirm spelling or
                contact changes. A transfer creates a new enrollment in its destination class. Earlier results
                stay in the original class.
            </p>
            {unresolved.map((identity, index) => (
                <div key={`${identity.matchKey}:${index}`} className="border p-3">
                    <p>
                        {identity.course.code}: {identity.name} — unresolved
                    </p>
                    {identity.ambiguous ? (
                        <p>Indistinguishable duplicate. Correct the source roster before reconciling.</p>
                    ) : (
                        <>
                            <Select
                                className="max-lg:text-base"
                                aria-label={`Identity for ${identity.name}`}
                                value={choices[identity.matchKey] ?? ''}
                                onChange={e => onChoose(identity.matchKey, e.target.value)}
                            >
                                <option value="">Choose identity</option>
                                <option value="new">New student or transfer: new enrollment</option>
                                {optionsFor(identity).map(({ enrollmentId, sourceId, name }) => (
                                    <option key={enrollmentId} value={enrollmentId}>
                                        Same student: {name} [{sourceId.slice(0, 8)}]
                                    </option>
                                ))}
                            </Select>
                            <ActionButton
                                className="max-lg:min-h-11"
                                disabled={busy}
                                onClick={() => onConfirm(identity)}
                            >
                                Confirm reconciliation
                            </ActionButton>
                        </>
                    )}
                </div>
            ))}
        </>
    );
}

type ConflictReviewProps = {
    conflicts: ResultConflict[];
    busy: boolean;
    codeFor: (classId: string) => string;
    nameFor: (enrollmentId: string) => string;
    onResolve: (conflict: ResultConflict, choice: 'current' | 'incoming') => void;
};

export function ConflictReview({ conflicts, busy, codeFor, nameFor, onResolve }: ConflictReviewProps) {
    return (
        <>
            <h3 className="text-xl font-semibold">Conflicts requiring review</h3>
            {conflicts.length === 0 && <p>No conflicts to review.</p>}
            {conflicts.map(conflict => (
                <article key={conflict.id} className="rounded-2xl border-2 border-secondary/20 p-3">
                    <p>
                        {codeFor(conflict.operation.classId)} · {nameFor(conflict.operation.enrollmentId)} ·{' '}
                        {conflict.operation.lessonDate}
                    </p>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                            <h4>Current accepted</h4>
                            <RecordValue value={conflict.current} />
                            <ActionButton
                                className="max-lg:min-h-11"
                                disabled={busy}
                                onClick={() => onResolve(conflict, 'current')}
                            >
                                Keep current
                            </ActionButton>
                        </div>
                        <div>
                            <h4>Incoming submission</h4>
                            <RecordValue value={conflict.operation} />
                            <ActionButton
                                className="max-lg:min-h-11"
                                disabled={busy}
                                onClick={() => onResolve(conflict, 'incoming')}
                            >
                                Accept incoming
                            </ActionButton>
                        </div>
                    </div>
                </article>
            ))}
        </>
    );
}

type TabletGrantsProps = {
    grants: ResultGrant[];
    instructors: SessionRecord['instructors'];
    busy: boolean;
    onRevoke: (grantId: string) => void;
};

export function TabletAccessGrants({ grants, instructors, busy, onRevoke }: TabletGrantsProps) {
    return (
        <>
            <h3 className="text-xl font-semibold">Tablet access grants</h3>
            {grants.map(grant => (
                <div key={grant.id}>
                    <span>
                        {instructors.find(instructor => instructor.id === grant.instructorId)?.name ?? grant.instructorId}{' '}
                        · expires {grant.expiresAt} · {grant.revoked ? 'Revoked' : 'Active'}
                    </span>
                    <ActionButton
                        className="max-lg:min-h-11"
                        disabled={busy || grant.revoked}
                        onClick={() => onRevoke(grant.id)}
                    >
                        Revoke access
                    </ActionButton>
                </div>
            ))}
        </>
    );
}
