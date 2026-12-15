import { MasterlistLayoutControlsProps, useMasterlistLayoutControlsLogic } from "./MasterlistLayoutControls.logic";
function MasterlistLayoutControls(props: MasterlistLayoutControlsProps) {
    const viewModel = useMasterlistLayoutControlsLogic(props);
    const {
        labelClass,
        selectClass,
        layout,
        onChangeLayout,
        alphabeticalNameBasis,
        onChangeAlphabeticalNameBasis,
        canPrint,
        printScope,
    } = viewModel;
    return (
        <>
            {!canPrint ? (
                <p role="status" className="text-xs font-semibold text-secondary/75">
                    {printScope === "class_sheets_no_contact"
                        ? "Masterlist printing is restricted to supervisors and programmers. Instructors may print class sheets without contact columns."
                        : "Printing is not permitted for this account."}
                </p>
            ) : null}
            <label className={labelClass}>
                Layout
                <select
                    aria-label="Masterlist layout"
                    className={selectClass}
                    value={layout}
                    disabled={!canPrint}
                    onChange={(event) =>
                        onChangeLayout(
                            event.target.value === "alphabetical"
                                ? "alphabetical"
                                : "class-time",
                        )}
                >
                    <option value="class-time">Class &amp; Time</option>
                    <option value="alphabetical">Alphabetical</option>
                </select>
            </label>

            {layout === "alphabetical"
                ? (
                    <label className={labelClass}>
                        Alphabetize By
                        <select
                            aria-label="Alphabetize by"
                            className={selectClass}
                            value={alphabeticalNameBasis}
                            disabled={!canPrint}
                            onChange={(event) =>
                                onChangeAlphabeticalNameBasis(
                                    event.target.value === "first-name"
                                        ? "first-name"
                                        : "last-name",
                                )}
                        >
                            <option value="first-name">First Name</option>
                            <option value="last-name">Last Name</option>
                        </select>
                    </label>
                )
                : null}
        </>
    );
}

export default MasterlistLayoutControls;

